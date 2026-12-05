import { and, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customers, followUps, orderAllocations, orderLines, orders, proformaInvoices, shopOrders, users } from "@/db/schema";
import { orderBottlenecks, type Bottleneck, type OrderFacts } from "@/domain/bottlenecks";
import { addDays, daysBetween } from "@/domain/dates";
import { round2 } from "@/domain/money";
import { getSetting } from "./settings";

/*
 * Order control for the sales team: per-salesperson month on month, what is
 * pending or due, what nobody has touched, and what is holding each order up.
 */

export interface OrderRef {
  id: number;
  orderNo: string;
  customer: string;
  status: string;
  requiredDelivery: string | null;
  shipBy: string | null;
  kg: number;
  value: number;
  idleDays: number;
}

export interface MonthTotals {
  kg: number;
  value: number;
  orders: number;
}

export interface SalesRow {
  owner: { id: number; name: string } | null;
  thisMonth: MonthTotals;
  lastMonth: MonthTotals;
  pending: number;
  confirmed: OrderRef[];
  dueThisWeek: OrderRef[];
  unattended: OrderRef[];
  bottlenecks: { order: OrderRef; items: Bottleneck[] }[];
}

const OPEN = ["enquiry", "confirmed", "pi_issued", "allocated", "in_production", "packed"];
const COMMITTED = ["confirmed", "pi_issued", "allocated", "in_production", "packed"];

export interface OrderControl {
  ref: OrderRef;
  ownerId: number | null;
  createdOn: string;
  facts: OrderFacts;
  bottlenecks: Bottleneck[];
}

/** Every order with its facts and bottlenecks worked out. */
export async function orderControl(db: Db, today: string, orderIds?: number[]): Promise<OrderControl[]> {
  const { unattendedDays } = await getSetting(db, "sales");
  const where = orderIds ? inArray(orders.id, orderIds.length ? orderIds : [-1]) : undefined;
  const rows = await db
    .select({
      order: orders,
      customer: customers.name,
      kg: sql<number>`coalesce((select sum(kg) from order_lines where order_id = ${orders.id}),0)::float`,
      value: sql<number>`coalesce((select sum(kg * price_per_kg) from order_lines where order_id = ${orders.id}),0)::float`,
      noMachine: sql<number>`(select count(*) from order_lines where order_id = ${orders.id} and machine_id is null)::int`,
    })
    .from(orders)
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(where);
  const ids = rows.map((r) => r.order.id);
  if (!ids.length) return [];
  const [pis, allocs, sos, fus] = await Promise.all([
    db.selectDistinct({ orderId: proformaInvoices.orderId }).from(proformaInvoices).where(inArray(proformaInvoices.orderId, ids)),
    db
      .select({ orderId: orderLines.orderId, kg: sql<number>`sum(${orderAllocations.kg})::float` })
      .from(orderAllocations)
      .innerJoin(orderLines, eq(orderAllocations.orderLineId, orderLines.id))
      .where(inArray(orderLines.orderId, ids))
      .groupBy(orderLines.orderId),
    db.select().from(shopOrders).where(inArray(shopOrders.orderId, ids)),
    db
      .select({ orderId: followUps.orderId, n: sql<number>`count(*)::int` })
      .from(followUps)
      .where(and(isNotNull(followUps.orderId), inArray(followUps.orderId, ids), eq(followUps.status, "open"), lt(followUps.dueAt, new Date(`${today}T00:00:00Z`))))
      .groupBy(followUps.orderId),
  ]);
  const hasPi = new Set(pis.map((p) => p.orderId));
  const allocated = new Map(allocs.map((a) => [a.orderId, a.kg]));
  const overdue = new Map(fus.map((f) => [f.orderId!, f.n]));
  return rows.map((r) => {
    const o = r.order;
    const last = o.lastActionAt ?? o.createdAt;
    const facts: OrderFacts = {
      status: o.status,
      requiredDelivery: o.requiredDelivery,
      hasPi: hasPi.has(o.id),
      allocatedKg: allocated.get(o.id) ?? 0,
      kg: r.kg,
      shopOrders: sos
        .filter((s) => s.orderId === o.id)
        .map((s) => ({ status: s.status, materialsCompleteOn: s.materialsCompleteOn, machineId: s.machineId, plannedFinish: s.plannedFinish?.toISOString() ?? null })),
      linesWithoutMachine: r.noMachine,
      lastActionAt: last.toISOString(),
      overdueFollowUps: overdue.get(o.id) ?? 0,
    };
    const ref: OrderRef = {
      id: o.id,
      orderNo: o.orderNo,
      customer: r.customer,
      status: o.status,
      requiredDelivery: o.requiredDelivery,
      shipBy: o.shipBy,
      kg: round2(r.kg),
      value: round2(r.value),
      idleDays: Math.max(0, daysBetween(last.toISOString().slice(0, 10), today)),
    };
    return { ref, ownerId: o.ownerId, createdOn: o.createdAt.toISOString().slice(0, 10), facts, bottlenecks: orderBottlenecks(facts, today, unattendedDays) };
  });
}

const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
function prevMonthStart(iso: string) {
  const d = new Date(`${monthStart(iso)}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 10);
}

function totals(list: OrderControl[]): MonthTotals {
  return { kg: round2(list.reduce((s, o) => s + o.ref.kg, 0)), value: round2(list.reduce((s, o) => s + o.ref.value, 0)), orders: list.length };
}

export async function salesDashboard(db: Db, today: string): Promise<SalesRow[]> {
  const all = await orderControl(db, today);
  const { unattendedDays } = await getSetting(db, "sales");
  const thisStart = monthStart(today);
  const lastStart = prevMonthStart(today);
  const weekEnd = addDays(today, 7);

  const ownerIds = new Set<number>();
  for (const o of all) if (o.ownerId) ownerIds.add(o.ownerId);
  const custOwners = await db.selectDistinct({ id: customers.ownerId }).from(customers).where(isNotNull(customers.ownerId));
  for (const c of custOwners) if (c.id) ownerIds.add(c.id);
  const people = ownerIds.size ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, [...ownerIds])) : [];
  people.sort((a, b) => a.name.localeCompare(b.name));

  const row = (owner: { id: number; name: string } | null): SalesRow => {
    const mine = all.filter((o) => (o.ownerId ?? null) === (owner?.id ?? null));
    const live = mine.filter((o) => o.ref.status !== "cancelled");
    const open = mine.filter((o) => OPEN.includes(o.ref.status));
    const due = (o: OrderControl) => o.ref.shipBy ?? o.ref.requiredDelivery;
    return {
      owner,
      thisMonth: totals(live.filter((o) => o.createdOn >= thisStart && o.createdOn <= today)),
      lastMonth: totals(live.filter((o) => o.createdOn >= lastStart && o.createdOn < thisStart)),
      pending: open.length,
      confirmed: open.filter((o) => COMMITTED.includes(o.ref.status)).map((o) => o.ref),
      dueThisWeek: open
        .filter((o) => {
          const d = due(o);
          return !!d && d >= today && d <= weekEnd;
        })
        .map((o) => o.ref)
        .sort((a, b) => (a.shipBy ?? a.requiredDelivery ?? "").localeCompare(b.shipBy ?? b.requiredDelivery ?? "")),
      unattended: open.filter((o) => o.ref.idleDays >= unattendedDays).map((o) => o.ref).sort((a, b) => b.idleDays - a.idleDays),
      bottlenecks: open.filter((o) => o.bottlenecks.length).map((o) => ({ order: o.ref, items: o.bottlenecks })),
    };
  };
  return [...people.map(row), row(null)];
}
