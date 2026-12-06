import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { tryPutAwayLot } from "./warehouse";
import type { Db } from "@/db/client";
import { blendComponents, lots, orderAllocations, orderLines, orders, purchaseRequests, stockMovements, teaStandards } from "@/db/schema";
import { landedCost } from "@/domain/auction";
import { kenyaCompanyId } from "./company";
import { getSetting } from "./settings";

export type PurchaseRequest = typeof purchaseRequests.$inferSelect;

/** Orders a buyer can buy tea for: confirmed and not yet packed. */
export const BUYABLE_ORDER = ["confirmed", "pi_issued", "allocated", "in_production"];

export interface PurchaseInput {
  purpose: "order" | "stock";
  orderId?: number | null;
  standardId: number;
  saleNo?: string | null;
  saleDate: string;
  broker?: string | null;
  brokerLot?: string | null;
  garden?: string | null;
  grade?: string | null;
  kg: number;
  pricePerKg: number;
  notes?: string | null;
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Posts the lot at landed cost with its receipt. The sale date is the lot's FIFO date. */
async function postLot(tx: Tx | Db, r: PurchaseRequest, by: string) {
  const s = await getSetting(tx as Db, "landedCost");
  const { levyPerKg, costPerKg } = landedCost(r.pricePerKg, s);
  const [lot] = await tx
    .insert(lots)
    .values({
      companyId: await kenyaCompanyId(tx as Db),
      source: r.saleNo ? "auction" : "private",
      saleNo: r.saleNo,
      saleDate: r.saleDate,
      broker: r.broker,
      brokerLot: r.brokerLot,
      garden: r.garden,
      grade: r.grade,
      standardId: r.standardId,
      totalKg: r.kg,
      remainingKg: r.kg,
      auctionPricePerKg: r.pricePerKg,
      levyPerKg,
      costPerKg,
      qcStatus: "pending",
    })
    .returning();
  const why = r.purpose === "order" ? `Bought for order ${r.orderId}` : `Bought for stock, approved by ${by}`;
  await tx.insert(stockMovements).values({ lotId: lot.id, kind: "receipt", kg: r.kg, orderId: r.orderId, by, reason: r.saleNo ? `${why}, sale ${r.saleNo}` : why });
  // Onto the racks straight away; a full or missing warehouse leaves it in "to put away".
  await tryPutAwayLot(tx, lot.id, by);
  return lot.id;
}

/**
 * Kg of a standard an order still needs: its lines' blend share of that standard, less what is
 * already allocated to it from that standard and what has been bought for it already.
 */
export async function orderNeedKg(db: Db, orderId: number, standardId: number) {
  const ls = await db.select().from(orderLines).where(eq(orderLines.orderId, orderId));
  if (!ls.length) return 0;
  const comps = await db.select().from(blendComponents).where(and(inArray(blendComponents.blendId, ls.map((l) => l.blendId)), eq(blendComponents.standardId, standardId)));
  const need = ls.reduce((t, l) => t + comps.filter((c) => c.blendId === l.blendId).reduce((u, c) => u + (l.kg * c.percent) / 100, 0), 0);
  const allocated = await db
    .select({ kg: orderAllocations.kg })
    .from(orderAllocations)
    .innerJoin(lots, eq(orderAllocations.lotId, lots.id))
    .where(and(inArray(orderAllocations.orderLineId, ls.map((l) => l.id)), eq(lots.standardId, standardId)));
  const bought = await db
    .select({ kg: purchaseRequests.kg })
    .from(purchaseRequests)
    .where(and(eq(purchaseRequests.orderId, orderId), eq(purchaseRequests.standardId, standardId), inArray(purchaseRequests.status, ["posted", "approved"])));
  const sum = (xs: { kg: number }[]) => xs.reduce((t, x) => t + x.kg, 0);
  return Math.max(0, Math.round((need - sum(allocated) - sum(bought)) * 1000) / 1000);
}

/** A buy for an order posts at once. A buy for stock waits for a director and posts nothing until then. */
export async function requestPurchase(db: Db, input: PurchaseInput, by: string) {
  if (input.purpose !== "order" && input.purpose !== "stock") throw new Error("Say whether this is for an order or for stock.");
  if (!(input.kg > 0)) throw new Error("Enter the kilos bought.");
  if (!(input.pricePerKg > 0)) throw new Error("Enter the price per kg in USD.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.saleDate ?? "")) throw new Error("Enter the sale date.");
  const std = await db.query.teaStandards.findFirst({ where: eq(teaStandards.id, input.standardId) });
  if (!std) throw new Error("Choose the standard.");
  if (input.purpose === "order") {
    if (!input.orderId) throw new Error("Choose the order this tea is for.");
    const o = await db.query.orders.findFirst({ where: eq(orders.id, input.orderId) });
    if (!o) throw new Error("Choose the order this tea is for.");
    if (!BUYABLE_ORDER.includes(o.status)) throw new Error("That order is no longer open.");
  }
  // A buy for an order posts at once only for a standard the order's blends use, and up to what the
  // order still needs of it. Anything else is a buy for stock in effect, so a director decides.
  const direct = input.purpose === "order" && input.kg <= (await orderNeedKg(db, input.orderId!, std.id)) + 1e-6;
  const saleNo = input.saleNo?.trim() || null;
  const broker = input.broker?.trim() || null;
  const brokerLot = input.brokerLot?.trim() || null;
  if (saleNo && broker && brokerLot) {
    const lot = await db.query.lots.findFirst({ where: and(eq(lots.saleNo, saleNo), eq(lots.broker, broker), eq(lots.brokerLot, brokerLot)) });
    const req = await db.query.purchaseRequests.findFirst({
      where: and(eq(purchaseRequests.saleNo, saleNo), eq(purchaseRequests.broker, broker), eq(purchaseRequests.brokerLot, brokerLot), ne(purchaseRequests.status, "rejected")),
    });
    if (lot || req) throw new Error(`Lot ${brokerLot} in sale ${saleNo} from ${broker} is already bought or waiting for approval.`);
  }
  return db.transaction(async (tx) => {
    const [r] = await tx
      .insert(purchaseRequests)
      .values({
        purpose: input.purpose,
        orderId: input.purpose === "order" ? input.orderId! : null,
        standardId: std.id,
        saleNo,
        saleDate: input.saleDate,
        broker,
        brokerLot,
        garden: input.garden?.trim() || null,
        grade: input.grade?.trim() || std.grade,
        kg: input.kg,
        pricePerKg: input.pricePerKg,
        notes: input.notes?.trim() || null,
        status: direct ? "posted" : "pending",
        requestedBy: by,
      })
      .returning();
    if (!direct) return r;
    const lotId = await postLot(tx, r, by);
    const [done] = await tx.update(purchaseRequests).set({ lotId }).where(eq(purchaseRequests.id, r.id)).returning();
    return done;
  });
}

/** A director approves (posting the lot) or rejects (posting nothing, with a reason). */
export async function decidePurchase(db: Db, id: number, approve: boolean, by: string, note?: string) {
  const r = await db.query.purchaseRequests.findFirst({ where: eq(purchaseRequests.id, id) });
  if (!r || r.status !== "pending") throw new Error("Only a request waiting for approval can be decided.");
  if (!approve && !note?.trim()) throw new Error("Say why it is rejected.");
  return db.transaction(async (tx) => {
    const lotId = approve ? await postLot(tx, r, by) : null;
    const [done] = await tx
      .update(purchaseRequests)
      .set({ status: approve ? "approved" : "rejected", decidedBy: by, decidedAt: new Date(), decisionNote: note?.trim() || null, lotId })
      .where(and(eq(purchaseRequests.id, id), eq(purchaseRequests.status, "pending")))
      .returning();
    if (!done) throw new Error("Only a request waiting for approval can be decided.");
    return done;
  });
}

const withNames = (db: Db) =>
  db
    .select({ req: purchaseRequests, standard: teaStandards, order: orders })
    .from(purchaseRequests)
    .innerJoin(teaStandards, eq(purchaseRequests.standardId, teaStandards.id))
    .leftJoin(orders, eq(purchaseRequests.orderId, orders.id));

export async function pendingPurchases(db: Db) {
  return withNames(db).where(eq(purchaseRequests.status, "pending")).orderBy(purchaseRequests.createdAt);
}

export async function recentPurchases(db: Db, limit = 20) {
  return withNames(db).orderBy(desc(purchaseRequests.createdAt), desc(purchaseRequests.id)).limit(limit);
}

export async function buyableOrders(db: Db) {
  return db.select().from(orders).where(inArray(orders.status, BUYABLE_ORDER)).orderBy(orders.shipBy);
}
