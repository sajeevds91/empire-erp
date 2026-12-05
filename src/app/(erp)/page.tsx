import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash, fmt, fmtKg } from "@/app/_ui/flash";
import { Bars } from "@/app/_ui/charts";
import { listFollowUps } from "@/services/follow-ups";
import { stockSummary } from "@/services/lots";
import { listOrders, ORDER_FLOW, STATUS_LABELS, type OrderStatus } from "@/services/orders";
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
      <div className="grid two">
        <div className="card">
          <h2>Tea in stock by standard</h2>
          <Bars unit=" kg" rows={stock.filter((s) => s.kg > 0).sort((a, b) => b.kg - a.kg).map((s) => ({ label: s.code, value: s.kg, sub: `${s.lots} ${s.lots === 1 ? "lot" : "lots"}` }))} empty="No tea in stock yet. Import an auction report under Stock." />
        </div>
        <div className="card">
          <h2>Open orders by stage</h2>
          <Bars rows={ORDER_FLOW.slice(0, 7).map((st) => ({ label: STATUS_LABELS[st], value: open.filter((r) => r.order.status === st).length }))} empty="No open orders." />
        </div>
      </div>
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
