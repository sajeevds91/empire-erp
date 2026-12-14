import { asc, desc, eq, gt, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  blendBalanceSources,
  blendBalances,
  blendComponents,
  blends,
  customers,
  lots,
  orderAllocations,
  orderLines,
  orders,
  shipmentOrders,
  shipments,
  shopOrders,
  teaStandards,
} from "@/db/schema";
import { recipeStandards, splitBySources } from "@/domain/balancers";
import { daysBetween } from "@/domain/dates";
import { round3 } from "@/domain/money";

/*
 * Stock by standard (what the auction purchases add up to, standard by
 * standard) and blend balancers (blended tea kept back from an order).
 */

type Lot = typeof lots.$inferSelect;
type Standard = typeof teaStandards.$inferSelect;
export type Balance = typeof blendBalances.$inferSelect;

/** Kg of one blend an order actually packed: the kg out of the finished shop orders for those lines. */
async function packedKg(db: Db, orderId: number, lineIds: number[], blendId: number) {
  const so = await db.select().from(shopOrders).where(eq(shopOrders.orderId, orderId));
  const mine = (s: (typeof so)[number]) => (s.orderLineId ? lineIds.includes(s.orderLineId) : s.blendId === blendId);
  return round3(so.filter((s) => s.status === "done" && mine(s)).reduce((t, s) => t + (s.kgOut ?? 0), 0));
}

export async function createBlendBalance(
  db: Db,
  input: { orderId: number; kg: number; location?: string | null; notes?: string | null; by: string; today: string },
): Promise<Balance> {
  const order = await db.query.orders.findFirst({ where: eq(orders.id, input.orderId) });
  if (!order) throw new Error("Order not found.");
  if (!(input.kg > 0)) throw new Error("Enter the kg kept back, more than 0.");
  const existing = await db.select().from(blendBalances).where(eq(blendBalances.orderId, order.id));
  if (existing.length) throw new Error(`${order.orderNo} already has a balancer (${existing[0].code}).`);

  const lines = await db.select().from(orderLines).where(eq(orderLines.orderId, order.id));
  if (!lines.length) throw new Error("This order has no lines.");
  // The balancer is of the order's main blend: the one with the most kg.
  const byBlend = new Map<number, number>();
  for (const l of lines) byBlend.set(l.blendId, (byBlend.get(l.blendId) ?? 0) + l.kg);
  const blendId = [...byBlend.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const lineIds = lines.filter((l) => l.blendId === blendId).map((l) => l.id);
  const packed = await packedKg(db, order.id, lineIds, blendId);
  if (input.kg > packed) throw new Error(`Can't keep back ${input.kg} kg: that is more than the order packed of its main blend (${packed} kg).`);

  const allocs = await db
    .select({ lotId: orderAllocations.lotId, kg: orderAllocations.kg, costPerKg: orderAllocations.costPerKg, standardId: lots.standardId })
    .from(orderAllocations)
    .innerJoin(lots, eq(orderAllocations.lotId, lots.id))
    .where(inArray(orderAllocations.orderLineId, lineIds));
  if (!allocs.length) throw new Error("This order has no stock allocated, so there is nothing to trace the balancer to.");
  // One source per lot.
  const perLot = new Map<number, { lotId: number; standardId: number | null; kg: number; value: number }>();
  for (const a of allocs) {
    const p = perLot.get(a.lotId) ?? { lotId: a.lotId, standardId: a.standardId, kg: 0, value: 0 };
    p.kg += a.kg;
    p.value += a.kg * a.costPerKg;
    perLot.set(a.lotId, p);
  }
  const sources = [...perLot.values()];
  const allocKg = sources.reduce((t, s) => t + s.kg, 0);
  const costPerKg = Math.round((sources.reduce((t, s) => t + s.value, 0) / allocKg) * 10000) / 10000;
  const parts = splitBySources(sources, round3(input.kg));
  const link = await db.query.shipmentOrders.findFirst({ where: eq(shipmentOrders.orderId, order.id) });

  return db.transaction(async (tx) => {
    const [b] = await tx
      .insert(blendBalances)
      .values({
        code: `BB-${order.orderNo}`,
        blendId,
        orderId: order.id,
        shipmentId: link?.shipmentId ?? null,
        kg: round3(input.kg),
        remainingKg: round3(input.kg),
        costPerKg,
        location: input.location?.trim() || null,
        notes: input.notes?.trim() || null,
        createdOn: input.today,
        by: input.by,
      })
      .returning();
    await tx.insert(blendBalanceSources).values(parts.map((p) => ({ balanceId: b.id, lotId: p.lotId, standardId: p.standardId, kg: p.kg })));
    return b;
  });
}

export interface BalancerView {
  balance: Balance;
  blend: { id: number; code: string; name: string };
  order: { id: number; orderNo: string; customer: string } | null;
  shipmentNo: string | null;
  sources: { lot: Pick<Lot, "id" | "saleNo" | "saleDate" | "broker" | "brokerLot" | "garden" | "grade">; standard: Pick<Standard, "id" | "code" | "name"> | null; kg: number }[];
  /** What the recipe says this kg should hold, standard by standard. */
  recipe: { standard: Pick<Standard, "id" | "code" | "name">; kg: number }[];
}

export async function listBalancers(db: Db): Promise<BalancerView[]> {
  const bs = await db.select().from(blendBalances).orderBy(desc(blendBalances.createdOn), desc(blendBalances.id));
  if (!bs.length) return [];
  const ids = bs.map((b) => b.id);
  const srcs = await db
    .select({ s: blendBalanceSources, lot: lots })
    .from(blendBalanceSources)
    .innerJoin(lots, eq(blendBalanceSources.lotId, lots.id))
    .where(inArray(blendBalanceSources.balanceId, ids))
    .orderBy(asc(lots.saleDate), asc(lots.id));
  const stds = new Map((await db.select().from(teaStandards)).map((s) => [s.id, { id: s.id, code: s.code, name: s.name }]));
  const bl = new Map((await db.select().from(blends)).map((b) => [b.id, { id: b.id, code: b.code, name: b.name }]));
  const comps = await db.select().from(blendComponents).where(inArray(blendComponents.blendId, [...new Set(bs.map((b) => b.blendId))]));
  const orderIds = bs.map((b) => b.orderId).filter((x): x is number => x !== null);
  const os = orderIds.length
    ? await db.select({ id: orders.id, orderNo: orders.orderNo, customer: customers.name }).from(orders).innerJoin(customers, eq(orders.customerId, customers.id)).where(inArray(orders.id, orderIds))
    : [];
  const shipIds = bs.map((b) => b.shipmentId).filter((x): x is number => x !== null);
  const sh = shipIds.length ? await db.select().from(shipments).where(inArray(shipments.id, shipIds)) : [];

  return bs.map((b) => ({
    balance: b,
    blend: bl.get(b.blendId)!,
    order: os.find((o) => o.id === b.orderId) ?? null,
    shipmentNo: sh.find((s) => s.id === b.shipmentId)?.shipmentNo ?? null,
    sources: srcs
      .filter((r) => r.s.balanceId === b.id)
      .map((r) => ({
        lot: { id: r.lot.id, saleNo: r.lot.saleNo, saleDate: r.lot.saleDate, broker: r.lot.broker, brokerLot: r.lot.brokerLot, garden: r.lot.garden, grade: r.lot.grade },
        standard: r.s.standardId ? (stds.get(r.s.standardId) ?? null) : null,
        kg: r.s.kg,
      })),
    recipe: recipeStandards(
      comps.filter((c) => c.blendId === b.blendId),
      b.kg,
    ).map((r) => ({ standard: stds.get(r.standardId)!, kg: r.kg })),
  }));
}

export interface StandardStock {
  /** Null for lots with no standard yet. */
  standard: Pick<Standard, "id" | "code" | "name" | "grade"> | null;
  kg: number;
  value: number;
  lots: { lot: Lot; kg: number; value: number; ageDays: number }[];
  balancers: { balance: Balance; blendCode: string; kgOfThisStandard: number }[];
}

/** Lots with stock left, grouped by standard, with the balancers that hold each standard. */
export async function stockByStandard(db: Db, today: string): Promise<StandardStock[]> {
  const ls = await db.select().from(lots).where(gt(lots.remainingKg, 0)).orderBy(asc(lots.saleDate), asc(lots.id));
  const stds = await db.select().from(teaStandards).orderBy(asc(teaStandards.code));
  const bals = await db.select().from(blendBalances).where(gt(blendBalances.remainingKg, 0));
  const srcs = bals.length ? await db.select().from(blendBalanceSources).where(inArray(blendBalanceSources.balanceId, bals.map((b) => b.id))) : [];
  const blendCodes = new Map((await db.select({ id: blends.id, code: blends.code }).from(blends)).map((b) => [b.id, b.code]));

  const group = (standardId: number | null): StandardStock => {
    const mine = ls.filter((l) => l.standardId === standardId);
    const rows = mine.map((l) => ({ lot: l, kg: l.remainingKg, value: Math.round(l.remainingKg * l.costPerKg * 100) / 100, ageDays: Math.max(0, daysBetween(l.saleDate, today)) }));
    const s = standardId === null ? null : stds.find((x) => x.id === standardId)!;
    return {
      standard: s ? { id: s.id, code: s.code, name: s.name, grade: s.grade } : null,
      kg: round3(rows.reduce((t, r) => t + r.kg, 0)),
      value: Math.round(rows.reduce((t, r) => t + r.value, 0) * 100) / 100,
      lots: rows,
      balancers: bals
        .map((b) => {
          const share = b.kg > 0 ? b.remainingKg / b.kg : 0;
          const kgOf = srcs.filter((x) => x.balanceId === b.id && x.standardId === standardId).reduce((t, x) => t + x.kg, 0) * share;
          return { balance: b, blendCode: blendCodes.get(b.blendId) ?? "", kgOfThisStandard: round3(kgOf) };
        })
        .filter((x) => x.kgOfThisStandard > 0),
    };
  };

  const out = stds.map((s) => group(s.id)).filter((g) => g.kg > 0 || g.balancers.length > 0);
  const none = group(null);
  if (none.kg > 0 || none.balancers.length) out.push(none);
  return out.sort((a, b) => (a.standard === null ? 1 : b.standard === null ? -1 : b.kg - a.kg));
}
