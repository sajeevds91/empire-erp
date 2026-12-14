import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customers, followUps, leads, orderLines, orders } from "@/db/schema";
import { followUpDue, nextExpectedOrder, type NextOrder } from "@/domain/sales-cadence";

/*
 * A salesperson's own book: the customers they look after, when each last
 * ordered and is likely to order again, when to call them, and the leads
 * waiting on them.
 */

export interface BookUser {
  id: number;
  name: string;
  email: string;
  role: string;
}

export interface BookCustomer {
  customer: typeof customers.$inferSelect;
  lastOrder: { id: number; orderNo: string; on: string; kg: number; status: string } | null;
  openOrders: number;
  next: NextOrder | null;
  openFollowUp: { id: number; on: string; reason: string } | null;
  followUpOn: string | null;
  followUpDue: boolean;
}

export interface BookLead {
  lead: typeof leads.$inferSelect;
  due: boolean;
}

const CLOSED = ["shipped", "closed", "cancelled"];

/**
 * A lead is mine when its owner names me: my name, my email, or my role
 * (leads keyed before people had accounts carry a role, such as "Sales").
 */
export function leadIsMine(owner: string | null, u: Pick<BookUser, "name" | "email" | "role">) {
  const o = owner?.trim().toLowerCase();
  if (!o) return false;
  return [u.name, u.email, u.role].some((x) => x.trim().toLowerCase() === o);
}

export async function myBook(db: Db, u: BookUser, today: string) {
  const mine = await db.select().from(customers).where(eq(customers.ownerId, u.id)).orderBy(asc(customers.name));
  const ids = mine.map((c) => c.id);
  const [orderRows, fus] = ids.length
    ? await Promise.all([
        db
          .select({
            id: orders.id,
            orderNo: orders.orderNo,
            customerId: orders.customerId,
            status: orders.status,
            createdAt: orders.createdAt,
          })
          .from(orders)
          .where(and(inArray(orders.customerId, ids), notInArray(orders.status, ["cancelled"])))
          .orderBy(desc(orders.createdAt)),
        db
          .select()
          .from(followUps)
          .where(and(inArray(followUps.customerId, ids), eq(followUps.status, "open")))
          .orderBy(asc(followUps.dueAt)),
      ])
    : [[], []];

  const orderIds = orderRows.map((o) => o.id);
  const kgRows = orderIds.length
    ? await db
        .select({ orderId: orderLines.orderId, kg: sql<number>`sum(${orderLines.kg})::float` })
        .from(orderLines)
        .where(inArray(orderLines.orderId, orderIds))
        .groupBy(orderLines.orderId)
    : [];
  const kgOf = new Map(kgRows.map((r) => [r.orderId, r.kg]));

  const rows: BookCustomer[] = mine.map((c) => {
    const all = orderRows.filter((o) => o.customerId === c.id).map((o) => ({ ...o, kg: kgOf.get(o.id) ?? 0, on: o.createdAt.toISOString().slice(0, 10) }));
    // An enquiry may never become an order, so the forecast runs from real orders only.
    const os = all.filter((o) => o.status !== "enquiry");
    const last = os.find((o) => o.kg > 0) ?? os[0];
    const next = nextExpectedOrder({ orders: os, monthlyUseKg: c.monthlyUseKg });
    const fu = fus.find((f) => f.customerId === c.id);
    const openFollowUp = fu ? { id: fu.id, on: fu.dueAt.toISOString().slice(0, 10), reason: fu.reason } : null;
    const followUpOn = followUpDue({ nextExpectedOn: next?.on ?? null, openFollowUpOn: openFollowUp?.on ?? null });
    return {
      customer: c,
      lastOrder: last ? { id: last.id, orderNo: last.orderNo, on: last.on, kg: last.kg, status: last.status } : null,
      openOrders: all.filter((o) => !CLOSED.includes(o.status)).length,
      next,
      openFollowUp,
      followUpOn,
      followUpDue: !!followUpOn && followUpOn <= today,
    };
  });
  rows.sort((a, b) => (a.followUpOn ?? "9999").localeCompare(b.followUpOn ?? "9999") || a.customer.name.localeCompare(b.customer.name));

  const open = await db
    .select()
    .from(leads)
    .where(notInArray(leads.stage, ["won", "lost"]))
    .orderBy(asc(leads.nextOn), asc(leads.company));
  const myLeads: BookLead[] = open
    .filter((l) => leadIsMine(l.owner, u))
    .sort((a, b) => (a.nextOn ?? "9999").localeCompare(b.nextOn ?? "9999"))
    .map((l) => ({ lead: l, due: !!l.nextOn && l.nextOn <= today }));

  return { customers: rows, leads: myLeads };
}
