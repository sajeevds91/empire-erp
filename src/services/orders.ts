import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  blendComponents,
  blends,
  customers,
  followUps,
  lots,
  machines,
  orderAllocations,
  orderEvents,
  orderLines,
  orders,
  packSizes,
  proformaInvoices,
  stockMovements,
  users,
} from "@/db/schema";
import { allocateFifo } from "@/domain/fifo";
import { round2, round3 } from "@/domain/money";
import { kgForUnits, unitsForKg } from "@/domain/packs";
import { checkPi, costLine, type Incoterm } from "@/domain/pricing";
import { costBlendById } from "./blends";
import { toFifoLot } from "./lots";
import { closeOrderFollowUps, scheduleFollowUp } from "./follow-ups";
import { getSetting, nextNumber } from "./settings";
import { pickFromPallets, tryPutAwayLot } from "./warehouse";

export const ORDER_FLOW = [
  "enquiry",
  "confirmed",
  "pi_issued",
  "allocated",
  "in_production",
  "packed",
  "shipped",
  "closed",
] as const;
export type OrderStatus = (typeof ORDER_FLOW)[number] | "cancelled";

export const STATUS_LABELS: Record<OrderStatus, string> = {
  enquiry: "Enquiry",
  confirmed: "Confirmed",
  pi_issued: "PI issued",
  allocated: "Stock allocated",
  in_production: "In production",
  packed: "Packed",
  shipped: "Shipped",
  closed: "Closed",
  cancelled: "Cancelled",
};

/** Steps people move by hand; PI and allocation have their own actions. */
const MANUAL_NEXT: Partial<Record<OrderStatus, OrderStatus[]>> = {
  enquiry: ["confirmed", "cancelled"],
  confirmed: ["cancelled"],
  pi_issued: ["cancelled"],
  allocated: ["in_production", "cancelled"],
  in_production: ["packed"],
  packed: ["shipped"],
  shipped: ["closed"],
};

export function allowedNext(status: OrderStatus) {
  return MANUAL_NEXT[status] ?? [];
}

export async function orderEvent(db: Db, orderId: number, kind: string, message: string, by: string) {
  await db.insert(orderEvents).values({ orderId, kind, message, by });
  await db.update(orders).set({ lastActionAt: new Date() }).where(eq(orders.id, orderId));
}

/** The work centre a blend's product type is made in. */
export const WORK_CENTRE_FOR: Record<string, string> = { bulk: "bulk_blending", teabag: "tea_bagging" };

async function checkMachineFor(db: Db, machineId: number, blendId: number) {
  const m = await db.query.machines.findFirst({ where: eq(machines.id, machineId) });
  if (!m) throw new Error("Machine not found.");
  const b = await db.query.blends.findFirst({ where: eq(blends.id, blendId) });
  if (!b) throw new Error("Blend not found.");
  if (WORK_CENTRE_FOR[b.productType] !== m.workCentre) throw new Error(`${m.name} can't make ${b.code}: wrong work centre.`);
  return m;
}

export async function setDeliveryDate(db: Db, orderId: number, date: string, by: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Enter the required delivery date.");
  const o = await db.query.orders.findFirst({ where: eq(orders.id, orderId) });
  if (!o) throw new Error("Order not found.");
  if (o.requiredDelivery === date) return;
  await db.update(orders).set({ requiredDelivery: date }).where(eq(orders.id, orderId));
  await orderEvent(db, orderId, "change", `Required delivery changed: ${o.requiredDelivery ?? "not set"} → ${date}`, by);
}

export async function setLineMachine(db: Db, lineId: number, machineId: number | null, by: string) {
  const line = await db.query.orderLines.findFirst({ where: eq(orderLines.id, lineId) });
  if (!line) throw new Error("Order line not found.");
  if (line.machineId === machineId) return;
  const next = machineId ? await checkMachineFor(db, machineId, line.blendId) : null;
  const prev = line.machineId ? await db.query.machines.findFirst({ where: eq(machines.id, line.machineId) }) : null;
  await db.update(orderLines).set({ machineId }).where(eq(orderLines.id, lineId));
  await orderEvent(db, line.orderId, "change", `Line ${lineId} machine changed: ${prev?.name ?? "none"} → ${next?.name ?? "none"}`, by);
}

export async function setOwner(db: Db, orderId: number, userId: number | null, by: string) {
  const o = await db.query.orders.findFirst({ where: eq(orders.id, orderId) });
  if (!o) throw new Error("Order not found.");
  if (o.ownerId === userId) return;
  const name = async (id: number | null) => (id ? (await db.query.users.findFirst({ where: eq(users.id, id) }))?.name ?? `user ${id}` : "unassigned");
  const next = await name(userId);
  const prev = await name(o.ownerId);
  await db.update(orders).set({ ownerId: userId }).where(eq(orders.id, orderId));
  await orderEvent(db, orderId, "change", `Owner changed: ${prev} → ${next}`, by);
}

export async function createOrder(
  db: Db,
  input: {
    companyId: number;
    customerId: number;
    incoterm: Incoterm;
    destination?: string;
    shipBy?: string;
    coordinator?: string;
    notes?: string;
    source?: "erp" | "agent" | "portal";
    requestedItems?: (typeof orders.$inferInsert)["requestedItems"];
    ownerId?: number | null;
    requiredDelivery?: string;
    by: string;
  },
) {
  // Staff key orders with the customer in front of them; enquiries from the agent or portal may not know yet.
  if ((input.source ?? "erp") === "erp" && !input.requiredDelivery) throw new Error("Enter the required delivery date.");
  return db.transaction(async (tx) => {
    const customer = await tx.query.customers.findFirst({ where: eq(customers.id, input.customerId) });
    if (!customer) throw new Error("Customer not found.");
    const orderNo = await nextNumber(tx as unknown as Db, "order");
    const [o] = await tx
      .insert(orders)
      .values({
        companyId: input.companyId,
        orderNo,
        customerId: input.customerId,
        incoterm: input.incoterm,
        destination: input.destination,
        shipBy: input.shipBy || null,
        coordinator: input.coordinator,
        notes: input.notes,
        currency: customer.currency,
        source: input.source ?? "erp",
        requestedItems: input.requestedItems ?? null,
        ownerId: input.ownerId ?? customer.ownerId ?? null,
        requiredDelivery: input.requiredDelivery || null,
      })
      .returning();
    const t = tx as unknown as Db;
    await orderEvent(t, o.id, "status", input.source === "agent" ? "Enquiry taken by the voice agent" : "Enquiry created", input.by);
    await scheduleFollowUp(t, {
      customerId: o.customerId,
      orderId: o.id,
      inDays: 1,
      reason: "Price the enquiry and send the PI",
      owner: "sales",
      by: input.by,
    });
    return o;
  });
}

async function requireEditable(db: Db, orderId: number) {
  const o = await db.query.orders.findFirst({ where: eq(orders.id, orderId) });
  if (!o) throw new Error("Order not found.");
  if (!["enquiry", "confirmed"].includes(o.status)) {
    throw new Error("Lines can only change before the PI is issued.");
  }
  return o;
}

export async function addLine(
  db: Db,
  input: { orderId: number; blendId: number; packSizeId: number; units?: number; kg?: number; pricePerKg: number; machineId?: number | null; by: string },
) {
  const order = await requireEditable(db, input.orderId);
  if (input.machineId) await checkMachineFor(db, input.machineId, input.blendId);
  const blend = await db.query.blends.findFirst({ where: eq(blends.id, input.blendId) });
  if (!blend) throw new Error("Blend not found.");
  if (blend.status !== "approved") throw new Error(`Blend ${blend.code} is not approved by the taster yet.`);
  const pack = await db.query.packSizes.findFirst({ where: eq(packSizes.id, input.packSizeId) });
  if (!pack) throw new Error("Pack size not found.");
  if (pack.productType !== blend.productType) {
    throw new Error(`Pack ${pack.code} is for ${pack.productType}, but blend ${blend.code} is ${blend.productType}.`);
  }
  if (!(input.pricePerKg > 0)) throw new Error("Enter a price per kg above 0.");
  const units = input.units && input.units > 0 ? Math.floor(input.units) : input.kg ? unitsForKg(input.kg, pack.netKg) : 0;
  if (units <= 0) throw new Error("Enter units or kg.");
  const kg = kgForUnits(units, pack.netKg);
  const costing = await priceLine(db, {
    blendId: blend.id,
    kg,
    pack,
    incoterm: order.incoterm as Incoterm,
    pricePerKg: input.pricePerKg,
  });
  const [line] = await db
    .insert(orderLines)
    .values({ orderId: order.id, blendId: blend.id, packSizeId: pack.id, units, kg, pricePerKg: input.pricePerKg, machineId: input.machineId ?? null, costing })
    .returning();
  await orderEvent(db, order.id, "note", `Line added: ${units} x ${pack.code} of ${blend.code} (${kg} kg) at ${input.pricePerKg}/kg`, input.by);
  return line;
}

async function priceLine(
  db: Db,
  p: { blendId: number; kg: number; pack: typeof packSizes.$inferSelect; incoterm: Incoterm; pricePerKg: number },
) {
  const settings = await getSetting(db, "cost");
  const blendCost = await costBlendById(db, p.blendId, p.kg);
  const line = costLine({
    blendCostPerKg: blendCost.costPerKg,
    packCostPerUnit: p.pack.costPerUnit,
    packNetKg: p.pack.netKg,
    incoterm: p.incoterm,
    pricePerKg: p.pricePerKg,
    settings,
  });
  return { ...line, blendHasShortfall: blendCost.hasShortfall, blendUsesEstimates: blendCost.usesEstimates };
}

export async function removeLine(db: Db, orderId: number, lineId: number, by: string) {
  await requireEditable(db, orderId);
  await db.delete(orderLines).where(and(eq(orderLines.id, lineId), eq(orderLines.orderId, orderId)));
  await orderEvent(db, orderId, "note", `Line ${lineId} removed`, by);
}

export async function getOrder(db: Db, id: number) {
  const o = await db.query.orders.findFirst({ where: eq(orders.id, id) });
  if (!o) return null;
  const customer = (await db.query.customers.findFirst({ where: eq(customers.id, o.customerId) }))!;
  const lines = await db
    .select({ line: orderLines, blend: blends, pack: packSizes })
    .from(orderLines)
    .innerJoin(blends, eq(orderLines.blendId, blends.id))
    .innerJoin(packSizes, eq(orderLines.packSizeId, packSizes.id))
    .where(eq(orderLines.orderId, id))
    .orderBy(orderLines.id);
  const lineIds = lines.map((l) => l.line.id);
  const allocations = lineIds.length
    ? await db
        .select({ a: orderAllocations, lot: lots })
        .from(orderAllocations)
        .innerJoin(lots, eq(orderAllocations.lotId, lots.id))
        .where(inArray(orderAllocations.orderLineId, lineIds))
    : [];
  const events = await db.select().from(orderEvents).where(eq(orderEvents.orderId, id)).orderBy(desc(orderEvents.id));
  const pis = await db.select().from(proformaInvoices).where(eq(proformaInvoices.orderId, id)).orderBy(desc(proformaInvoices.id));
  const totalKg = round3(lines.reduce((s, l) => s + l.line.kg, 0));
  const totalValue = round2(lines.reduce((s, l) => s + l.line.kg * l.line.pricePerKg, 0));
  return { order: o, customer, lines, allocations, events, pis, totalKg, totalValue };
}

export async function listOrders(db: Db, opts: { openOnly?: boolean } = {}) {
  const rows = await db
    .select({
      order: orders,
      customer: customers,
      kg: sql<number>`coalesce((select sum(kg) from order_lines where order_id = ${orders.id}),0)::float`,
      value: sql<number>`coalesce((select sum(kg * price_per_kg) from order_lines where order_id = ${orders.id}),0)::float`,
      lastEvent: sql<string | null>`(select message from order_events where order_id = ${orders.id} order by id desc limit 1)`,
    })
    .from(orders)
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .orderBy(orders.shipBy, orders.id);
  return opts.openOnly ? rows.filter((r) => !["closed", "cancelled"].includes(r.order.status)) : rows;
}

/** Re-prices every line at today's stock and settings, then runs the PI rules. */
export async function piCheck(db: Db, orderId: number) {
  const d = await getOrder(db, orderId);
  if (!d) throw new Error("Order not found.");
  const settings = await getSetting(db, "cost");
  const priced = [];
  for (const l of d.lines) {
    const c = await priceLine(db, {
      blendId: l.blend.id,
      kg: l.line.kg,
      pack: l.pack,
      incoterm: d.order.incoterm as Incoterm,
      pricePerKg: l.line.pricePerKg,
    });
    priced.push({ lineId: l.line.id, ...c, value: round2(l.line.kg * l.line.pricePerKg) });
  }
  const check = checkPi(priced, d.customer, settings.minMarginPct);
  return { ...check, lines: priced, total: round2(priced.reduce((s, l) => s + l.value, 0)) };
}

export async function issuePi(
  db: Db,
  input: { orderId: number; by: string; canOverride: boolean; overrideReason?: string },
) {
  const d = await getOrder(db, input.orderId);
  if (!d) throw new Error("Order not found.");
  if (!["enquiry", "confirmed"].includes(d.order.status)) throw new Error("A PI has already been issued for this order.");
  const check = await piCheck(db, input.orderId);
  if (d.lines.length === 0) throw new Error("The order has no lines.");
  const reason = input.overrideReason?.trim();
  if (!check.canIssue) {
    if (!input.canOverride) throw new Error(`PI blocked: ${check.blockers.join(" ")} A director can override.`);
    if (!reason || reason.length < 10) throw new Error("Give a reason of at least 10 characters to override.");
  }
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const piNo = await nextNumber(t, "pi");
    const [pi] = await tx
      .insert(proformaInvoices)
      .values({
        orderId: input.orderId,
        piNo,
        total: check.total,
        currency: d.order.currency,
        issuedBy: input.by,
        overrideReason: check.canIssue ? null : reason,
        overrideBy: check.canIssue ? null : input.by,
        blockers: check.blockers,
      })
      .returning();
    for (const l of check.lines) {
      const { lineId, value: _v, ...costing } = l;
      await tx.update(orderLines).set({ costing }).where(eq(orderLines.id, lineId));
    }
    await tx.update(orders).set({ status: "pi_issued" }).where(eq(orders.id, input.orderId));
    await tx
      .update(followUps)
      .set({ status: "done", outcome: `PI ${piNo} issued`, doneBy: input.by, doneAt: new Date() })
      .where(and(eq(followUps.orderId, input.orderId), eq(followUps.status, "open")));
    await scheduleFollowUp(t, {
      customerId: d.order.customerId,
      orderId: input.orderId,
      inDays: 3,
      reason: `Confirm the customer accepts PI ${piNo} and the payment terms`,
      owner: "agent",
      by: input.by,
    });
    await orderEvent(
      t,
      input.orderId,
      "pi",
      check.canIssue ? `PI ${piNo} issued` : `PI ${piNo} issued with director override: ${reason}`,
      input.by,
    );
    return pi;
  });
}

/**
 * Allocates stock for every line, oldest QC-passed lot first, and takes it out
 * of the lots. All or nothing: if any component is short, nothing is allocated
 * and the shortfall is reported.
 */
export async function allocateOrder(db: Db, orderId: number, by: string) {
  const d = await getOrder(db, orderId);
  if (!d) throw new Error("Order not found.");
  if (d.order.status !== "pi_issued") throw new Error("Allocate stock after the PI is issued.");
  if (d.allocations.length) throw new Error("Stock is already allocated. Release it first.");

  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const shortages: string[] = [];
    const planned: { lineId: number; lotId: number; kg: number; costPerKg: number }[] = [];
    // Lots are read once and decremented in memory, so two lines can't take the same kg.
    const pool = new Map<number, ReturnType<typeof toFifoLot>[]>();
    for (const l of d.lines) {
      const comps = await tx.select().from(blendComponents).where(eq(blendComponents.blendId, l.blend.id));
      for (const c of comps) {
        if (!pool.has(c.standardId)) {
          const rows = await tx
            .select()
            .from(lots)
            .where(and(eq(lots.standardId, c.standardId), sql`${lots.remainingKg} > 0`))
            .for("update");
          pool.set(c.standardId, rows.map(toFifoLot));
        }
        const lotsFor = pool.get(c.standardId)!;
        const need = round3((l.line.kg * c.percent) / 100);
        const res = allocateFifo(lotsFor, need);
        if (res.shortfallKg > 0) {
          shortages.push(`${l.blend.code}: short ${res.shortfallKg} kg of standard ${c.standardId}`);
          continue;
        }
        for (const a of res.allocations) {
          planned.push({ lineId: l.line.id, ...a });
          const lot = lotsFor.find((x) => x.id === a.lotId)!;
          lot.remainingKg = round3(lot.remainingKg - a.kg);
        }
      }
    }
    if (shortages.length) throw new Error(`Not enough QC-passed stock. ${shortages.join("; ")}.`);
    for (const p of planned) {
      await tx.insert(orderAllocations).values({ orderLineId: p.lineId, lotId: p.lotId, kg: p.kg, costPerKg: p.costPerKg });
      await tx
        .update(lots)
        .set({ remainingKg: sql`${lots.remainingKg} - ${p.kg}` })
        .where(eq(lots.id, p.lotId));
      await tx.insert(stockMovements).values({ lotId: p.lotId, kind: "issue", kg: -p.kg, orderId, by, reason: d.order.orderNo });
    }
    for (const lotId of new Set(planned.map((p) => p.lotId))) await pickFromPallets(tx, lotId, by, `Issued to ${d.order.orderNo}`);
    await tx.update(orders).set({ status: "allocated" }).where(eq(orders.id, orderId));
    const totalKg = round3(planned.reduce((s, p) => s + p.kg, 0));
    await orderEvent(t, orderId, "allocation", `Allocated ${totalKg} kg from ${new Set(planned.map((p) => p.lotId)).size} lots (FIFO)`, by);
    return planned;
  });
}

export async function releaseAllocation(db: Db, orderId: number, by: string) {
  const d = await getOrder(db, orderId);
  if (!d) throw new Error("Order not found.");
  if (d.order.status !== "allocated") throw new Error("Only an order in 'stock allocated' can release stock.");
  await db.transaction(async (tx) => {
    for (const { a } of d.allocations) {
      await tx
        .update(lots)
        .set({ remainingKg: sql`${lots.remainingKg} + ${a.kg}` })
        .where(eq(lots.id, a.lotId));
      await tx.insert(stockMovements).values({ lotId: a.lotId, kind: "release", kg: a.kg, orderId, by, reason: d.order.orderNo });
      await tx.delete(orderAllocations).where(eq(orderAllocations.id, a.id));
    }
    // Tea back from the order goes back on the racks; a full warehouse leaves it to put away.
    for (const lotId of new Set(d.allocations.map(({ a }) => a.lotId))) await tryPutAwayLot(tx, lotId, by);
    await tx.update(orders).set({ status: "pi_issued" }).where(eq(orders.id, orderId));
  });
  await orderEvent(db, orderId, "allocation", "Allocation released back to stock", by);
}

export async function setStatus(db: Db, orderId: number, next: OrderStatus, by: string) {
  const o = await db.query.orders.findFirst({ where: eq(orders.id, orderId) });
  if (!o) throw new Error("Order not found.");
  if (!allowedNext(o.status as OrderStatus).includes(next)) {
    throw new Error(`Can't move from ${STATUS_LABELS[o.status as OrderStatus]} to ${STATUS_LABELS[next]}.`);
  }
  if (next === "cancelled" && o.status === "allocated") await releaseAllocation(db, orderId, by);
  await db.update(orders).set({ status: next }).where(eq(orders.id, orderId));
  await orderEvent(db, orderId, "status", `Status: ${STATUS_LABELS[next]}`, by);
  if (next === "cancelled" || next === "closed") await closeOrderFollowUps(db, orderId, `Order ${next}`, by);
  if (next === "shipped") {
    await scheduleFollowUp(db, {
      customerId: o.customerId,
      orderId,
      inDays: 7,
      reason: "Check the documents reached the customer and the shipment is on track",
      owner: "agent",
      by,
    });
  }
}

export async function addNote(db: Db, orderId: number, message: string, by: string) {
  if (!message.trim()) throw new Error("Write a note first.");
  await orderEvent(db, orderId, "note", message.trim(), by);
}
