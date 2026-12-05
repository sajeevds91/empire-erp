import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { blends as blendsT, invoices, packSizes, shipmentOrders, shipments } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash, fmt } from "@/app/_ui/flash";
import { kg, money, num, ORDER_TONE, PageHead, Panel, Pill, SHIP_TONE_SAFE, SHOP_TONE, shortDate, Steps, Table } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { listFollowUps } from "@/services/follow-ups";
import { shopOrdersForOrders } from "@/services/production";
import { allowedNext, getOrder, piCheck, STATUS_LABELS, type OrderStatus } from "@/services/orders";
import {
  addLineAction,
  allocateAction,
  completeFollowUpAction,
  issuePiAction,
  noteAction,
  releaseAction,
  removeLineAction,
  scheduleFollowUpAction,
  setDeliveryAction,
  setLineMachineAction,
  setOwnerAction,
  statusAction,
} from "@/app/actions/erp";
import { BOTTLENECK_LABELS } from "@/domain/bottlenecks";
import { WORK_CENTRE_FOR } from "@/services/orders";
import { listMachines } from "@/services/production";
import { orderControl } from "@/services/sales";
import { listUsers } from "@/services/users";
import { planProductionAction } from "@/app/actions/v2";
import { ContainerFill } from "@/app/_ui/container-fill";
import { orderFill } from "@/services/containers";

const FLOW: OrderStatus[] = ["enquiry", "confirmed", "pi_issued", "allocated", "in_production", "packed", "shipped", "closed"];

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return { title: `Order ${(await params).id}` };
}

export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const u = await requireUser();
  const db = await getDb();
  const d = await getOrder(db, Number(id));
  if (!d) notFound();
  const { order: o, customer } = d;
  const status = o.status as OrderStatus;
  const today = todayIso();
  const editableLines = ["enquiry", "confirmed"].includes(status) && can(u.role, "editOrders");
  const check = editableLines && d.lines.length ? await piCheck(db, o.id) : null;
  const approved = editableLines ? await db.select().from(blendsT).where(eq(blendsT.status, "approved")) : [];
  const packs = editableLines ? await db.select().from(packSizes).where(eq(packSizes.active, true)) : [];
  const [fus, shops, ship, invs] = await Promise.all([
    listFollowUps(db, { customerId: customer.id }),
    shopOrdersForOrders(db, [o.id]),
    db.select({ s: shipments }).from(shipmentOrders).innerJoin(shipments, eq(shipmentOrders.shipmentId, shipments.id)).where(eq(shipmentOrders.orderId, o.id)),
    can(u.role, "viewFinance") ? db.select().from(invoices).where(eq(invoices.orderId, o.id)) : Promise.resolve([]),
  ]);
  const orderFus = fus.filter((f) => f.f.orderId === o.id);
  const [[control], machineList, people] = await Promise.all([orderControl(db, today, [o.id]), listMachines(db), listUsers(db)]);
  const canEdit = can(u.role, "editOrders") && !["shipped", "closed", "cancelled"].includes(status);
  const machineName = new Map(machineList.map((m) => [m.id, m.name]));
  const owner = people.find((p) => p.id === o.ownerId);
  const fill = d.lines.length ? await orderFill(db, o.id) : null;
  const showCost = can(u.role, "issuePi") || u.role === "director";
  const back = `/orders/${o.id}`;
  const canPlan = status === "allocated" && can(u.role, "editProduction") && shops.length < d.lines.length;
  const meta = [`${o.incoterm} ${o.destination ?? ""}`.trim(), o.shipBy ? `ship by ${shortDate(o.shipBy, true)}` : null, o.coordinator ? `coordinator ${o.coordinator}` : null, o.source === "agent" ? "taken by the voice agent" : null].filter(Boolean).join(", ");
  return (
    <>
      <PageHead
        title={`${o.orderNo} for ${customer.name}`}
        lede={
          <>
            <Pill tone={ORDER_TONE[status]}>{STATUS_LABELS[status]}</Pill> {meta}.{" "}
            {customer.creditHold && <Pill tone="bad">Customer on credit hold</Pill>}
          </>
        }
      />
      <Flash sp={sp} />
      {status !== "cancelled" && <Steps steps={FLOW.map((k) => ({ key: k, label: STATUS_LABELS[k] }))} current={status} />}

      <Panel title="Order control" className="mt">
        <div className="control-grid">
          <div>
            <div className="small muted">Holding it up</div>
            {control?.bottlenecks.length ? (
              <ul className="holdups">
                {control.bottlenecks.map((b) => (
                  <li key={b.code}>
                    <Pill tone={b.severity}>{BOTTLENECK_LABELS[b.code]}</Pill> <span className="small">{b.text}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="small" style={{ margin: "4px 0 0" }}>
                {["shipped", "closed", "cancelled"].includes(status) ? "Nothing: the order is finished." : "Nothing. It's moving."}
              </p>
            )}
          </div>
          <div>
            <div className="small muted">Required delivery</div>
            {canEdit ? (
              <form action={setDeliveryAction} className="inline">
                <input type="hidden" name="orderId" value={o.id} />
                <input type="date" name="requiredDelivery" defaultValue={o.requiredDelivery ?? ""} required aria-label="Required delivery" />
                <button className="small secondary">Save date</button>
              </form>
            ) : (
              <div>{o.requiredDelivery ? shortDate(o.requiredDelivery, true) : "Not set"}</div>
            )}
            {control && <div className="small muted">Last action {control.ref.idleDays === 0 ? "today" : `${control.ref.idleDays} day${control.ref.idleDays === 1 ? "" : "s"} ago`}</div>}
          </div>
          <div>
            <div className="small muted">Owner</div>
            {canEdit ? (
              <form action={setOwnerAction} className="inline">
                <input type="hidden" name="orderId" value={o.id} />
                <select name="ownerId" defaultValue={o.ownerId ?? ""} aria-label="Owner">
                  <option value="">Unassigned</option>
                  {people
                    .filter((p) => p.active && ["sales", "director"].includes(p.role))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
                <button className="small secondary">Save owner</button>
              </form>
            ) : (
              <div>{owner?.name ?? "Unassigned"}</div>
            )}
          </div>
        </div>
      </Panel>

      {o.requestedItems && o.requestedItems.length > 0 && (
        <Panel title="What the customer asked for">
          <ul>
            {o.requestedItems.map((r, i) => (
              <li key={i}>
                {r.units ? `${r.units} x ${r.packCode ?? "pack"}` : `${r.kg} kg`} of {r.blendCode}
                {r.targetPricePerKg ? ` at ${r.targetPricePerKg} a kg` : ""}
                {r.note ? `, ${r.note}` : ""}
              </li>
            ))}
          </ul>
          <p className="hint" style={{ marginBottom: 0 }}>Price each item into an order line below.</p>
        </Panel>
      )}

      <h2>Lines</h2>
      <Table>
        <thead>
          <tr>
            <th>Blend</th>
            <th>Pack</th>
            <th className="n">Units</th>
            <th className="n">Kg</th>
            <th className="n">Price a kg</th>
            <th className="n">Value, {o.currency}</th>
            <th>Machine</th>
            {showCost && (
              <>
                <th className="n">Cost a kg</th>
                <th className="n">Margin</th>
              </>
            )}
            {editableLines && <th></th>}
          </tr>
        </thead>
        <tbody>
          {d.lines.map(({ line, blend, pack }) => {
            const c = (check?.lines.find((x) => x.lineId === line.id) ?? line.costing) as { totalCostPerKg?: number; marginPct?: number; meetsMinimum?: boolean; minimumPricePerKg?: number } | null;
            return (
              <tr key={line.id}>
                <td>{blend.code}</td>
                <td>{pack.code}</td>
                <td className="n">{num(line.units)}</td>
                <td className="n">{num(line.kg)}</td>
                <td className="n">{fmt(line.pricePerKg, 3)}</td>
                <td className="n">{num(line.kg * line.pricePerKg)}</td>
                <td>
                  {canEdit ? (
                    <form action={setLineMachineAction} className="inline tight">
                      <input type="hidden" name="orderId" value={o.id} />
                      <input type="hidden" name="lineId" value={line.id} />
                      <select name="machineId" defaultValue={line.machineId ?? ""} aria-label={`Machine for ${blend.code}`}>
                        <option value="">Not set</option>
                        {machineList
                          .filter((m) => m.active && m.workCentre === WORK_CENTRE_FOR[blend.productType])
                          .map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                      </select>
                      <button className="small link">Save</button>
                    </form>
                  ) : line.machineId ? (
                    machineName.get(line.machineId)
                  ) : (
                    <span className="bad small">Not set</span>
                  )}
                </td>
                {showCost && (
                  <>
                    <td className="n">{fmt(c?.totalCostPerKg, 3)}</td>
                    <td className={`n ${c && !c.meetsMinimum ? "bad" : ""}`}>
                      {fmt(c?.marginPct, 1)}%{c && !c.meetsMinimum && <div className="small">Minimum price {fmt(c.minimumPricePerKg, 3)}</div>}
                    </td>
                  </>
                )}
                {editableLines && (
                  <td>
                    <form action={removeLineAction}>
                      <input type="hidden" name="orderId" value={o.id} />
                      <input type="hidden" name="lineId" value={line.id} />
                      <button className="small link">Remove</button>
                    </form>
                  </td>
                )}
              </tr>
            );
          })}
          <tr className="total">
            <td colSpan={3}>Total</td>
            <td className="n">{num(d.totalKg)}</td>
            <td></td>
            <td className="n">{num(d.totalValue)}</td>
            <td></td>
            {showCost && <td colSpan={2}></td>}
            {editableLines && <td></td>}
          </tr>
        </tbody>
      </Table>
      {fill && (
        <Panel title={`Container fill, ${fill.type} ft`} className="mt">
          <ContainerFill fill={fill} type={fill.type} />
        </Panel>
      )}

      {editableLines && (
        <Panel title="Add a line">
          <form action={addLineAction} className="inline">
            <input type="hidden" name="orderId" value={o.id} />
            <label>
              Blend, approved only
              <select name="blendId" required>
                {approved.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code}, {b.productType === "teabag" ? "tea bags" : "bulk"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Pack
              <select name="packSizeId" required>
                {packs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} ({p.netKg} kg)
                  </option>
                ))}
              </select>
            </label>
            <label>
              Units
              <input name="units" style={{ width: 80 }} />
            </label>
            <label>
              or kg
              <input name="kg" style={{ width: 90 }} />
            </label>
            <label>
              Price a kg
              <input name="price" style={{ width: 90 }} required />
            </label>
            <label>
              Machine
              <select name="machineId" defaultValue="">
                <option value="">Set later</option>
                {machineList
                  .filter((m) => m.active)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </label>
            <button>Add line</button>
          </form>
        </Panel>
      )}

      {check && (
        <Panel title="Pro forma invoice">
          {check.canIssue ? (
            <p className="msg ok">All rules pass: margins, credit hold, overdue invoices and credit limit.</p>
          ) : (
            <div className="msg error">
              <strong>Blocked</strong>
              <ul>
                {check.blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          )}
          {can(u.role, "issuePi") && (
            <form action={issuePiAction} className="inline">
              <input type="hidden" name="orderId" value={o.id} />
              {!check.canIssue && can(u.role, "overridePi") && (
                <label>
                  Director override reason
                  <input name="overrideReason" size={50} required minLength={10} />
                </label>
              )}
              {(check.canIssue || can(u.role, "overridePi")) && <button>{check.canIssue ? "Issue PI" : "Override and issue PI"}</button>}
            </form>
          )}
        </Panel>
      )}

      {d.pis.length > 0 && (
        <p>
          Pro formas:{" "}
          {d.pis.map((p) => (
            <Link key={p.id} href={`/orders/${o.id}/pi/${p.id}`} style={{ marginRight: 10 }}>
              {p.piNo}
              {p.overrideReason ? " (override)" : ""}
            </Link>
          ))}
        </p>
      )}

      <div className="split">
        <Panel title="Stock">
          {d.allocations.length === 0 ? (
            <p className="muted small">No stock allocated yet.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <th>Lot</th>
                  <th>Sale</th>
                  <th className="n">Kg</th>
                  <th className="n">Cost a kg</th>
                </tr>
              </thead>
              <tbody>
                {d.allocations.map(({ a, lot }) => (
                  <tr key={a.id}>
                    <td>
                      {lot.broker} {lot.brokerLot}
                      <div className="small muted">
                        {lot.garden} {lot.grade}
                      </div>
                    </td>
                    <td className="nowrap small">{shortDate(lot.saleDate)}</td>
                    <td className="n">{num(a.kg)}</td>
                    <td className="n">{fmt(a.costPerKg, 3)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          <div className="row" style={{ marginTop: 10 }}>
            {status === "pi_issued" && can(u.role, "allocateStock") && (
              <form action={allocateAction}>
                <input type="hidden" name="orderId" value={o.id} />
                <button>Allocate stock, oldest first</button>
              </form>
            )}
            {status === "allocated" && can(u.role, "allocateStock") && shops.length === 0 && (
              <form action={releaseAction}>
                <input type="hidden" name="orderId" value={o.id} />
                <button className="secondary">Release stock</button>
              </form>
            )}
          </div>
        </Panel>
        <Panel title="Production" more={shops.length ? { href: "/production", label: "Production plan" } : undefined}>
          {shops.length === 0 ? (
            <p className="muted small">{status === "allocated" ? "Stock is allocated. Plan production to put this order on the machines." : "Production is planned once stock is allocated."}</p>
          ) : (
            <ul className="list-plain">
              {shops.map((s) => (
                <li key={s.id}>
                  <span>
                    <Link href={`/production/${s.id}`}>{s.shopOrderNo}</Link> <Pill tone={SHOP_TONE[s.status]}>{s.status}</Pill>
                    {s.late && s.status !== "done" && <Pill tone="bad">Late</Pill>}
                    <div className="small muted">
                      {kg(s.kg)}, inspection {shortDate(s.inspectionOn)}, cut-off {shortDate(s.cargoCutoffOn)}
                    </div>
                  </span>
                  <span className="when">{s.plannedStart ? shortDate(s.plannedStart.toISOString().slice(0, 10)) : "–"}</span>
                </li>
              ))}
            </ul>
          )}
          {canPlan && (
            <form action={planProductionAction} style={{ marginTop: 10 }}>
              <input type="hidden" name="orderId" value={o.id} />
              <button>Plan production</button>
              <span className="hint"> Scheduled back from the cargo cut-off, less a day for inspection.</span>
            </form>
          )}
        </Panel>
      </div>

      {(ship.length > 0 || invs.length > 0) && (
        <div className="split">
          <Panel title="Shipment">
            {ship.length === 0 ? (
              <p className="muted small">Not on a shipment yet.</p>
            ) : (
              ship.map(({ s }) => (
                <p key={s.id} style={{ margin: 0 }}>
                  <Link href={`/shipments/${s.id}`}>{s.shipmentNo}</Link> <Pill tone={SHIP_TONE_SAFE(s.status)}>{s.status}</Pill>
                  <span className="small muted">
                    {" "}
                    {s.vessel ?? "vessel not set"}, sails {shortDate(s.etd)}
                  </span>
                </p>
              ))
            )}
          </Panel>
          {can(u.role, "viewFinance") && (
            <Panel title="Invoices" more={{ href: "/finance", label: "Finance" }}>
              {invs.length === 0 ? (
                <p className="muted small">Invoiced when the shipment is marked shipped.</p>
              ) : (
                <ul className="list-plain">
                  {invs.map((i) => (
                    <li key={i.id}>
                      <span>
                        {i.invoiceNo} {i.status === "paid" ? <Pill tone="good">Paid</Pill> : i.dueOn < today ? <Pill tone="bad">Overdue</Pill> : <Pill>Open</Pill>}
                        <div className="small muted">
                          {money(i.amount, i.currency)}, paid {money(i.paid, i.currency)}
                        </div>
                      </span>
                      <span className="when">Due {shortDate(i.dueOn)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          )}
        </div>
      )}

      {can(u.role, "editOrders") && allowedNext(status).length > 0 && (
        <div className="row" style={{ margin: "12px 0" }}>
          {allowedNext(status).map((n) => (
            <form action={statusAction} key={n}>
              <input type="hidden" name="orderId" value={o.id} />
              <input type="hidden" name="status" value={n} />
              <button className={n === "cancelled" ? "danger small" : "secondary small"}>{n === "cancelled" ? "Cancel order" : `Mark ${STATUS_LABELS[n].toLowerCase()}`}</button>
            </form>
          ))}
        </div>
      )}

      <div className="split">
        <Panel title="Follow-ups">
          {orderFus.length === 0 && <p className="muted small">None booked.</p>}
          <ul className="list-plain">
            {orderFus.map(({ f }) => (
              <li key={f.id} style={{ display: "block" }}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <span>
                    {f.reason} <Pill>{f.owner}</Pill>
                  </span>
                  <span className="when">{shortDate(f.dueAt.toISOString().slice(0, 10))}</span>
                </div>
                <form action={completeFollowUpAction} className="inline" style={{ marginTop: 6 }}>
                  <input type="hidden" name="id" value={f.id} />
                  <input type="hidden" name="back" value={back} />
                  <input name="outcome" placeholder="What happened" aria-label="Outcome" required />
                  <input name="nextInDays" placeholder="Again in days" aria-label="Again in days" style={{ width: 110 }} />
                  <button className="small secondary">Done</button>
                </form>
              </li>
            ))}
          </ul>
          <form action={scheduleFollowUpAction} className="inline" style={{ marginTop: 10 }}>
            <input type="hidden" name="customerId" value={customer.id} />
            <input type="hidden" name="orderId" value={o.id} />
            <input type="hidden" name="back" value={back} />
            <label>
              New follow-up
              <input name="reason" required />
            </label>
            <label>
              In days
              <input name="inDays" defaultValue={2} style={{ width: 60 }} />
            </label>
            <label>
              Who
              <select name="owner">
                <option value="sales">Sales</option>
                <option value="coordinator">Coordinator</option>
                <option value="agent">Voice agent</option>
              </select>
            </label>
            <button className="small secondary">Book</button>
          </form>
        </Panel>
        <Panel title="Timeline">
          <form action={noteAction} className="inline" style={{ marginBottom: 10 }}>
            <input type="hidden" name="orderId" value={o.id} />
            <input name="message" placeholder="Add a note for the team" aria-label="Note" required style={{ flex: 1 }} />
            <button className="small secondary">Add note</button>
          </form>
          <ul className="list-plain">
            {d.events.map((e) => (
              <li key={e.id}>
                <span className="small">
                  {e.kind === "change" && <Pill tone="info">Changed</Pill>} {e.message}
                  <div className="muted">{e.by}</div>
                </span>
                <span className="when">{e.createdAt.toISOString().slice(0, 16).replace("T", " ")}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}
