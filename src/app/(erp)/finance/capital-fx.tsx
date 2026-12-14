import { getDb } from "@/db/client";
import { CapitalBars, HAVE_COLORS, NEED_COLORS, RateLine, Spark } from "@/app/_ui/fx-charts";
import { kes, num, Panel, Pill, shortDate, Stat, Table, usd } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { PAIRS } from "@/domain/fx";
import { capitalRequired, fxPanel, LATE_DAYS_COUNTED } from "@/services/treasury";
import { treasuryAction } from "@/app/actions/treasury";

const PAIR = Object.fromEntries(PAIRS.map((p) => [p.code, p]));
const signed = (n: number, d = 1) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${num(Math.abs(n), d)}`;

/** Capital needed over the next 90 days against what we have, and what the shilling does to the dollar margin. */
export async function CapitalFx({ edit }: { edit: boolean }) {
  const db = await getDb();
  const today = todayIso();
  const [c, fx] = await Promise.all([capitalRequired(db, today), fxPanel(db, today)]);
  const available = c.cashUsd + c.undrawnUsd + c.inflowsUsd;
  const kesNow = fx.kes.at(-1)!.rate;
  const kesYearAgo = fx.kes.at(-53)?.rate ?? fx.kes[0].rate;
  const kesLo = Math.min(...fx.kes.map((p) => p.rate));
  const kesHi = Math.max(...fx.kes.map((p) => p.rate));
  const tenStronger = fx.sensitivity.find((r) => r.movePct === 10)!;
  const facilityRows = [...c.facilities, { name: "", limitUsd: 0, drawnUsd: 0 }].slice(0, 4);

  return (
    <>
      <div className="stats" style={{ marginBottom: 16 }}>
        <Stat label={`To pay out, next ${c.days} days`} value={usd(c.totalNeedUsd)} sub={`To ${shortDate(c.end)}`} />
        <Stat label="Available" value={usd(available)} sub="Cash, undrawn lines and money due in" />
        <Stat label="Headroom" value={usd(c.headroomUsd)} tone={c.headroomUsd < 0 ? "bad" : c.headroomUsd < c.totalNeedUsd * 0.2 ? "warn" : undefined} sub={c.headroomUsd < 0 ? "Short: draw on a line or chase receipts" : "Left after every payment"} />
        <Stat label="USD/KES used" value={num(c.kesPerUsd, 2)} sub={`Market ${num(kesNow, 2)}, ${signed(((kesNow - kesYearAgo) / kesYearAgo) * 100)}% on a year ago${fx.sample ? " (sample)" : ""}`} />
      </div>

      <Panel title={`Capital needed over the next ${c.days} days`} sub={`In USD, converted at ${num(c.kesPerUsd)} KES to the dollar (set under Settings). Customer payments more than ${LATE_DAYS_COUNTED} days late aren't counted.`}>
        <CapitalBars
          days={c.days}
          need={c.needs.map((n, i) => ({ label: n.label, value: n.usd, color: NEED_COLORS[i] }))}
          have={[
            { label: "Cash at the bank", value: c.cashUsd, color: HAVE_COLORS[0] },
            { label: "Undrawn facilities", value: c.undrawnUsd, color: HAVE_COLORS[1] },
            { label: "Customer payments due", value: c.inflowsUsd, color: HAVE_COLORS[2] },
          ]}
        />
        <details className="cap-table">
          <summary>See the figures</summary>
          <Table>
            <thead>
              <tr>
                <th>To pay out</th>
                <th>What it covers</th>
                <th className="num">USD</th>
              </tr>
            </thead>
            <tbody>
              {c.needs.map((n) => (
                <tr key={n.key}>
                  <td>{n.label}</td>
                  <td className="small muted">{n.note}</td>
                  <td className="num">{usd(n.usd)}</td>
                </tr>
              ))}
              <tr>
                <td>
                  <b>Total</b>
                </td>
                <td />
                <td className="num">
                  <b>{usd(c.totalNeedUsd)}</b>
                </td>
              </tr>
              <tr>
                <td>Cash at the bank</td>
                <td className="small muted">As last entered by finance</td>
                <td className="num">{usd(c.cashUsd)}</td>
              </tr>
              {c.facilities.map((f) => (
                <tr key={f.name}>
                  <td>{f.name}</td>
                  <td className="small muted">
                    {usd(f.drawnUsd)} drawn of {usd(f.limitUsd)}
                  </td>
                  <td className="num">{usd(Math.max(0, f.limitUsd - f.drawnUsd))}</td>
                </tr>
              ))}
              <tr>
                <td>Customer payments due</td>
                <td className="small muted">Open invoices due by {shortDate(c.end)}; anything over {LATE_DAYS_COUNTED} days late is left out</td>
                <td className="num">{usd(c.inflowsUsd)}</td>
              </tr>
            </tbody>
          </Table>
        </details>
      </Panel>

      <div className="dash" style={{ marginTop: 16 }}>
        <Panel className="s8" title="US dollar to Kenyan shilling" sub={`Weekly, last two years. Range ${num(kesLo, 2)} to ${num(kesHi, 2)}.`} actions={fx.sample ? <Pill tone="warn">Sample rates</Pill> : undefined}>
          <RateLine points={fx.kes} label="Kenyan shillings to the US dollar" />
          <p className="small muted" style={{ marginTop: 6 }}>
            Higher means a weaker shilling: payroll and local bills cost fewer dollars. {fx.sample ? "These are made-up sample rates until a live feed is connected." : `Rates from ${fx.provider}.`}
          </p>
        </Panel>
        <Panel className="s4" title="Other rates to watch" sub={fx.sample ? "Sample rates" : undefined}>
          <div className="fx-tiles">
            {fx.context.map((p) => {
              const ch = ((p.now - p.yearAgo) / p.yearAgo) * 100;
              const dp = p.pair === "USDLKR" ? 2 : 4;
              return (
                <div key={p.pair} className="fx-tile">
                  <div>
                    <b>{PAIR[p.pair].label}</b>
                    <span className="fx-now num">{num(p.now, dp)}</span>
                    <span className="small muted">{signed(ch)}% on a year ago</span>
                  </div>
                  <Spark points={p.series} />
                  <p className="small muted">{PAIR[p.pair].note}</p>
                </div>
              );
            })}
          </div>
        </Panel>
      </div>

      <Panel title="If the shilling moves" sub={`KES payroll for ${c.days / 30} months (${kes(fx.payrollKes)}) and KES bills due (${kes(fx.localKes)}), against the margin on open orders.`}>
        <Table>
          <thead>
            <tr>
              <th>Shilling</th>
              <th className="num">KES to the dollar</th>
              <th className="num">Payroll, USD</th>
              <th className="num">Local bills, USD</th>
              <th className="num">Margin on open orders</th>
              <th className="num">Change</th>
            </tr>
          </thead>
          <tbody>
            {fx.sensitivity.map((r) => (
              <tr key={r.movePct} className={r.movePct === 0 ? "row-now" : undefined}>
                <td>{r.movePct === 0 ? "Today's rate" : `${Math.abs(r.movePct)}% ${r.movePct > 0 ? "stronger" : "weaker"}`}</td>
                <td className="num">{num(r.kesPerUsd, 2)}</td>
                <td className="num">{usd(r.payrollUsd)}</td>
                <td className="num">{usd(r.localUsd)}</td>
                <td className="num">{usd(r.marginUsd)}</td>
                <td className="num">{r.movePct === 0 ? "–" : <Pill tone={r.changeUsd < 0 ? "bad" : "good"}>{`${r.changeUsd < 0 ? "−" : "+"}${usd(Math.abs(r.changeUsd))}`}</Pill>}</td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p className="small muted" style={{ marginTop: 8 }}>
          Sales are in dollars, so only the shilling costs move. A 10% stronger shilling takes {usd(Math.abs(tenStronger.changeUsd))} off the margin over the period.
        </p>
      </Panel>

      {edit && (
        <Panel title="Cash and facilities" sub="Update these when the bank balance or a line changes. Sample figures until finance enters real ones.">
          <form action={treasuryAction} className="stack">
            <label>
              Cash at the bank, USD
              <input name="cash" type="number" step="1" min="0" inputMode="decimal" defaultValue={c.cashUsd} required style={{ width: 160 }} />
            </label>
            <Table>
              <thead>
                <tr>
                  <th>Facility</th>
                  <th className="num">Limit, USD</th>
                  <th className="num">Drawn, USD</th>
                </tr>
              </thead>
              <tbody>
                {facilityRows.map((f, i) => (
                  <tr key={i}>
                    <td>
                      <input name={`f${i}name`} defaultValue={f.name} placeholder={i === c.facilities.length ? "Add a facility" : undefined} aria-label={`Facility ${i + 1} name`} />
                    </td>
                    <td className="num">
                      <input name={`f${i}limit`} type="number" step="1" min="0" defaultValue={f.limitUsd || ""} aria-label={`Facility ${i + 1} limit`} style={{ width: 130 }} />
                    </td>
                    <td className="num">
                      <input name={`f${i}drawn`} type="number" step="1" min="0" defaultValue={f.drawnUsd || ""} aria-label={`Facility ${i + 1} drawn`} style={{ width: 130 }} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <p className="small muted">Clear a facility's name and amounts to remove it.</p>
            <button className="secondary">Save cash and facilities</button>
          </form>
        </Panel>
      )}
    </>
  );
}
