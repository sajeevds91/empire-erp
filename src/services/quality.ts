import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { blends, customers, lots, orders, qcRecords, shipmentOrders, shopOrders } from "@/db/schema";
import { getSetting } from "./settings";

/*
 * The quality team's checks. Intake: each lot as it arrives, tagged pass,
 * hold or fail. Pre-shipment: each packed shop order before it is loaded,
 * with moisture under the limit in Settings, and photos of the cup, the
 * infused leaf and the dry leaf that the customer sees on the portal.
 */

export type QcResult = "passed" | "hold" | "failed";
export type QcPhotos = { cup?: string; infused?: string; dry?: string };
const RESULTS: QcResult[] = ["passed", "hold", "failed"];

function checkInput(input: { result: string; moisturePct?: number | null }) {
  if (!RESULTS.includes(input.result as QcResult)) throw new Error("Choose pass, hold or fail.");
  if (input.moisturePct != null && !(input.moisturePct >= 0 && input.moisturePct <= 100)) throw new Error("Enter the moisture as a percentage, 0 to 100.");
}

const clean = (s?: string | null) => (s && s.trim() ? s.trim() : null);
const cleanPhotos = (p?: QcPhotos | null) => {
  const out = Object.fromEntries(Object.entries(p ?? {}).filter(([k, v]) => ["cup", "infused", "dry"].includes(k) && typeof v === "string" && v.trim())) as QcPhotos;
  return Object.keys(out).length ? out : null;
};

/** An intake check on a lot. The lot takes the result as its QC status. */
export async function recordIntakeQc(
  db: Db,
  input: { lotId: number; result: QcResult; moisturePct?: number | null; appearance?: string | null; liquor?: string | null; notes?: string | null; photos?: QcPhotos | null; by: string },
) {
  checkInput(input);
  const lot = await db.query.lots.findFirst({ where: eq(lots.id, input.lotId) });
  if (!lot) throw new Error("Lot not found.");
  await db.transaction(async (tx) => {
    await tx.insert(qcRecords).values({
      stage: "intake",
      lotId: lot.id,
      result: input.result,
      moisturePct: input.moisturePct ?? null,
      appearance: clean(input.appearance),
      liquor: clean(input.liquor),
      notes: clean(input.notes),
      photoKeys: cleanPhotos(input.photos),
      by: input.by,
    });
    await tx.update(lots).set({ qcStatus: input.result }).where(eq(lots.id, lot.id));
  });
}

/** A pre-shipment check on a packed shop order. The latest check is the one that counts. */
export async function recordPreShipmentQc(
  db: Db,
  input: { shopOrderId: number; result: QcResult; moisturePct?: number | null; appearance?: string | null; liquor?: string | null; notes?: string | null; photos?: QcPhotos | null; by: string },
) {
  checkInput(input);
  const so = await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, input.shopOrderId) });
  if (!so) throw new Error("Shop order not found.");
  if (so.status !== "done") throw new Error("Check the tea once the shop order is packed.");
  const [rec] = await db
    .insert(qcRecords)
    .values({
      stage: "pre_shipment",
      shopOrderId: so.id,
      result: input.result,
      moisturePct: input.moisturePct ?? null,
      appearance: clean(input.appearance),
      liquor: clean(input.liquor),
      notes: clean(input.notes),
      photoKeys: cleanPhotos(input.photos),
      by: input.by,
    })
    .returning();
  return rec;
}

async function latestPreShipment(db: Db, shopOrderIds: number[]) {
  if (!shopOrderIds.length) return new Map<number, typeof qcRecords.$inferSelect>();
  const rows = await db
    .select()
    .from(qcRecords)
    .where(and(eq(qcRecords.stage, "pre_shipment"), inArray(qcRecords.shopOrderId, shopOrderIds)))
    .orderBy(asc(qcRecords.id));
  const out = new Map<number, typeof qcRecords.$inferSelect>();
  for (const r of rows) out.set(r.shopOrderId!, r);
  return out;
}

/** Why a packed shop order isn't cleared to load, or null if it is. Uses today's limit, whenever the reading was taken. */
export function blockerFor(shopOrderNo: string, check: typeof qcRecords.$inferSelect | undefined, limitPct: number): string | null {
  if (!check) return `${shopOrderNo}: no pre-shipment check yet.`;
  if (check.result !== "passed") return `${shopOrderNo}: the pre-shipment check is ${check.result === "hold" ? "on hold" : "failed"}.`;
  if (check.moisturePct == null) return `${shopOrderNo}: the pre-shipment check has no moisture reading.`;
  if (check.moisturePct > limitPct) return `${shopOrderNo}: ${check.moisturePct}% moisture is over the ${limitPct}% limit.`;
  return null;
}

/** Everything stopping a shipment from loading or sailing on quality grounds. Empty when it is clear. */
export async function loadingBlockers(db: Db, shipmentId: number): Promise<string[]> {
  const orderIds = (await db.select({ id: shipmentOrders.orderId }).from(shipmentOrders).where(eq(shipmentOrders.shipmentId, shipmentId))).map((r) => r.id);
  if (!orderIds.length) return [];
  const packed = (await db.select().from(shopOrders).where(inArray(shopOrders.orderId, orderIds))).filter((s) => s.status === "done");
  const { moistureMaxPct } = await getSetting(db, "quality");
  const latest = await latestPreShipment(db, packed.map((s) => s.id));
  return packed.map((s) => blockerFor(s.shopOrderNo, latest.get(s.id), moistureMaxPct)).filter((x): x is string => !!x);
}

/** Pre-shipment photos for one customer's own orders: passed checks with at least one photo. */
export async function preShipmentPhotos(db: Db, customerId: number) {
  const rows = await db
    .select({ r: qcRecords, so: shopOrders, orderNo: orders.orderNo, blend: blends.name })
    .from(qcRecords)
    .innerJoin(shopOrders, eq(qcRecords.shopOrderId, shopOrders.id))
    .innerJoin(orders, eq(shopOrders.orderId, orders.id))
    .innerJoin(blends, eq(shopOrders.blendId, blends.id))
    .where(and(eq(orders.customerId, customerId), eq(qcRecords.stage, "pre_shipment"), eq(qcRecords.result, "passed"), isNotNull(qcRecords.photoKeys)))
    .orderBy(desc(qcRecords.id));
  return rows
    .filter((x) => x.r.photoKeys && Object.keys(x.r.photoKeys).length)
    .map((x) => ({
      checkId: x.r.id,
      orderId: x.so.orderId,
      orderNo: x.orderNo,
      shopOrderNo: x.so.shopOrderNo,
      blend: x.blend,
      moisturePct: x.r.moisturePct,
      appearance: x.r.appearance,
      liquor: x.r.liquor,
      at: x.r.createdAt,
      photos: x.r.photoKeys!,
    }));
}

/** The quality team's home: lots waiting for intake checks, packed jobs waiting for pre-shipment checks, and moisture readings. */
export async function qualityOverview(db: Db, today: string) {
  void today;
  const { moistureMaxPct } = await getSetting(db, "quality");
  const intakeQueue = await db.select().from(lots).where(eq(lots.qcStatus, "pending")).orderBy(asc(lots.saleDate), asc(lots.id)).limit(60);
  const held = await db.select().from(lots).where(inArray(lots.qcStatus, ["hold"])).orderBy(asc(lots.saleDate));

  const done = await db
    .select({ so: shopOrders, order: orders, customer: customers.name, blend: blends.name })
    .from(shopOrders)
    .innerJoin(orders, eq(shopOrders.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .innerJoin(blends, eq(shopOrders.blendId, blends.id))
    .where(and(eq(shopOrders.status, "done"), inArray(orders.status, ["packed", "in_production"])));
  const latest = await latestPreShipment(db, done.map((d) => d.so.id));
  const checksDue = done
    .map((d) => ({ ...d, check: latest.get(d.so.id) ?? null, blocker: blockerFor(d.so.shopOrderNo, latest.get(d.so.id), moistureMaxPct) }))
    .filter((d) => d.blocker)
    .sort((a, b) => a.so.cargoCutoffOn.localeCompare(b.so.cargoCutoffOn));

  const readings = await db
    .select({ r: qcRecords, lot: lots, so: shopOrders })
    .from(qcRecords)
    .leftJoin(lots, eq(qcRecords.lotId, lots.id))
    .leftJoin(shopOrders, eq(qcRecords.shopOrderId, shopOrders.id))
    .where(isNotNull(qcRecords.moisturePct))
    .orderBy(desc(qcRecords.createdAt), desc(qcRecords.id))
    .limit(80);
  const moisture = readings
    .map((x) => ({
      id: x.r.id,
      stage: x.r.stage as "intake" | "pre_shipment",
      at: x.r.createdAt,
      label: x.r.stage === "intake" ? `${x.lot?.garden ?? "Lot"} ${x.lot?.grade ?? ""}`.trim() : (x.so?.shopOrderNo ?? "Packed"),
      moisturePct: x.r.moisturePct!,
      result: x.r.result,
    }))
    .reverse();

  const recent = await db.select().from(qcRecords).orderBy(desc(qcRecords.createdAt), desc(qcRecords.id)).limit(12);
  return { limitPct: moistureMaxPct, intakeQueue, held, checksDue, moisture, recent };
}

/** The packed jobs, of those given, whose latest pre-shipment check clears them to load under today's limit. */
export async function clearedJobs(db: Db, shopOrderIds: number[]): Promise<Set<number>> {
  if (!shopOrderIds.length) return new Set();
  const { moistureMaxPct } = await getSetting(db, "quality");
  const latest = await latestPreShipment(db, shopOrderIds);
  return new Set(shopOrderIds.filter((id) => latest.has(id) && blockerFor("", latest.get(id), moistureMaxPct) === null));
}

/** The stored file for one of a customer's own pre-shipment photos, or null if it isn't theirs, didn't pass, or doesn't exist. */
export async function customerPhotoKey(db: Db, customerId: number, checkId: number, kind: string): Promise<string | null> {
  if (!["cup", "infused", "dry"].includes(kind)) return null;
  const p = (await preShipmentPhotos(db, customerId)).find((x) => x.checkId === checkId);
  return p?.photos[kind as keyof QcPhotos] ?? null;
}
