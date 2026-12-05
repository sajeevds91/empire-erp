import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { kg, num, PageHead, Panel, Pill, SHOP_TONE, shortDate, Table } from "@/app/_ui/ui";
import { ROUTINGS } from "@/domain/production";
import { getShopOrder, listMachines, SHOP_STATUS } from "@/services/production";
import { musterBetween } from "@/services/people";
import { shopOrderAction } from "@/app/actions/v2";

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
          {crew.length > 0 && (
            <Panel title="Crew booked to this run" flush>
              <Table>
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
              </Table>
            </Panel>
          )}
        </div>
        <div>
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
              {status === "running" && (
                <form action={shopOrderAction} className="stack">
                  <input type="hidden" name="id" value={d.s.id} />
                  <input type="hidden" name="step" value="finish" />
                  <label>
                    Kg packed out
                    <input name="kgOut" type="number" step="0.001" defaultValue={d.s.kg} required />
                  </label>
                  <button>Finish and book the kg</button>
                </form>
              )}
              {status === "done" && <p className="muted">Done {when(d.s.finishedAt)}.</p>}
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
