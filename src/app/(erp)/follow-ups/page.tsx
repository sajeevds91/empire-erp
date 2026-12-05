import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { Flash } from "@/app/_ui/flash";
import { PageHead, Pill, shortDate, Table } from "@/app/_ui/ui";
import { listFollowUps } from "@/services/follow-ups";
import { completeFollowUpAction } from "@/app/actions/erp";

export const metadata = { title: "Follow-ups" };

const OWNER_LABEL: Record<string, string> = { sales: "Sales", coordinator: "Coordinator", agent: "Voice agent" };

export default async function FollowUpsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  await requireUser();
  const db = await getDb();
  const rows = await listFollowUps(db);
  const recent = (await listFollowUps(db, { openOnly: false })).filter((r) => r.f.status !== "open").slice(-15).reverse();
  const now = new Date();
  return (
    <>
      <PageHead
        title="Follow-ups"
        lede="The ERP books these itself: price a new enquiry the next day, confirm the PI is accepted after three days, and check the shipment arrived a week after sailing. The voice agent closes its own; anything it can't handle comes back here for sales."
      />
      <Flash sp={sp} />
      <Table>
        <thead>
          <tr>
            <th>Due</th>
            <th>Customer</th>
            <th>Order</th>
            <th>For</th>
            <th>Who</th>
            <th>Close it</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ f, customer, order }) => (
            <tr key={f.id}>
              <td className={`nowrap ${f.dueAt < now ? "bad" : ""}`}>{shortDate(f.dueAt.toISOString().slice(0, 10))}</td>
              <td>
                {customer.name}
                <div className="small muted">{customer.phone}</div>
              </td>
              <td className="nowrap">{order ? <Link href={`/orders/${order.id}`}>{order.orderNo}</Link> : "–"}</td>
              <td>{f.reason}</td>
              <td>
                <Pill tone={f.owner === "agent" ? "info" : ""}>{OWNER_LABEL[f.owner] ?? f.owner}</Pill>
              </td>
              <td>
                <form action={completeFollowUpAction} className="inline">
                  <input type="hidden" name="id" value={f.id} />
                  <input name="outcome" placeholder="What happened" aria-label="What happened" required />
                  <input name="nextInDays" placeholder="Again in days" aria-label="Again in days" style={{ width: 110 }} />
                  <button className="small secondary">Done</button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <h2>Recently closed</h2>
      <Table>
        <thead>
          <tr>
            <th>Closed</th>
            <th>Customer</th>
            <th>For</th>
            <th>Outcome</th>
            <th>By</th>
          </tr>
        </thead>
        <tbody>
          {recent.map(({ f, customer }) => (
            <tr key={f.id}>
              <td className="nowrap">{f.doneAt ? shortDate(f.doneAt.toISOString().slice(0, 10)) : "–"}</td>
              <td>{customer.name}</td>
              <td>{f.reason}</td>
              <td>{f.outcome}</td>
              <td className="small muted">{f.doneBy}</td>
            </tr>
          ))}
        </tbody>
      </Table>
    </>
  );
}
