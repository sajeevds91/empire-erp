import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { kg, money, num, ORDER_TONE, PageHead, Panel, Pill, SHIPMENT_TONE, shortDate, Steps, usd } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { EXPORT_DOCS } from "@/domain/finance";
import { STATUS_LABELS, type OrderStatus } from "@/services/orders";
import { listSuppliers } from "@/services/procurement";
import { loadingBlockers } from "@/services/quality";
import { getShipment, ordersReadyToShip, SHIPMENT_FLOW, SHIPMENT_LABELS } from "@/services/shipping";
import { recordDocAction, shipmentOrderAction, shipmentStatusAction, updateShipmentAction } from "@/app/actions/v2";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return { title: `Shipment ${(await params).id}` };
}

export default async function ShipmentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const u = await requireUser();
  const db = await getDb();
  const d = await getShipment(db, Number(id));
  if (!d) notFound();
  const s = d.shipment;
  const edit = can(u.role, "editShipping");
  const open = !["shipped", "arrived"].includes(s.status);
  const [ready, forwarders] = await Promise.all([open ? ordersReadyToShip(db) : Promise.resolve([]), listSuppliers(db, "forwarder")]);
  const qcBlockers = open ? await loadingBlockers(db, s.id) : [];
  const notPacked = d.orders.filter((o) => o.order.status !== "packed");
  const canShip = ["booked", "loaded"].includes(s.status) && d.missing.length === 0 && d.orders.length > 0 && notPacked.length === 0 && qcBlockers.length === 0;
  const next = { planned: "booked", booked: "loaded", shipped: "arrived" }[s.status] as "booked" | "loaded" | "arrived" | undefined;
  const liable = d.orders.flatMap((o) => o.lines).filter((l) => !l.exempt);
  return (
    <>
      <PageHead
        title={`Shipment ${s.shipmentNo}`}
        lede={`${s.containerSize} ft container to ${s.destination ?? "a destination not set yet"}${d.forwarder ? `, through ${d.forwarder.name}` : ""}`}
        actions={<Pill tone={SHIPMENT_TONE[s.status]}>{SHIPMENT_LABELS[s.status]}</Pill>}
      />
      <Flash sp={sp} />
      <Steps steps={SHIPMENT_FLOW.map((k) => ({ key: k, label: SHIPMENT_LABELS[k] }))} current={s.status} />
      <div className="split">
        <div>
          <Panel title="Orders in the container" flush>
            <div className="table-wrap" style={{ margin: 0, border: 0 }}>
              <table>
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Customer</th>
                    <th>Lines</th>
                    <th className="n">Kg</th>
                    <th className="n">Value</th>
                    <th className="n">TBK levy</th>
                    <th>Stage</th>
                    {edit && open && <th></th>}
                  </tr>
                </thead>
                <tbody>
                  {d.orders.map((o) => (
                    <tr key={o.order.id}>
                      <td className="nowrap">
                        <Link href={`/orders/${o.order.id}`}>{o.order.orderNo}</Link>
                      </td>
                      <td>{o.customer.name}</td>
                      <td className="small">
                        {o.lines.map((l) => (
                          <div key={l.line.id}>
                            {num(l.line.units)} x {l.pack.code} {l.blend.code}
                            {l.exempt && <span className="muted"> (exempt, packs of {l.pack.netKg} kg)</span>}
                          </div>
                        ))}
                      </td>
                      <td className="n">{num(o.kg)}</td>
                      <td className="n">{money(o.value, o.order.currency)}</td>
                      <td className="n">{usd(o.lines.reduce((t, l) => t + l.levy, 0), 2)}</td>
                      <td>
                        <Pill tone={ORDER_TONE[o.order.status]}>{STATUS_LABELS[o.order.status as OrderStatus]}</Pill>
                      </td>
                      {edit && open && (
                        <td>
                          <form action={shipmentOrderAction}>
                            <input type="hidden" name="id" value={s.id} />
                            <input type="hidden" name="orderId" value={o.order.id} />
                            <input type="hidden" name="step" value="remove" />
                            <button className="small secondary">Take off</button>
                          </form>
                        </td>
                      )}
                    </tr>
                  ))}
                  {d.orders.length > 0 && (
                    <tr className="total">
                      <td colSpan={3}>Container total</td>
                      <td className="n">{num(d.kg)}</td>
                      <td className="n">{usd(d.value)}</td>
                      <td className="n">{usd(d.levy, 2)}</td>
                      <td colSpan={edit && open ? 2 : 1}></td>
                    </tr>
                  )}
                  {d.orders.length === 0 && (
                    <tr>
                      <td colSpan={8} className="muted">
                        No orders yet. Add an order whose stock is allocated.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {edit && open && ready.length > 0 && (
              <form action={shipmentOrderAction} className="inline" style={{ padding: "14px 20px", borderTop: "1px solid var(--rule)" }}>
                <input type="hidden" name="id" value={s.id} />
                <label>
                  Add an order
                  <select name="orderId">
                    {ready.map((r) => (
                      <option key={r.order.id} value={r.order.id}>
                        {r.order.orderNo}, {r.customer.name}, {STATUS_LABELS[r.order.status as OrderStatus]}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="secondary">Add to container</button>
              </form>
            )}
          </Panel>
          <p className="hint">
            TBK levy is {liable.length ? "0.8% of the auction value of the tea allocated to bulk lines" : "not due on this container"}; tea bag packs of 10 kg or less are exempt.
          </p>

          <h2>Export documents</h2>
          <div className="docs">
            {EXPORT_DOCS.map((doc) => {
              const rec = s.docs?.[doc.code];
              return (
                <div key={doc.code} className={`doc ${rec ? "done" : "missing"}`}>
                  <span className="tick" aria-hidden="true">{rec ? "✓" : "!"}</span>
                  <div>
                    <b>{doc.name}</b>
                    <div className="small muted">{rec ? `${rec.ref}, recorded ${shortDate(rec.on)} by ${rec.by}` : "Not recorded yet"}</div>
                  </div>
                  {edit && !rec && open && (
                    <form action={recordDocAction} className="inline">
                      <input type="hidden" name="id" value={s.id} />
                      <input type="hidden" name="code" value={doc.code} />
                      <input name="ref" placeholder="Document number" aria-label={`${doc.name} number`} required style={{ width: 170 }} />
                      <button className="small">Record</button>
                    </form>
                  )}
                </div>
              );
            })}
          </div>

          {d.invoices.length > 0 && (
            <>
              <h2>Invoices raised</h2>
              <ul className="list-plain">
                {d.invoices.map((i) => (
                  <li key={i.id}>
                    <b>{i.invoiceNo}</b>
                    <span>{money(i.amount, i.currency)}</span>
                    <Pill tone={i.status === "paid" ? "good" : i.dueOn < todayIso() ? "bad" : "info"}>{i.status === "paid" ? "Paid" : i.dueOn < todayIso() ? "Overdue" : "Open"}</Pill>
                    <span className="when">Due {shortDate(i.dueOn)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        <div>
          {edit && (
            <Panel title="Move it on">
              {s.status === "loaded" || s.status === "booked" ? (
                <form action={shipmentStatusAction} className="stack">
                  <input type="hidden" name="id" value={s.id} />
                  <input type="hidden" name="next" value="shipped" />
                  {!canShip && (
                    <ul className="small" style={{ margin: 0, paddingLeft: 18, color: "var(--warn)" }}>
                      {d.missing.length > 0 && <li>{d.missing.length} export document{d.missing.length > 1 ? "s" : ""} still to record</li>}
                      {notPacked.length > 0 && <li>Not packed yet: {notPacked.map((o) => o.order.orderNo).join(", ")}</li>}
                      {d.orders.length === 0 && <li>No orders in the container</li>}
                      {qcBlockers.map((b) => (
                        <li key={b}>{b}</li>
                      ))}
                    </ul>
                  )}
                  <button disabled={!canShip}>Mark shipped and raise invoices</button>
                </form>
              ) : null}
              {next === "loaded" && qcBlockers.length > 0 && (
                <div className="small" style={{ marginTop: 12, color: "var(--warn)" }}>
                  <p style={{ margin: 0 }}>
                    Not cleared to load yet. <Link href="/quality">Record the pre-shipment checks</Link>.
                  </p>
                  <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                    {qcBlockers.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                </div>
              )}
              {next && (
                <form action={shipmentStatusAction} style={{ marginTop: 12 }}>
                  <input type="hidden" name="id" value={s.id} />
                  <input type="hidden" name="next" value={next} />
                  <button className={s.status === "booked" ? "secondary" : ""} disabled={next === "loaded" && qcBlockers.length > 0}>Mark {SHIPMENT_LABELS[next].toLowerCase()}</button>
                </form>
              )}
              {s.status === "arrived" && <p className="muted">Arrived. Nothing left to do here.</p>}
            </Panel>
          )}
          <Panel title="Details">
            {edit && open ? (
              <form action={updateShipmentAction} className="stack">
                <input type="hidden" name="id" value={s.id} />
                <label>
                  Container number
                  <input name="containerNo" defaultValue={s.containerNo ?? ""} placeholder="MSKU 123456-7" />
                </label>
                <label>
                  Forwarder
                  <select name="forwarderId" defaultValue={s.forwarderId ?? ""}>
                    <option value="">None</option>
                    {forwarders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Vessel
                  <input name="vessel" defaultValue={s.vessel ?? ""} />
                </label>
                <label>
                  Bill of lading
                  <input name="blNo" defaultValue={s.blNo ?? ""} />
                </label>
                <label>
                  Destination
                  <input name="destination" defaultValue={s.destination ?? ""} />
                </label>
                <div className="row">
                  <label style={{ flex: 1 }}>
                    Cut-off
                    <input type="date" name="cutoffOn" defaultValue={s.cutoffOn ?? ""} />
                  </label>
                  <label style={{ flex: 1 }}>
                    ETD
                    <input type="date" name="etd" defaultValue={s.etd ?? ""} />
                  </label>
                  <label style={{ flex: 1 }}>
                    ETA
                    <input type="date" name="eta" defaultValue={s.eta ?? ""} />
                  </label>
                </div>
                <button className="secondary">Save details</button>
              </form>
            ) : (
              <dl className="pairs">
                <dt>Container</dt>
                <dd>{s.containerNo ?? "–"}</dd>
                <dt>Vessel</dt>
                <dd>{s.vessel ?? "–"}</dd>
                <dt>Bill of lading</dt>
                <dd>{s.blNo ?? "–"}</dd>
                <dt>Cut-off</dt>
                <dd>{shortDate(s.cutoffOn)}</dd>
                <dt>Sailed</dt>
                <dd>{shortDate(s.shippedOn ?? s.etd)}</dd>
                <dt>ETA</dt>
                <dd>{shortDate(s.eta)}</dd>
                <dt>Weight</dt>
                <dd>{kg(d.kg)}</dd>
              </dl>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
