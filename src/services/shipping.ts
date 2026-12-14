import { asc, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  blends,
  customers,
  invoices,
  lots,
  orderAllocations,
  orderLines,
  orders,
  packSizes,
  shipmentOrders,
  shipments,
  suppliers,
  type ShipmentDoc,
} from "@/db/schema";
import { todayIso } from "@/domain/dates";
import { EXPORT_DOCS, missingDocs, tbkLevy } from "@/domain/finance";
import { round2, round3 } from "@/domain/money";
import { createInvoice } from "./finance";
import { orderEvent, setStatus } from "./orders";
import { getSetting, nextNumber } from "./settings";
import { loadingBlockers } from "./quality";

export const SHIPMENT_FLOW = ["planned", "booked", "loaded", "shipped", "arrived"] as const;
export const SHIPMENT_LABELS: Record<string, string> = { planned: "Planned", booked: "Booked", loaded: "Loaded", shipped: "Shipped", arrived: "Arrived" };

export async function createShipment(
  db: Db,
  input: { containerSize: "20" | "40" | "40HC"; forwarderId?: number | null; destination?: string; cutoffOn?: string; etd?: string; eta?: string; vessel?: string },
) {
  const shipmentNo = await nextNumber(db, "shipment");
  const [s] = await db
    .insert(shipments)
    .values({
      shipmentNo,
      containerSize: input.containerSize,
      forwarderId: input.forwarderId ?? null,
      destination: input.destination ?? null,
      cutoffOn: input.cutoffOn ?? null,
      etd: input.etd ?? null,
      eta: input.eta ?? null,
      vessel: input.vessel ?? null,
    })
    .returning();
  return s;
}

export async function updateShipment(
  db: Db,
  id: number,
  patch: Partial<Pick<typeof shipments.$inferInsert, "containerNo" | "vessel" | "blNo" | "cutoffOn" | "etd" | "eta" | "destination" | "forwarderId" | "containerSize">>,
) {
  const s = await db.query.shipments.findFirst({ where: eq(shipments.id, id) });
  if (!s) throw new Error("Shipment not found.");
  await db.update(shipments).set(patch).where(eq(shipments.id, id));
}

export async function addOrderToShipment(db: Db, shipmentId: number, orderId: number, by: string) {
  const s = await db.query.shipments.findFirst({ where: eq(shipments.id, shipmentId) });
  if (!s) throw new Error("Shipment not found.");
  if (["shipped", "arrived"].includes(s.status)) throw new Error("This shipment has already sailed.");
  const o = await db.query.orders.findFirst({ where: eq(orders.id, orderId) });
  if (!o) throw new Error("Order not found.");
  if (["enquiry", "confirmed", "shipped", "closed", "cancelled"].includes(o.status)) throw new Error(`Order ${o.orderNo} isn't ready for a shipment.`);
  const on = await db.query.shipmentOrders.findFirst({ where: eq(shipmentOrders.orderId, orderId) });
  if (on) throw new Error(`Order ${o.orderNo} is already on a shipment.`);
  await db.insert(shipmentOrders).values({ shipmentId, orderId });
  await orderEvent(db, orderId, "note", `Put on shipment ${s.shipmentNo}`, by);
}

export async function removeOrderFromShipment(db: Db, shipmentId: number, orderId: number) {
  const s = await db.query.shipments.findFirst({ where: eq(shipments.id, shipmentId) });
  if (s && ["shipped", "arrived"].includes(s.status)) throw new Error("This shipment has already sailed.");
  await db.delete(shipmentOrders).where(eq(shipmentOrders.orderId, orderId));
}

export async function recordDoc(db: Db, id: number, code: string, ref: string, by: string, on = todayIso()) {
  if (!EXPORT_DOCS.some((d) => d.code === code)) throw new Error("Unknown document.");
  if (!ref.trim()) throw new Error("Enter the document number.");
  const s = await db.query.shipments.findFirst({ where: eq(shipments.id, id) });
  if (!s) throw new Error("Shipment not found.");
  const docs: Record<string, ShipmentDoc> = { ...s.docs, [code]: { ref: ref.trim(), on, by } };
  await db.update(shipments).set({ docs }).where(eq(shipments.id, id));
}

/** Packed tea goes nowhere without a passing pre-shipment check under today's moisture limit. */
async function refuseOnQuality(db: Db, shipmentId: number, what: "load" | "ship") {
  const blockers = await loadingBlockers(db, shipmentId);
  if (blockers.length) throw new Error(`Not cleared to ${what}. Each packed job needs a passing pre-shipment check: ${blockers.join(" ")}`);
}

export async function setShipmentStatus(db: Db, id: number, next: "booked" | "loaded" | "arrived", today = todayIso()) {
  const s = await db.query.shipments.findFirst({ where: eq(shipments.id, id) });
  if (!s) throw new Error("Shipment not found.");
  const order: Record<string, string> = { booked: "planned", loaded: "booked", arrived: "shipped" };
  if (s.status !== order[next]) throw new Error(`A shipment moves to ${SHIPMENT_LABELS[next].toLowerCase()} from ${SHIPMENT_LABELS[order[next]].toLowerCase()}.`);
  if (next === "booked" && !s.vessel) throw new Error("Enter the vessel before booking.");
  if (next === "loaded" && !s.containerNo) throw new Error("Enter the container number before loading.");
  if (next === "loaded") await refuseOnQuality(db, id, "load");
  await db.update(shipments).set(next === "loaded" ? { status: next, loadedOn: today } : { status: next }).where(eq(shipments.id, id));
}

/**
 * Marks a shipment shipped. Needs all five export documents and every order
 * packed. Moves the orders to shipped and raises the customer invoices.
 */
export async function markShipped(db: Db, id: number, by: string, today = todayIso()) {
  const d = await getShipment(db, id);
  if (!d) throw new Error("Shipment not found.");
  if (!["booked", "loaded"].includes(d.shipment.status)) throw new Error("Book and load the shipment before marking it shipped.");
  const missing = missingDocs(d.shipment.docs);
  if (missing.length) throw new Error(`Record these documents first: ${missing.map((m) => m.name).join(", ")}.`);
  if (!d.orders.length) throw new Error("Put at least one order on the shipment.");
  const notPacked = d.orders.filter((o) => o.order.status !== "packed");
  if (notPacked.length) throw new Error(`Not packed yet: ${notPacked.map((o) => o.order.orderNo).join(", ")}.`);
  await refuseOnQuality(db, id, "ship");
  await db.update(shipments).set({ status: "shipped", shippedOn: today }).where(eq(shipments.id, id));
  const made = [];
  for (const o of d.orders) {
    await setStatus(db, o.order.id, "shipped", by);
    made.push(await createInvoice(db, { customerId: o.customer.id, orderId: o.order.id, shipmentId: id, issuedOn: today, amount: o.value, currency: o.order.currency }));
    await orderEvent(db, o.order.id, "note", `Shipped on ${d.shipment.shipmentNo}; invoice ${made[made.length - 1].invoiceNo} raised`, by);
  }
  return made;
}

/** Shipment with its orders, lines, levy per line and documents. */
export async function getShipment(db: Db, id: number) {
  const [row] = await db
    .select({ shipment: shipments, forwarder: suppliers })
    .from(shipments)
    .leftJoin(suppliers, eq(shipments.forwarderId, suppliers.id))
    .where(eq(shipments.id, id));
  if (!row) return null;
  const levySettings = await getSetting(db, "levy");
  const links = await db
    .select({ order: orders, customer: customers })
    .from(shipmentOrders)
    .innerJoin(orders, eq(shipmentOrders.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(eq(shipmentOrders.shipmentId, id))
    .orderBy(asc(orders.id));
  const out = [];
  for (const l of links) {
    const lines = await db
      .select({ line: orderLines, blend: blends, pack: packSizes })
      .from(orderLines)
      .innerJoin(blends, eq(orderLines.blendId, blends.id))
      .innerJoin(packSizes, eq(orderLines.packSizeId, packSizes.id))
      .where(eq(orderLines.orderId, l.order.id));
    const withLevy = [];
    for (const ln of lines) {
      const allocs = await db
        .select({ a: orderAllocations, lot: lots })
        .from(orderAllocations)
        .innerJoin(lots, eq(orderAllocations.lotId, lots.id))
        .where(eq(orderAllocations.orderLineId, ln.line.id));
      const auctionValue = round2(allocs.reduce((s, a) => s + a.a.kg * a.lot.auctionPricePerKg, 0));
      withLevy.push({ ...ln, auctionValue, ...tbkLevy({ productType: ln.blend.productType, packNetKg: ln.pack.netKg, auctionValue }, levySettings) });
    }
    out.push({
      ...l,
      lines: withLevy,
      kg: round3(lines.reduce((s, x) => s + x.line.kg, 0)),
      value: round2(lines.reduce((s, x) => s + x.line.kg * x.line.pricePerKg, 0)),
    });
  }
  const invs = await db.select().from(invoices).where(eq(invoices.shipmentId, id));
  return {
    ...row,
    orders: out,
    invoices: invs,
    kg: round3(out.reduce((s, o) => s + o.kg, 0)),
    value: round2(out.reduce((s, o) => s + o.value, 0)),
    levy: round2(out.reduce((s, o) => s + o.lines.reduce((t, x) => t + x.levy, 0), 0)),
    missing: missingDocs(row.shipment.docs),
  };
}

export async function listShipments(db: Db) {
  const rows = await db
    .select({ shipment: shipments, forwarder: suppliers })
    .from(shipments)
    .leftJoin(suppliers, eq(shipments.forwarderId, suppliers.id))
    .orderBy(desc(shipments.cutoffOn), desc(shipments.id));
  const ids = rows.map((r) => r.shipment.id);
  const links = ids.length
    ? await db
        .select({ link: shipmentOrders, order: orders, customer: customers })
        .from(shipmentOrders)
        .innerJoin(orders, eq(shipmentOrders.orderId, orders.id))
        .innerJoin(customers, eq(orders.customerId, customers.id))
        .where(inArray(shipmentOrders.shipmentId, ids))
    : [];
  const kgs = links.length
    ? await db.select().from(orderLines).where(inArray(orderLines.orderId, links.map((l) => l.order.id)))
    : [];
  return rows.map((r) => {
    const mine = links.filter((l) => l.link.shipmentId === r.shipment.id);
    return {
      ...r,
      orders: mine,
      kg: round3(kgs.filter((k) => mine.some((m) => m.order.id === k.orderId)).reduce((s, k) => s + k.kg, 0)),
      missing: missingDocs(r.shipment.docs),
    };
  });
}

/** Orders that can go on a shipment: stock allocated or further, not yet shipped, not on one. */
export async function ordersReadyToShip(db: Db) {
  const taken = (await db.select().from(shipmentOrders)).map((s) => s.orderId);
  const rows = await db
    .select({ order: orders, customer: customers })
    .from(orders)
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(inArray(orders.status, ["pi_issued", "allocated", "in_production", "packed"]));
  return rows.filter((r) => !taken.includes(r.order.id));
}
