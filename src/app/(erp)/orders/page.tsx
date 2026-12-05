import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash, fmt, fmtKg } from "@/app/_ui/flash";
import { listCustomers } from "@/services/customers";
import { listOrders, ORDER_FLOW, STATUS_LABELS, type OrderStatus } from "@/services/orders";
import { newOrderAction } from "@/app/actions/erp";

/** The coordinator tracker: every open order by stage, ship date first. */
export default async function OrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const [rows, customers] = await Promise.all([listOrders(db, { openOnly: sp.all !== "1" }), listCustomers(db)]);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <>
      <h1>Order tracker</h1>
      <Flash sp={sp} />
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(120px,1fr))" }}>
        {ORDER_FLOW.slice(0, 7).map((s) => (
          <div className="card kpi" key={s}><div className="l">{STATUS_LABELS[s]}</div><div className="v">{rows.filter((r) => r.order.status === s).length}</div></div>
        ))}
      </div>
      <p><Link href={sp.all === "1" ? "/orders" : "/orders?all=1"}>{sp.all === "1" ? "Open orders only" : "Show closed and cancelled too"}</Link></p>
      <table>
        <thead><tr><th>Order</th><th>Customer</th><th>Source</th><th>Status</th><th>Ship by</th><th className="n">Kg</th><th className="n">Value</th><th>Coordinator</th><th>Latest</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const late = r.order.shipBy && r.order.shipBy < today && !["shipped", "closed", "cancelled"].includes(r.order.status);
            return (
              <tr key={r.order.id}>
                <td><Link href={`/orders/${r.order.id}`}>{r.order.orderNo}</Link></td>
                <td>{r.customer.name}</td>
                <td>{r.order.source === "agent" ? <span className="badge">voice agent</span> : "ERP"}</td>
                <td>{STATUS_LABELS[r.order.status as OrderStatus]}</td>
                <td className={late ? "worse" : ""}>{r.order.shipBy ?? "–"}{late ? " late" : ""}</td>
                <td className="n">{fmtKg(r.kg)}</td><td className="n">{fmt(r.value, 0)}</td>
                <td>{r.order.coordinator}</td><td className="muted">{r.lastEvent}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {can(u.role, "editOrders") && (
        <>
          <h2>New order</h2>
          <form action={newOrderAction} className="inline card">
            <label>Customer<select name="customerId" required>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.creditHold ? " (credit hold)" : ""}</option>)}</select></label>
            <label>Terms<select name="incoterm" defaultValue="FOB"><option>EXW</option><option>FOB</option><option>CFR</option><option>CIF</option></select></label>
            <label>Destination<input name="destination" /></label>
            <label>Ship by<input type="date" name="shipBy" /></label>
            <label>Coordinator<input name="coordinator" defaultValue={u.name} /></label>
            <button>Create</button>
          </form>
        </>
      )}
    </>
  );
}
