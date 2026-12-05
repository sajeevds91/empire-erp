import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { Flash, fmt } from "@/app/_ui/flash";
import { GapChart } from "@/app/_ui/charts";
import { PNL_LINES, RATIO_LABELS } from "@/domain/pnl";
import { directorsView, periods } from "@/services/pnl";
import { uploadPnlAction } from "@/app/actions/erp";

export default async function Directors({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  await requireUser("viewDirectors");
  const db = await getDb();
  const view = await directorsView(db, sp.period);
  const all = await periods(db);
  const kenyaPeriods = all.filter((p) => p.company === "EKL").map((p) => p.period).sort().reverse();
  return (
    <>
      <h1>Directors&apos; view: Kenya P&amp;L against Empire Teas</h1>
      <Flash sp={sp} />
      {kenyaPeriods.length > 1 && (
        <form className="inline noprint" style={{ marginBottom: 12 }}>
          <label>Month<select name="period" defaultValue={view?.kenya.period}>{kenyaPeriods.map((p) => <option key={p}>{p}</option>)}</select></label>
          <button className="secondary">Show</button>
        </form>
      )}
      {!view ? (
        <div className="card">No Kenya P&amp;L uploaded yet. Use the form below.</div>
      ) : (
        <>
          <p className="muted">
            Kenya (EKL) {view.kenya.period}, {view.kenya.currency}
            {view.kenya.source ? `, from ${view.kenya.source}` : ""}. Benchmark: Empire Teas (ETL){" "}
            {view.benchmark ? `${view.benchmark.period}, ${view.benchmark.currency}${view.benchmark.source ? `, from ${view.benchmark.source}` : ""}` : "not uploaded"}.
            The companies report in different currencies, so the comparison uses ratios.
          </p>
          <h2>Where to improve</h2>
          {view.flags.length === 0 && <p>No flags this month.</p>}
          {view.flags.map((f) => (
            <div className="card" key={f.id}>
              <span className={`badge ${f.severity}`}>{f.severity}</span> <strong>{f.title}</strong>
              <p>{f.detail}</p>
              <p className="muted">What to do: {f.action}</p>
            </div>
          ))}
          {view.benchmark && (
            <div className="card">
              <h2>Kenya against Empire Teas, percentage ratios</h2>
              <GapChart rows={view.table.filter((r) => r.key.endsWith("_pct"))} />
            </div>
          )}
          <h2>Line by line</h2>
          <table>
            <thead><tr><th>Measure</th><th className="n">Kenya</th><th className="n">Empire Teas</th><th className="n">Gap</th></tr></thead>
            <tbody>
              {view.table.map((r) => (
                <tr key={r.key}>
                  <td>{r.label}</td>
                  <td className={`n ${r.worse ? "worse" : ""}`}>{fmt(r.kenya)}</td>
                  <td className="n">{fmt(r.benchmark)}</td>
                  <td className="n">{r.gap === undefined ? "–" : (r.gap > 0 ? "+" : "") + fmt(r.gap)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {view.kenyaYtdRatios && (
            <>
              <h2>Kenya year to date</h2>
              <table><tbody>
                {Object.entries(view.kenyaYtdRatios).map(([k, v]) => (
                  <tr key={k}><td>{RATIO_LABELS[k as keyof typeof RATIO_LABELS]}</td><td className="n">{fmt(v)}</td></tr>
                ))}
              </tbody></table>
            </>
          )}
        </>
      )}
      <h2 className="noprint">Upload a month</h2>
      <div className="card noprint">
        <form action={uploadPnlAction} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="inline" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <label>Company<select name="company"><option value="EKL">Empire Kenya (EKL)</option><option value="ETL">Empire Teas (ETL)</option></select></label>
            <label>Month<input name="period" placeholder="2026-11" required pattern="\d{4}-\d{2}" /></label>
            <label>Currency<input name="currency" defaultValue="USD" size={5} /></label>
            <label>Source<input name="source" placeholder="Nov management accounts" /></label>
            <label>CSV file<input type="file" name="file" accept=".csv,text/csv" /></label>
          </div>
          <label>Or paste lines as code, month, year to date
            <textarea name="csv" rows={6} placeholder={"revenue,1750000,7900000\ngross_profit,236250,\noperating_profit,98000,51000"} />
          </label>
          <button style={{ alignSelf: "start" }}>Save P&amp;L</button>
        </form>
        <p className="muted">Line codes: {Object.entries(PNL_LINES).map(([k, v]) => `${k} (${v})`).join(", ")}. A ratio quoted in the accounts can be given directly with its ratio code, e.g. finance_cost_to_gp_pct.</p>
      </div>
    </>
  );
}
