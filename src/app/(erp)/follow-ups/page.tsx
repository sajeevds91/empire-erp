import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { Flash } from "@/app/_ui/flash";
import { listFollowUps } from "@/services/follow-ups";
import { completeFollowUpAction } from "@/app/actions/erp";

export default async function FollowUpsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  await requireUser();
  const db = await getDb();
  const rows = await listFollowUps(db);
  const recent = (await listFollowUps(db, { openOnly: false })).filter((r) => r.f.status !== "open").slice(-15).reverse();
  const now = new Date();
  return (
    <>
      <h1>Follow-ups</h1>
      <Flash sp={sp} />
      <p className="muted">
        The ERP books these by itself: price a new enquiry (sales, next day), confirm the PI is accepted (voice agent, 3 days), check the shipment
        arrived (voice agent, 7 days after shipping). The voice agent closes its own on each call and books the next one; anything it can&apos;t handle comes back here for sales.
      </p>
      <table>
        <thead><tr><th>Due</th><th>Customer</th><th>Order</th><th>For</th><th>Who</th><th>Close</th></tr></thead>
        <tbody>
          {rows.map(({ f, customer, order }) => (
            <tr key={f.id}>
              <td className={f.dueAt < now ? "worse" : ""}>{f.dueAt.toISOString().slice(0, 10)}</td>
              <td>{customer.name}<div className="muted">{customer.phone}</div></td>
              <td>{order ? <Link href={`/orders/${order.id}`}>{order.orderNo}</Link> : "–"}</td>
              <td>{f.reason}</td>
              <td><span className="badge">{f.owner}</span></td>
              <td>
                <form action={completeFollowUpAction} className="inline">
                  <input type="hidden" name="id" value={f.id} />
                  <input name="outcome" placeholder="What happened" required />
                  <input name="nextInDays" placeholder="Again in days" size={8} />
                  <button className="secondary">Done</button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>Recently closed</h2>
      <table><tbody>{recent.map(({ f, customer }) => <tr key={f.id}><td>{f.doneAt?.toISOString().slice(0, 10)}</td><td>{customer.name}</td><td>{f.reason}</td><td>{f.outcome}</td><td className="muted">{f.doneBy}</td></tr>)}</tbody></table>
    </>
  );
}
