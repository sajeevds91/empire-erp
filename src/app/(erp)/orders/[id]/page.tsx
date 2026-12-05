import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { blends as blendsT, packSizes } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash, fmt, fmtKg } from "@/app/_ui/flash";
import { listFollowUps } from "@/services/follow-ups";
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
  statusAction,
} from "@/app/actions/erp";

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
  const editableLines = ["enquiry", "confirmed"].includes(status) && can(u.role, "editOrders");
  const check = editableLines && d.lines.length ? await piCheck(db, o.id) : null;
  const approved = editableLines ? await db.select().from(blendsT).where(eq(blendsT.status, "approved")) : [];
  const packs = editableLines ? await db.select().from(packSizes).where(eq(packSizes.active, true)) : [];
  const fus = await listFollowUps(db, { customerId: customer.id });
  const orderFus = fus.filter((f) => f.f.orderId === o.id);
  const showCost = can(u.role, "issuePi") || u.role === "director";
  const back = `/orders/${o.id}`;
  return (
    <>
      <h1>{o.orderNo} · {customer.name} <span className="badge">{STATUS_LABELS[status]}</span></h1>
      <Flash sp={sp} />
      <p className="muted">
        {o.incoterm} {o.destination} · ship by {o.shipBy ?? "–"} · coordinator {o.coordinator ?? "–"} · {o.currency} ·{" "}
        {o.source === "agent" ? "taken by the voice agent" : "entered in the ERP"}
        {customer.creditHold && <span className="badge bad"> customer on credit hold</span>}
      </p>

      {o.requestedItems && o.requestedItems.length > 0 && (
        <div className="card">
          <strong>What the customer asked for</strong>
          <ul>{o.requestedItems.map((r, i) => <li key={i}>{r.units ? `${r.units} x ${r.packCode ?? "pack"}` : `${r.kg} kg`} of {r.blendCode}{r.targetPricePerKg ? ` at ${r.targetPricePerKg}/kg` : ""}{r.note ? `, ${r.note}` : ""}</li>)}</ul>
          <span className="muted">Price each item into an order line below.</span>
        </div>
      )}

      <h2>Lines</h2>
      <table>
        <thead><tr><th>Blend</th><th>Pack</th><th className="n">Units</th><th className="n">Kg</th><th className="n">Price/kg</th><th className="n">Value</th>{showCost && <><th className="n">Cost/kg</th><th className="n">Margin</th></>}<th></th></tr></thead>
        <tbody>
          {d.lines.map(({ line, blend, pack }) => {
            const c = (check?.lines.find((x) => x.lineId === line.id) ?? line.costing) as { totalCostPerKg?: number; marginPct?: number; meetsMinimum?: boolean; minimumPricePerKg?: number } | null;
            return (
              <tr key={line.id}>
                <td>{blend.code}</td><td>{pack.code}</td><td className="n">{line.units}</td><td className="n">{fmtKg(line.kg)}</td>
                <td className="n">{fmt(line.pricePerKg, 3)}</td><td className="n">{fmt(line.kg * line.pricePerKg, 0)}</td>
                {showCost && (
                  <>
                    <td className="n">{fmt(c?.totalCostPerKg, 3)}</td>
                    <td className={`n ${c && !c.meetsMinimum ? "worse" : ""}`}>{fmt(c?.marginPct)}%{c && !c.meetsMinimum && <div className="muted">min price {fmt(c.minimumPricePerKg, 3)}</div>}</td>
                  </>
                )}
                <td>
                  {editableLines && (
                    <form action={removeLineAction}><input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="lineId" value={line.id} /><button className="secondary">Remove</button></form>
                  )}
                </td>
              </tr>
            );
          })}
          <tr><td colSpan={3}><strong>Total</strong></td><td className="n"><strong>{fmtKg(d.totalKg)}</strong></td><td></td><td className="n"><strong>{fmt(d.totalValue, 0)}</strong></td></tr>
        </tbody>
      </table>

      {editableLines && (
        <form action={addLineAction} className="inline card" style={{ marginTop: 12 }}>
          <input type="hidden" name="orderId" value={o.id} />
          <label>Blend (approved only)<select name="blendId" required>{approved.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.productType}</option>)}</select></label>
          <label>Pack<select name="packSizeId" required>{packs.map((p) => <option key={p.id} value={p.id}>{p.code} ({p.netKg} kg)</option>)}</select></label>
          <label>Units<input name="units" size={6} /></label>
          <label>or kg<input name="kg" size={8} /></label>
          <label>Price per kg<input name="price" size={7} required /></label>
          <button>Add line</button>
        </form>
      )}

      {check && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Pro forma invoice</h2>
          {check.canIssue ? <p className="msg ok">All rules pass: margins, credit hold, overdue and credit limit.</p> : (
            <div className="msg error"><strong>Blocked:</strong><ul>{check.blockers.map((b) => <li key={b}>{b}</li>)}</ul></div>
          )}
          {can(u.role, "issuePi") && (
            <form action={issuePiAction} className="inline">
              <input type="hidden" name="orderId" value={o.id} />
              {!check.canIssue && can(u.role, "overridePi") && <label>Director override reason<input name="overrideReason" size={50} required minLength={10} /></label>}
              {(check.canIssue || can(u.role, "overridePi")) && <button>{check.canIssue ? "Issue PI" : "Override and issue PI"}</button>}
            </form>
          )}
        </div>
      )}

      {d.pis.length > 0 && (
        <p>PIs: {d.pis.map((p) => <Link key={p.id} href={`/orders/${o.id}/pi/${p.id}`} style={{ marginRight: 10 }}>{p.piNo}{p.overrideReason ? " (override)" : ""}</Link>)}</p>
      )}

      <h2>Stock</h2>
      {d.allocations.length === 0 ? <p className="muted">No stock allocated yet.</p> : (
        <table>
          <thead><tr><th>Lot</th><th>Sale date</th><th className="n">Kg</th><th className="n">Cost/kg</th></tr></thead>
          <tbody>{d.allocations.map(({ a, lot }) => <tr key={a.id}><td>{lot.broker} {lot.brokerLot} · {lot.garden} {lot.grade}</td><td>{lot.saleDate}</td><td className="n">{fmtKg(a.kg)}</td><td className="n">{fmt(a.costPerKg, 3)}</td></tr>)}</tbody>
        </table>
      )}
      <div className="inline" style={{ display: "flex", gap: 8, marginTop: 8 }}>
        {status === "pi_issued" && can(u.role, "allocateStock") && <form action={allocateAction}><input type="hidden" name="orderId" value={o.id} /><button>Allocate stock (FIFO)</button></form>}
        {status === "allocated" && can(u.role, "allocateStock") && <form action={releaseAction}><input type="hidden" name="orderId" value={o.id} /><button className="secondary">Release stock</button></form>}
        {can(u.role, "editOrders") && allowedNext(status).map((n) => (
          <form action={statusAction} key={n}><input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="status" value={n} /><button className={n === "cancelled" ? "danger" : "secondary"}>{n === "cancelled" ? "Cancel order" : `Mark ${STATUS_LABELS[n].toLowerCase()}`}</button></form>
        ))}
      </div>

      <h2>Follow-ups</h2>
      <table>
        <tbody>
          {orderFus.map(({ f }) => (
            <tr key={f.id}>
              <td>{f.dueAt.toISOString().slice(0, 10)}</td><td>{f.reason}</td><td><span className="badge">{f.owner}</span></td>
              <td>
                <form action={completeFollowUpAction} className="inline">
                  <input type="hidden" name="id" value={f.id} /><input type="hidden" name="back" value={back} />
                  <input name="outcome" placeholder="What happened" required />
                  <input name="nextInDays" placeholder="Again in days" size={8} />
                  <button className="secondary">Done</button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form action={scheduleFollowUpAction} className="inline" style={{ marginTop: 8 }}>
        <input type="hidden" name="customerId" value={customer.id} /><input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="back" value={back} />
        <label>New follow-up<input name="reason" required size={36} /></label>
        <label>In days<input name="inDays" defaultValue={2} size={4} /></label>
        <label>Who<select name="owner"><option value="sales">Sales</option><option value="coordinator">Coordinator</option><option value="agent">Voice agent</option></select></label>
        <button className="secondary">Book</button>
      </form>

      <h2>Timeline</h2>
      <form action={noteAction} className="inline" style={{ marginBottom: 8 }}>
        <input type="hidden" name="orderId" value={o.id} />
        <input name="message" placeholder="Add a note for the team" size={60} required />
        <button className="secondary">Add note</button>
      </form>
      <table><tbody>{d.events.map((e) => <tr key={e.id}><td className="muted">{e.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td><td>{e.message}</td><td className="muted">{e.by}</td></tr>)}</tbody></table>
    </>
  );
}
