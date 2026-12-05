import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash, fmt, fmtKg } from "@/app/_ui/flash";
import { listFollowUps } from "@/services/follow-ups";
import { stockSummary } from "@/services/lots";
import { listOrders, STATUS_LABELS, type OrderStatus } from "@/services/orders";
import { directorsView } from "@/services/pnl";

export default async function Dashboard({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const [stock, open, due, view] = await Promise.all([
    stockSummary(db),
    listOrders(db, { openOnly: true }),
    listFollowUps(db, { dueBefore: new Date() }),
    can(u.role, "viewDirectors") ? directorsView(db) : Promise.resolve(null),
  ]);
  const kg = stock.reduce((s, r) => s + r.kg, 0);
  const value = stock.reduce((s, r) => s + r.value, 0);
  const pipeline = open.reduce((s, r) => s + r.value, 0);
  return (
    <>
      <h1>Dashboard</h1>
      <Flash sp={sp} />
      <div className="grid">
        <div className="card kpi"><div className="l">Tea in stock</div><div className="v">{fmtKg(kg)} kg</div></div>
        <div className="card kpi"><div className="l">Stock value (FIFO cost)</div><div className="v">${fmt(value, 0)}</div></div>
        <div className="card kpi"><div className="l">Open orders</div><div className="v">{open.length}</div><div className="muted">${fmt(pipeline, 0)}</div></div>
        <div className="card kpi"><div className="l">Follow-ups due</div><div className="v">{due.length}</div><Link href="/follow-ups">Open the queue</Link></div>
      </div>
      {view && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Kenya P&amp;L, {view.kenya.period}</h2>
          {view.flags.slice(0, 3).map((f) => (
            <p key={f.id}><span className={`badge ${f.severity}`}>{f.severity}</span> {f.title}</p>
          ))}
          <Link href="/directors">Full directors&apos; view</Link>
        </div>
      )}
      <h2>Orders by ship date</h2>
      <table>
        <thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Ship by</th><th className="n">Kg</th><th>Latest</th></tr></thead>
        <tbody>
          {open.slice(0, 15).map((r) => (
            <tr key={r.order.id}>
              <td><Link href={`/orders/${r.order.id}`}>{r.order.orderNo}</Link></td>
              <td>{r.customer.name}</td>
              <td>{STATUS_LABELS[r.order.status as OrderStatus]}</td>
              <td>{r.order.shipBy ?? "–"}</td>
              <td className="n">{fmtKg(r.kg)}</td>
              <td className="muted">{r.lastEvent}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>Stock by standard</h2>
      <table>
        <thead><tr><th>Standard</th><th className="n">Lots</th><th className="n">Kg</th><th className="n">Value</th><th>Oldest lot</th></tr></thead>
        <tbody>
          {stock.map((s) => (
            <tr key={s.standardId}><td>{s.code} · {s.name}</td><td className="n">{s.lots}</td><td className="n">{fmtKg(s.kg)}</td><td className="n">{fmt(s.value, 0)}</td><td>{s.oldest ?? "–"}</td></tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
