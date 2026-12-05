import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { Empty, kg, num, PageHead, Panel, Pill, shortDate, Table } from "@/app/_ui/ui";
import { addDays } from "@/domain/dates";
import { todayIso } from "@/domain/dates";
import { atRiskOrders, freeCapacity, machineActuals, projectJobs, type MachineActuals } from "@/services/actuals";

export const metadata = { title: "Plan vs actual" };

const ACTUAL = "#1F5C4A";
const PLAN = "#C6D6CD";
const SHORT = "#B8651B";

/** Fourteen days of plan against actual for one machine: a pale plan bar behind each day's actual. */
function DayBars({ a }: { a: MachineActuals }) {
  const W = 560;
  const H = 150;
  const padL = 44;
  const padB = 22;
  const max = Math.max(1, ...a.days.map((d) => Math.max(d.planKg, d.actualKg)));
  const step = (W - padL) / a.days.length;
  const bw = Math.min(22, step * 0.62);
  const y = (v: number) => (H - padB) * (1 - v / max) + 4;
  const ticks = [0, max / 2, max];
  return (
    <svg viewBox={`0 0 ${W} ${H + 6}`} className="day-bars" role="img" aria-label={`${a.machine.name}: plan and actual kg per day`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="#E3E8E5" />
          <text x={padL - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="#6B7770">
            {t >= 1000 ? `${num(t / 1000, 1)}t` : num(t)}
          </text>
        </g>
      ))}
      {a.days.map((d, i) => {
        const x = padL + i * step + (step - bw) / 2;
        const short = d.planKg > 0 && d.actualKg < d.planKg * 0.9;
        const dow = new Date(`${d.day}T00:00:00Z`).getUTCDay();
        return (
          <g key={d.day} className="day-bar">
            <title>{`${shortDate(d.day)}: ${d.hours ? `${num(d.actualKg)} kg made against ${num(d.planKg)} kg planned for ${num(d.hours, 1)} hours logged${d.downtimeMinutes ? `, ${d.downtimeMinutes} min stopped` : ""}` : "nothing logged"}`}</title>
            <rect x={x - 3} y={y(d.planKg)} width={bw + 6} height={Math.max(0, H - padB + 4 - y(d.planKg))} rx="3" fill={PLAN} />
            {d.actualKg > 0 && <rect x={x + 2} y={y(d.actualKg)} width={bw - 4} height={Math.max(1, H - padB + 4 - y(d.actualKg))} rx="2" fill={short ? SHORT : ACTUAL} />}
            {(i % 2 === 0 || a.days.length <= 7) && (
              <text x={x + bw / 2} y={H + 2} textAnchor="middle" fontSize="10" fill={dow === 0 ? "#9AA7A0" : "#4A5650"}>
                {new Date(`${d.day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

const pctOr = (n: number | null) => (n === null ? "–" : `${num(n)}%`);

export default async function ActualsPage() {
  await requireUser();
  const db = await getDb();
  const today = todayIso();
  const from = addDays(today, -13);
  const [acts, proj, risk, free] = await Promise.all([machineActuals(db, from, today), projectJobs(db, today), atRiskOrders(db, today), freeCapacity(db, today)]);
  const slipping = proj.filter((p) => p.slipDays > 0 || p.late).sort((a, b) => b.slipDays - a.slipDays);
  return (
    <>
      <PageHead
        title="Plan vs actual"
        lede="What each machine made against what the plan expected for the hours it ran, what the slow running does to the jobs behind, and the free hours left to sell."
        actions={
          <Link className="btn secondary" href="/production">
            Production plan
          </Link>
        }
      />
      {risk.length > 0 && (
        <div className="msg error" role="status">
          <b>
            {risk.length} order{risk.length === 1 ? "" : "s"} at risk.
          </b>{" "}
          At the speed the machines are really running, {risk.map((r) => `${r.order.orderNo} (${r.order.customer})`).join(", ")} will miss {risk.length === 1 ? "its" : "their"} cut-off or delivery date.
        </div>
      )}
      <div className="bar-key small" aria-hidden="true">
        <span>
          <i style={{ background: PLAN }} /> Planned for the hours logged
        </span>
        <span>
          <i style={{ background: ACTUAL }} /> Made
        </span>
        <span>
          <i style={{ background: SHORT }} /> Made, more than 10% short
        </span>
      </div>
      <div className="machines-grid">
        {acts.map((a) => {
          const actualAbs = a.eff.efficiencyPct === null ? null : (a.eff.efficiencyPct / 100) * a.machine.efficiencyPct;
          return (
            <section key={a.machine.id} className="panel">
              <div className="panel-head">
                <h3>{a.machine.name}</h3>
                <span className="more small muted">Planned at {num(a.machine.efficiencyPct)}% efficiency</span>
              </div>
              <div className="eff-stats">
                <div>
                  <div className={`v ${a.eff.efficiencyPct !== null && a.eff.efficiencyPct < 90 ? "short-ink" : ""}`}>{pctOr(a.eff.efficiencyPct)}</div>
                  <div className="l">Of plan</div>
                  <div className="s">{actualAbs === null ? "No logs" : `Really ${num(actualAbs)}% efficient`}</div>
                </div>
                <div>
                  <div className="v">{pctOr(a.eff.availabilityPct)}</div>
                  <div className="l">Availability</div>
                  <div className="s">Hours running</div>
                </div>
                <div>
                  <div className="v">{pctOr(a.eff.performancePct)}</div>
                  <div className="l">Performance</div>
                  <div className="s">Against rated speed</div>
                </div>
                <div>
                  <div className="v">{a.eff.kg >= 10000 ? `${num(a.eff.kg / 1000, 1)} t` : num(a.eff.kg)}</div>
                  <div className="l">Made, 14 days</div>
                  <div className="s">{num(a.eff.hours)} hours logged</div>
                </div>
              </div>
              {a.eff.hours > 0 ? <DayBars a={a} /> : <Empty>Nothing logged in the last 14 days.</Empty>}
            </section>
          );
        })}
      </div>

      <Panel title="Knock-on: jobs that finish later at the real speed" className="mt">
        {slipping.length ? (
          <Table>
            <thead>
              <tr>
                <th>Shop order</th>
                <th>Machine</th>
                <th>Planned finish</th>
                <th>Finish at real speed</th>
                <th className="n">Slip</th>
                <th>Cut-off</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {slipping.map((p) => (
                <tr key={p.shopOrderId}>
                  <td>
                    <Link href={`/production/${p.shopOrderId}`}>{p.shopOrderNo}</Link>
                  </td>
                  <td>{p.machine.name}</td>
                  <td>{shortDate(p.plannedFinishDay)}</td>
                  <td>{shortDate(p.projectedFinishDay)}</td>
                  <td className="n">
                    {p.slipDays} day{p.slipDays === 1 ? "" : "s"}
                  </td>
                  <td>{shortDate(p.cutoffOn)}</td>
                  <td>{p.late ? <Pill tone="bad">Misses cut-off</Pill> : <Pill tone="warn">Still in time</Pill>}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>Every open job still finishes when the plan says.</Empty>
        )}
      </Panel>

      <Panel title="Orders at risk">
        {risk.length ? (
          <Table>
            <thead>
              <tr>
                <th>Order</th>
                <th>Customer</th>
                <th>Shop order</th>
                <th>Ready at real speed</th>
                <th>Cut-off</th>
                <th>Delivery</th>
                <th className="n">Days over</th>
              </tr>
            </thead>
            <tbody>
              {risk.map((r) => (
                <tr key={`${r.order.id}-${r.job.shopOrderId}`}>
                  <td>
                    <Link href={`/orders/${r.order.id}`}>{r.order.orderNo}</Link>
                  </td>
                  <td>{r.order.customer}</td>
                  <td>
                    {r.job.shopOrderNo} <span className="small muted">on {r.job.machine.name}</span>
                  </td>
                  <td className={r.job.projectedFinishDay ? "" : "bad"}>{r.job.projectedFinishDay ? shortDate(addDays(r.job.projectedFinishDay, 1)) : "Can't finish"}</td>
                  <td className={r.reason === "cut_off" ? "bad" : ""}>{shortDate(r.job.cutoffOn)}</td>
                  <td className={r.reason === "delivery" ? "bad" : ""}>{shortDate(r.order.requiredDelivery)}</td>
                  <td className="n bad">{r.daysOver ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>No order is at risk at the speed the machines are running.</Empty>
        )}
      </Panel>

      <Panel title="Free capacity, next 14 days: what to offer">
        <Table>
          <thead>
            <tr>
              <th>Machine</th>
              <th className="n">Open hours</th>
              <th className="n">Open kg</th>
              <th>First free day</th>
              <th>Passed stock could make</th>
            </tr>
          </thead>
          <tbody>
            {free.map((f) => (
              <tr key={f.machine.id}>
                <td>{f.machine.name}</td>
                <td className="n">{num(f.openHours)}</td>
                <td className="n">{num(f.openKg)}</td>
                <td>{f.firstFreeDay ? shortDate(f.firstFreeDay) : <span className="muted">Full</span>}</td>
                <td>
                  {f.makeable.length ? (
                    <ul className="makeable">
                      {f.makeable.slice(0, 3).map((m) => (
                        <li key={m.blend.id}>
                          <b>{m.blend.code}</b> up to {kg(m.maxKg)}
                          {m.maxKg < f.openKg && m.limitingStandard && <span className="small muted"> (runs out of {m.limitingStandard})</span>}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="small muted">{f.openKg ? "Not enough passed stock for an approved blend" : "No free hours"}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Panel>
    </>
  );
}
