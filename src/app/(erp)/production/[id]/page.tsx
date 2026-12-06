import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { kg, num, PageHead, Panel, Pill, SHOP_TONE, shortDate } from "@/app/_ui/ui";
import { ROUTINGS } from "@/domain/production";
import { getShopOrder, listMachines, SHOP_STATUS } from "@/services/production";
import { musterBetween } from "@/services/people";
import { logProductionAction, shopOrderAction } from "@/app/actions/v2";
import { eq } from "drizzle-orm";
import { productionLogs } from "@/db/schema";
import { efficiency } from "@/domain/actuals";
import { todayIso } from "@/domain/dates";
import { DOWNTIME_REASONS } from "@/services/production";

const when = (d: Date | null) =>
  d ? d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" }) : "–";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return { title: `Shop order ${(await params).id}` };
}

export default async function ShopOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const u = await requireUser();
  const db = await getDb();
  const d = await getShopOrder(db, Number(id));
  if (!d) notFound();
  const edit = can(u.role, "editProduction");
  const machines = (await listMachines(db)).filter((m) => m.workCentre === d.machine?.workCentre && m.active);
  const crew = (await musterBetween(db, "2000-01-01", "2999-12-31")).filter((r) => r.m.shopOrderId === d.s.id);
  const routing = d.blend.productType === "teabag" ? ROUTINGS.teabag : ROUTINGS.bulk;
  const status = d.s.status as keyof typeof SHOP_STATUS;
  const logs = await db.select().from(productionLogs).where(eq(productionLogs.shopOrderId, d.s.id)).orderBy(productionLogs.startedAt);
  const doneKg = logs.reduce((t, l) => t + l.kgDone, 0);
  const eff = d.machine && logs.length ? efficiency(d.machine, logs) : null;
  const time = (x: Date) => x.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });
  return (
    <>
      <PageHead
        title={`Shop order ${d.s.shopOrderNo}`}
        lede={
          <>
            {num(d.s.units)} x {d.pack.name} of {d.blend.name} for {d.customer.name}, order <Link href={`/orders/${d.order.id}`}>{d.order.orderNo}</Link>
          </>
        }
        actions={
          <>
            <Pill tone={SHOP_TONE[status]}>{SHOP_STATUS[status]}</Pill>
            {d.s.late && <Pill tone="bad">Late for cut-off</Pill>}
          </>
        }
      />
      <Flash sp={sp} />
      <div className="split">
        <div>
          <Panel title="Plan">
            <dl className="pairs">
              <dt>Kg to make</dt>
              <dd className="num">{kg(d.s.kg)}</dd>
              <dt>Machine</dt>
              <dd>{d.machine ? `${d.machine.name}, crew of ${d.s.crewNeeded}` : <span className="worse">None assigned</span>}</dd>
              <dt>Planned start</dt>
              <dd>{when(d.s.plannedStart)}</dd>
              <dt>Planned finish</dt>
              <dd>{when(d.s.plannedFinish)}</dd>
              <dt>Tea Board inspection</dt>
              <dd>{shortDate(d.s.inspectionOn)}</dd>
              <dt>Cargo cut-off</dt>
              <dd className={d.s.late ? "worse" : ""}>{shortDate(d.s.cargoCutoffOn)}</dd>
              {d.s.status === "done" && (
                <>
                  <dt>Packed out</dt>
                  <dd className="num">
                    {kg(d.s.kgOut)}, loss {num(d.s.lossPct, 2)}%
                  </dd>
                </>
              )}
            </dl>
          </Panel>
          <Panel title="Packaging for this run" flush>
            <div className="table-wrap" style={{ margin: 0, border: 0 }}>
              <table>
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="n">Needed</th>
                    <th className="n">On hand</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {d.materials.map((m) => (
                    <tr key={m.itemId}>
                      <td>{m.name}</td>
                      <td className="n">
                        {num(m.need, m.need < 10 ? 2 : 0)} {m.unit}
                      </td>
                      <td className="n">{num(m.onHand, m.onHand < 10 ? 2 : 0)}</td>
                      <td>{m.onHand >= m.need ? <Pill tone="good">Enough</Pill> : <Pill tone="bad">Short {num(m.need - m.onHand)}</Pill>}</td>
                    </tr>
                  ))}
                  {d.materials.length === 0 && (
                    <tr>
                      <td colSpan={4} className="muted">
                        No bill of materials for {d.pack.code}. Add one under Packaging and POs.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
          <Panel title="Shift log" flush>
            <div className="log-head">
              <span>
                <b>{kg(doneKg)}</b> of {kg(d.s.kg)} done
              </span>
              {eff && eff.efficiencyPct !== null && (
                <span className="small muted">
                  Running at {num(eff.efficiencyPct)}% of plan, {num(eff.availabilityPct)}% of hours running
                </span>
              )}
            </div>
            <div className="table-wrap" style={{ margin: 0, border: 0 }}>
              <table>
                <thead>
                  <tr>
                    <th>Day</th>
                    <th>Shift</th>
                    <th>From</th>
                    <th>To</th>
                    <th className="n">Kg</th>
                    <th className="n">Stopped</th>
                    <th>Why</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td>{shortDate(l.workDate)}</td>
                      <td>{l.shift === "night" ? "Night" : "Day"}</td>
                      <td>{time(l.startedAt)}</td>
                      <td>{time(l.endedAt)}</td>
                      <td className="n">{num(l.kgDone)}</td>
                      <td className="n">{l.downtimeMinutes ? `${l.downtimeMinutes} min` : "–"}</td>
                      <td className="small muted">{l.downtimeReason ?? ""}</td>
                    </tr>
                  ))}
                  {logs.length === 0 && (
                    <tr>
                      <td colSpan={7} className="muted">
                        Nothing logged yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
          {crew.length > 0 && (
            <Panel title="Crew booked to this run" flush>
              <div className="table-wrap" style={{ margin: 0, border: 0 }}>
                <table>
                <thead>
                  <tr>
                    <th>Day</th>
                    <th>Shift</th>
                    <th>Name</th>
                  </tr>
                </thead>
                <tbody>
                  {crew.map((c) => (
                    <tr key={c.m.id}>
                      <td>{shortDate(c.m.workDate)}</td>
                      <td>{c.m.shift}</td>
                      <td>{c.e.name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </Panel>
          )}
        </div>
        <div>
          {d.s.holdReason && d.s.status !== "done" && (
            <div className="msg error">
              <b>On hold.</b> {d.s.holdReason}
              <div className="small">Held by {d.s.heldBy ?? "the planner"}. Clear the hold on the job board before releasing, starting or logging it.</div>
            </div>
          )}
          {d.blockers.length > 0 && (
            <div className="msg error">
              <b>Can&apos;t release yet.</b>
              <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                {d.blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          )}
          {edit && (
            <Panel title="Next step">
              {status === "planned" && (
                <form action={shopOrderAction} className="stack">
                  <input type="hidden" name="id" value={d.s.id} />
                  <input type="hidden" name="step" value="release" />
                  <p className="small muted">Releasing issues the packaging from stock to the floor.</p>
                  <button disabled={d.blockers.length > 0}>Release to the floor</button>
                </form>
              )}
              {status === "released" && (
                <form action={shopOrderAction}>
                  <input type="hidden" name="id" value={d.s.id} />
                  <input type="hidden" name="step" value="start" />
                  <button>Start the run</button>
                </form>
              )}
              {(status === "released" || status === "running") && (
                <form action={logProductionAction} className="stack log-form">
                  <input type="hidden" name="id" value={d.s.id} />
                  <div className="inline">
                    <label>
                      Day
                      <input type="date" name="workDate" defaultValue={todayIso()} required />
                    </label>
                    <label>
                      Shift
                      <select name="shift" defaultValue="day">
                        <option value="day">Day</option>
                        <option value="night">Night</option>
                      </select>
                    </label>
                    <label>
                      From
                      <input type="time" name="start" defaultValue="06:00" required />
                    </label>
                    <label>
                      To
                      <input type="time" name="end" defaultValue="16:00" required />
                    </label>
                  </div>
                  <div className="inline">
                    <label>
                      Kg done
                      <input type="number" name="kgDone" step="0.1" min="0" required style={{ width: 110 }} />
                    </label>
                    <label>
                      Minutes stopped
                      <input type="number" name="downtimeMinutes" min="0" defaultValue={0} style={{ width: 90 }} />
                    </label>
                    <label>
                      Why
                      <select name="downtimeReason" defaultValue="">
                        <option value="">No stop</option>
                        {DOWNTIME_REASONS.map((r) => (
                          <option key={r} value={r}>
                            {r.replace("_", " ")}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    Photo of the packed job, if this shift finishes it
                    <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" />
                  </label>
                  <button>Log the shift</button>
                  <p className="small muted" style={{ margin: 0 }}>
                    The first log starts the run. When the logs reach {kg(d.s.kg)}, a photo with that shift finishes the job; without one it stays running until it&apos;s finished below.
                  </p>
                </form>
              )}
              {status === "running" && (
                <form action={shopOrderAction} className="stack" style={{ marginTop: 16 }} id="finish">
                  <input type="hidden" name="id" value={d.s.id} />
                  <input type="hidden" name="step" value="finish" />
                  <label>
                    Kg packed out
                    <input name="kgOut" type="number" step="0.001" defaultValue={d.s.kg} required />
                  </label>
                  <label>
                    Photo of the packed job
                    <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" required />
                  </label>
                  <button className="secondary">Finish now and book the kg</button>
                </form>
              )}
              {status === "done" && (
                <div className="stack">
                  <p className="muted" style={{ margin: 0 }}>Done {when(d.s.finishedAt)}.</p>
                  {d.s.completionPhoto ? (
                    <a href={`/api/files/${d.s.completionPhoto}`} target="_blank" rel="noopener" className="job-photo">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/api/files/${d.s.completionPhoto}`} alt={`${d.s.shopOrderNo} as packed`} width={240} height={180} loading="lazy" />
                    </a>
                  ) : (
                    <p className="small muted" style={{ margin: 0 }}>No photo: it finished before photos were required.</p>
                  )}
                </div>
              )}
              {status !== "done" && machines.length > 1 && (
                <form action={shopOrderAction} className="inline" style={{ marginTop: 16 }}>
                  <input type="hidden" name="id" value={d.s.id} />
                  <input type="hidden" name="step" value="move" />
                  <label>
                    Move to machine
                    <select name="machineId" defaultValue={d.s.machineId ?? undefined}>
                      {machines.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button className="secondary">Move</button>
                </form>
              )}
            </Panel>
          )}
          <Panel title={`Routing, ${d.blend.productType === "teabag" ? "tea bags" : "bulk"}`}>
            <ol style={{ margin: 0, paddingLeft: 20 }}>
              {routing.map((r) => (
                <li key={r} style={{ padding: "3px 0" }}>
                  {r}
                </li>
              ))}
            </ol>
          </Panel>
        </div>
      </div>
    </>
  );
}
