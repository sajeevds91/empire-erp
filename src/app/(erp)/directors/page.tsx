import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { Flash, fmt } from "@/app/_ui/flash";
import { PageHead, Panel, Pill, Table } from "@/app/_ui/ui";
import { GapChart } from "@/app/_ui/bars";
import { PNL_LINES, RATIO_LABELS } from "@/domain/pnl";
import { directorsView, periods } from "@/services/pnl";
import { uploadPnlAction } from "@/app/actions/erp";

export const metadata = { title: "Directors' P&L" };

const SEV_TONE = { high: "bad", medium: "warn", low: "info" } as const;

export default async function Directors({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  await requireUser("viewDirectors");
  const db = await getDb();
  const view = await directorsView(db, sp.period);
  const all = await periods(db);
  const kenyaPeriods = all
    .filter((p) => p.company === "EKL")
    .map((p) => p.period)
    .sort()
    .reverse();
  return (
    <>
      <PageHead
        title="Kenya P&L against Empire Teas"
        lede={
          view
            ? `Kenya ${view.kenya.period} in ${view.kenya.currency}${view.kenya.source ? `, from ${view.kenya.source}` : ""}. Benchmark: Empire Teas ${view.benchmark ? `${view.benchmark.period} in ${view.benchmark.currency}` : "not uploaded"}. The two companies report in different currencies, so the comparison uses ratios.`
            : undefined
        }
        actions={
          kenyaPeriods.length > 1 ? (
            <form className="inline noprint">
              <select name="period" defaultValue={view?.kenya.period} aria-label="Month">
                {kenyaPeriods.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
              <button className="small secondary">Show</button>
            </form>
          ) : undefined
        }
      />
      <Flash sp={sp} />
      {!view ? (
        <div className="empty">No Kenya P&amp;L uploaded yet. Upload a month below.</div>
      ) : (
        <>
          <h2>Where to improve</h2>
          {view.flags.length === 0 && <p className="muted">No flags this month.</p>}
          <div className="grid">
            {view.flags.map((f) => (
              <Panel key={f.id} title={f.title}>
                <Pill tone={SEV_TONE[f.severity as keyof typeof SEV_TONE] ?? ""}>{f.severity}</Pill>
                <p>{f.detail}</p>
                <p className="small muted" style={{ marginBottom: 0 }}>
                  What to do: {f.action}
                </p>
              </Panel>
            ))}
          </div>
          {view.benchmark && view.table.some((r) => r.key.endsWith("_pct")) && (
            <Panel className="gap-panel" title="Kenya against Empire Teas, percentage ratios" sub="One axis in percent. A red link marks a ratio where Kenya is behind.">
              <GapChart rows={view.table.filter((r) => r.key.endsWith("_pct"))} />
            </Panel>
          )}
          <div className="split">
            <div>
              <h2>Line by line</h2>
              <Table>
                <thead>
                  <tr>
                    <th>Measure</th>
                    <th className="n">Kenya</th>
                    <th className="n">Empire Teas</th>
                    <th className="n">Gap</th>
                  </tr>
                </thead>
                <tbody>
                  {view.table.map((r) => (
                    <tr key={r.key}>
                      <td>{r.label}</td>
                      <td className={`n ${r.worse ? "bad" : ""}`}>{fmt(r.kenya)}</td>
                      <td className="n">{fmt(r.benchmark)}</td>
                      <td className="n">{r.gap === undefined ? "–" : (r.gap > 0 ? "+" : "") + fmt(r.gap)}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            {view.kenyaYtdRatios && (
              <div>
                <h2>Kenya year to date</h2>
                <Table>
                  <tbody>
                    {Object.entries(view.kenyaYtdRatios).map(([k, v]) => (
                      <tr key={k}>
                        <td>{RATIO_LABELS[k as keyof typeof RATIO_LABELS]}</td>
                        <td className="n">{fmt(v)}</td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            )}
          </div>
        </>
      )}
      <Panel title="Upload a month" className="noprint">
        <form action={uploadPnlAction} className="stack">
          <div className="inline">
            <label>
              Company
              <select name="company">
                <option value="EKL">Empire Kenya (EKL)</option>
                <option value="ETL">Empire Teas (ETL)</option>
              </select>
            </label>
            <label>
              Month
              <input name="period" placeholder="2026-11" required pattern="\d{4}-\d{2}" style={{ width: 100 }} />
            </label>
            <label>
              Currency
              <input name="currency" defaultValue="USD" style={{ width: 70 }} />
            </label>
            <label>
              Source
              <input name="source" placeholder="November management accounts" />
            </label>
            <label>
              CSV file
              <input type="file" name="file" accept=".csv,text/csv" />
            </label>
          </div>
          <label>
            Or paste lines as code, month, year to date
            <textarea name="csv" rows={6} placeholder={"revenue,1750000,7900000\ngross_profit,236250,\noperating_profit,98000,51000"} />
          </label>
          <div>
            <button>Save P&amp;L</button>
          </div>
        </form>
        <p className="hint" style={{ marginBottom: 0 }}>
          Line codes: {Object.entries(PNL_LINES)
            .map(([k, v]) => `${k} (${v})`)
            .join(", ")}
          . A ratio quoted in the accounts can be given directly with its ratio code, for example finance_cost_to_gp_pct.
        </p>
      </Panel>
    </>
  );
}
