import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { Empty, kg, num, ORDER_TONE, PageHead, Panel, Pill, shortDate, Stat, Table } from "@/app/_ui/ui";
import { addDays, todayIso } from "@/domain/dates";
import { FOLLOW_UP_LEAD_DAYS } from "@/domain/sales-cadence";
import { LEAD_STAGES, type LeadStage } from "@/services/leads";
import { STATUS_LABELS, type OrderStatus } from "@/services/orders";
import { myBook, type BookCustomer } from "@/services/sales-book";

export const metadata = { title: "My customers" };

function nextBasis(c: BookCustomer) {
  if (!c.next) return c.lastOrder ? "Add their monthly use to forecast" : "Forecast starts with their first order";
  return c.next.basis === "use"
    ? `${kg(c.lastOrder?.kg)} lasts about ${num(c.next.coverDays)} days at ${kg(c.customer.monthlyUseKg)} a month`
    : `Their orders come about every ${num(c.next.coverDays)} days`;
}

/** A salesperson's own book: who to call, when each customer should order again, and the leads to chase. */
export default async function MyCustomersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const me = await requireUser();
  const db = await getDb();
  const today = todayIso();
  const team = await db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role })
    .from(users)
    .where(and(eq(users.role, "sales"), eq(users.active, true)))
    .orderBy(asc(users.name));
  const picked = sp.owner ? team.find((t) => String(t.id) === sp.owner) : undefined;
  const who = picked ?? { id: me.id, name: me.name, email: me.email, role: me.role };
  const mine = who.id === me.id;
  const book = await myBook(db, who, today);
  const due = book.customers.filter((c) => c.followUpDue).length;
  const soon = book.customers.filter((c) => c.next && c.next.on <= addDays(today, 30)).length;
  const leadsDue = book.leads.filter((l) => l.due).length;

  return (
    <>
      <PageHead
        title={mine ? "My customers" : `${who.name}'s customers`}
        lede={`Each customer's next order is forecast from their last order and how much tea they use a month. Call them ${FOLLOW_UP_LEAD_DAYS} days before, or sooner if a follow-up is booked.`}
        actions={
          team.length > 0 && (
            <form className="inline" method="get">
              <label>
                Salesperson
                <select name="owner" defaultValue={picked ? String(picked.id) : ""}>
                  <option value="">{team.some((t) => t.id === me.id) ? "Me" : `Me (${me.name})`}</option>
                  {team
                    .filter((t) => t.id !== me.id)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
              </label>
              <button className="secondary small">Show</button>
            </form>
          )
        }
      />
      <div className="stats book-stats">
        <Stat label="Customers" value={num(book.customers.length)} sub={mine ? "Looked after by you" : `Looked after by ${who.name}`} />
        <Stat label="Calls due" value={num(due)} sub={due ? "Today or overdue" : "Nothing due today"} tone={due ? "bad" : undefined} />
        <Stat label="Expected to order" value={num(soon)} sub="Overdue or in the next 30 days" />
        <Stat label="Leads to chase" value={num(leadsDue)} sub={`${num(book.leads.length)} open`} tone={leadsDue ? "warn" : undefined} />
      </div>

      <Panel title="Customers to call" sub="Soonest follow-up first">
        {book.customers.length ? (
          <div className="stack-table">
          <Table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Last order</th>
                <th>Next order expected</th>
                <th>Follow up</th>
              </tr>
            </thead>
            <tbody>
              {book.customers.map((c) => (
                <tr key={c.customer.id}>
                  <td>
                    <Link href={`/customers/${c.customer.id}`}>
                      <b>{c.customer.name}</b>
                    </Link>
                    <div className="small muted">
                      {c.customer.country ?? "–"}
                      {c.openOrders ? `, ${c.openOrders} open ${c.openOrders === 1 ? "order" : "orders"}` : ""}
                    </div>
                  </td>
                  <td data-label="Last order">
                    {c.lastOrder ? (
                      <>
                        <Link href={`/orders/${c.lastOrder.id}`}>{c.lastOrder.orderNo}</Link>{" "}
                        <Pill tone={ORDER_TONE[c.lastOrder.status] ?? ""}>{STATUS_LABELS[c.lastOrder.status as OrderStatus] ?? c.lastOrder.status}</Pill>
                        <div className="small muted">
                          {shortDate(c.lastOrder.on, true)}, {kg(c.lastOrder.kg)}
                        </div>
                      </>
                    ) : (
                      <span className="muted">No orders yet</span>
                    )}
                  </td>
                  <td data-label="Next order expected">
                    {c.next ? <b>{shortDate(c.next.on, true)}</b> : <span className="muted">–</span>}
                    <div className="small muted">{nextBasis(c)}</div>
                  </td>
                  <td data-label="Follow up">
                    {c.followUpOn ? (
                      <>
                        <b>{shortDate(c.followUpOn, true)}</b> {c.followUpDue && <Pill tone="bad">{c.followUpOn < today ? "Overdue" : "Today"}</Pill>}
                        <div className="small muted">
                          {c.openFollowUp && c.openFollowUp.on === c.followUpOn ? c.openFollowUp.reason : "Ahead of their next order"}
                        </div>
                      </>
                    ) : (
                      <span className="muted">Nothing booked</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          </div>
        ) : (
          <Empty>{mine ? "No customers are assigned to you yet. A director can assign them on each customer's page." : `${who.name} has no customers assigned.`}</Empty>
        )}
      </Panel>

      <Panel title="Leads to follow up" sub="Open leads, soonest next step first" more={{ href: "/leads", label: "All leads" }}>
        {book.leads.length ? (
          <div className="stack-table">
          <Table>
            <thead>
              <tr>
                <th>Lead</th>
                <th>Stage</th>
                <th>Next step</th>
                <th className="num">Tea a month</th>
              </tr>
            </thead>
            <tbody>
              {book.leads.map(({ lead: l, due: d }) => (
                <tr key={l.id}>
                  <td>
                    <b>{l.company}</b>
                    <div className="small muted">
                      {[l.contact, l.country].filter(Boolean).join(", ") || "–"}
                    </div>
                  </td>
                  <td>
                    <Pill>{LEAD_STAGES[l.stage as LeadStage] ?? l.stage}</Pill>
                  </td>
                  <td data-label="Next step">
                    {l.nextStep ?? <span className="muted">No next step</span>}
                    <div className="small muted">
                      {l.nextOn ? shortDate(l.nextOn, true) : "No date"} {d && <Pill tone="bad">{l.nextOn! < today ? "Overdue" : "Today"}</Pill>}
                    </div>
                  </td>
                  <td className="num" data-label="Tea a month">{kg(l.estKgMonth)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          </div>
        ) : (
          <Empty>No open leads with your name on them.</Empty>
        )}
      </Panel>
    </>
  );
}
