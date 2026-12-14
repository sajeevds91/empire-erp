import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { bills, packBom, packagingItems, poLines, purchaseOrders, suppliers } from "@/db/schema";
import { round2, round3 } from "@/domain/money";
import { nextNumber } from "./settings";

export const PACKAGING_KINDS = [
  "sack",
  "filter_paper",
  "string",
  "tag",
  "envelope",
  "inner_carton",
  "master_carton",
  "overwrap_film",
  "label",
] as const;

export const SUPPLIER_KINDS = ["broker", "packaging", "forwarder", "transport", "other"] as const;

/* ---------- suppliers ---------- */

export async function listSuppliers(db: Db, kind?: string) {
  return db.select().from(suppliers).where(kind ? eq(suppliers.kind, kind) : undefined).orderBy(suppliers.name);
}

export async function saveSupplier(db: Db, input: Omit<typeof suppliers.$inferInsert, "id" | "createdAt"> & { id?: number }) {
  const { id, ...values } = input;
  if (!values.code || !values.name) throw new Error("Give the supplier a code and a name.");
  if (id) {
    await db.update(suppliers).set(values).where(eq(suppliers.id, id));
    return id;
  }
  const [s] = await db.insert(suppliers).values(values).returning();
  return s.id;
}

/* ---------- packaging stock and bill of materials ---------- */

export async function listPackaging(db: Db) {
  const rows = await db
    .select({ item: packagingItems, supplier: suppliers })
    .from(packagingItems)
    .leftJoin(suppliers, eq(packagingItems.supplierId, suppliers.id))
    .orderBy(packagingItems.kind, packagingItems.code);
  return rows.map((r) => ({ ...r, low: r.item.onHand <= r.item.reorderLevel }));
}

export async function savePackagingItem(db: Db, input: Omit<typeof packagingItems.$inferInsert, "id"> & { id?: number }) {
  const { id, ...values } = input;
  if (!values.code || !values.name) throw new Error("Give the item a code and a name.");
  if (id) {
    await db.update(packagingItems).set(values).where(eq(packagingItems.id, id));
    return id;
  }
  const [i] = await db.insert(packagingItems).values(values).returning();
  return i.id;
}

export async function setBomLine(db: Db, packSizeId: number, itemId: number, qtyPerUnit: number) {
  if (qtyPerUnit <= 0) {
    await db.delete(packBom).where(and(eq(packBom.packSizeId, packSizeId), eq(packBom.itemId, itemId)));
    return;
  }
  await db
    .insert(packBom)
    .values({ packSizeId, itemId, qtyPerUnit })
    .onConflictDoUpdate({ target: [packBom.packSizeId, packBom.itemId], set: { qtyPerUnit } });
}

export async function bomFor(db: Db, packSizeId: number) {
  return db
    .select({ bom: packBom, item: packagingItems })
    .from(packBom)
    .innerJoin(packagingItems, eq(packBom.itemId, packagingItems.id))
    .where(eq(packBom.packSizeId, packSizeId))
    .orderBy(packagingItems.kind);
}

export async function allBoms(db: Db) {
  return db.select({ bom: packBom, item: packagingItems }).from(packBom).innerJoin(packagingItems, eq(packBom.itemId, packagingItems.id));
}

/** Packaging needed to pack `units` of a pack size, against stock on hand. */
export async function materialsNeeded(db: Db, packSizeId: number, units: number) {
  const bom = await bomFor(db, packSizeId);
  return bom.map(({ bom: b, item }) => {
    const need = round3(b.qtyPerUnit * units);
    return { itemId: item.id, code: item.code, name: item.name, unit: item.unit, need, onHand: item.onHand, short: round3(Math.max(0, need - item.onHand)) };
  });
}

/** Takes the packaging for a shop order out of stock. All or nothing. */
export async function consumeMaterials(db: Db, packSizeId: number, units: number) {
  const needs = await materialsNeeded(db, packSizeId, units);
  const short = needs.filter((n) => n.short > 0);
  if (short.length) throw new Error(`Packaging short: ${short.map((s) => `${s.name} ${s.short} ${s.unit}`).join(", ")}.`);
  await db.transaction(async (tx) => {
    for (const n of needs) {
      await tx.update(packagingItems).set({ onHand: sql`${packagingItems.onHand} - ${n.need}` }).where(eq(packagingItems.id, n.itemId));
    }
  });
  return needs;
}

/* ---------- purchase orders ---------- */

export async function createPo(
  db: Db,
  input: { supplierId: number; expectedOn?: string; notes?: string; lines: { itemId: number; qty: number; unitCost: number }[]; by: string },
) {
  const lines = input.lines.filter((l) => l.qty > 0);
  if (!lines.length) throw new Error("Add at least one line with a quantity.");
  return db.transaction(async (tx) => {
    const poNo = await nextNumber(tx as unknown as Db, "po");
    const [po] = await tx
      .insert(purchaseOrders)
      .values({ poNo, supplierId: input.supplierId, expectedOn: input.expectedOn ?? null, notes: input.notes ?? null, createdBy: input.by })
      .returning();
    await tx.insert(poLines).values(lines.map((l) => ({ poId: po.id, ...l })));
    return po;
  });
}

export async function markPoOrdered(db: Db, id: number, orderedOn: string) {
  const po = await db.query.purchaseOrders.findFirst({ where: eq(purchaseOrders.id, id) });
  if (!po) throw new Error("Purchase order not found.");
  if (po.status !== "draft") throw new Error("Only a draft purchase order can be sent.");
  await db.update(purchaseOrders).set({ status: "ordered", orderedOn }).where(eq(purchaseOrders.id, id));
}

export const NEED_PHOTO = "Add a photo of the goods to receive this line.";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Po = typeof purchaseOrders.$inferSelect;

async function orderedPo(db: Db | Tx, id: number) {
  const po = await db.query.purchaseOrders.findFirst({ where: eq(purchaseOrders.id, id) });
  if (!po) throw new Error("Purchase order not found.");
  if (po.status !== "ordered") throw new Error(po.status === "received" ? "This purchase order is already received." : "Send the purchase order before receiving it.");
  return po;
}

/** Closes a PO once every line is in, and books the draft supplier bill for what was received. */
async function closeIfComplete(tx: Tx, po: Po, on: string) {
  const lines = await tx.select().from(poLines).where(eq(poLines.poId, po.id));
  if (lines.some((l) => l.receivedQty === null)) return false;
  // Only the receipt that moves the PO from ordered to received books its bill.
  const [closed] = await tx
    .update(purchaseOrders)
    .set({ status: "received", receivedOn: on })
    .where(and(eq(purchaseOrders.id, po.id), eq(purchaseOrders.status, "ordered")))
    .returning({ id: purchaseOrders.id });
  if (!closed) return false;
  await tx.insert(bills).values({
    billNo: po.poNo,
    supplierId: po.supplierId,
    kind: "packaging",
    issuedOn: on,
    dueOn: on,
    currency: po.currency,
    amount: round2(lines.reduce((s, l) => s + (l.receivedQty ?? 0) * l.unitCost, 0)),
    poId: po.id,
  });
  return true;
}

async function bookLine(tx: Tx, line: typeof poLines.$inferSelect, input: { qty: number; photoKey: string; on: string; by: string }) {
  // Claim the line first: a second click that raced past the checks finds it taken.
  const [claimed] = await tx
    .update(poLines)
    .set({ receivedQty: round3(input.qty), receivedOn: input.on, receivedBy: input.by, photoKey: input.photoKey })
    .where(and(eq(poLines.id, line.id), isNull(poLines.receivedQty)))
    .returning({ id: poLines.id });
  if (!claimed) throw new Error("This line is already received.");
  await tx
    .update(packagingItems)
    .set({ onHand: sql`${packagingItems.onHand} + ${input.qty}`, unitCost: line.unitCost })
    .where(eq(packagingItems.id, line.itemId));
}

/**
 * Receives one PO line: what came in, with a photo of the goods. The qty goes
 * into packaging stock; the last line in closes the PO and books its bill.
 */
export async function receivePoLine(db: Db, lineId: number, input: { qty: number; photoKey: string | null | undefined; on: string; by: string }) {
  const line = await db.query.poLines.findFirst({ where: eq(poLines.id, lineId) });
  if (!line) throw new Error("Purchase order line not found.");
  const po = await orderedPo(db, line.poId);
  if (line.receivedQty !== null) throw new Error("This line is already received.");
  if (!input.photoKey?.trim()) throw new Error(NEED_PHOTO);
  if (!(input.qty > 0)) throw new Error("Enter the quantity received, more than 0.");
  return db.transaction(async (tx) => {
    await bookLine(tx, line, { qty: input.qty, photoKey: input.photoKey!.trim(), on: input.on, by: input.by });
    return closeIfComplete(tx, po, input.on);
  });
}

/**
 * Receives every outstanding line in full. Each line needs a photo: one it
 * already has, or one from photoFor. Any line without one stops the whole receipt.
 */
export async function receivePo(db: Db, id: number, receivedOn: string, opts: { photoFor?: (lineId: number, itemId: number) => string | null | undefined; by?: string } = {}) {
  const po = await orderedPo(db, id);
  const lines = (await db.select().from(poLines).where(eq(poLines.poId, id))).filter((l) => l.receivedQty === null);
  const withPhotos = lines.map((l) => ({ l, photo: (l.photoKey ?? opts.photoFor?.(l.id, l.itemId) ?? "").trim() }));
  if (withPhotos.some((x) => !x.photo)) throw new Error(NEED_PHOTO);
  await db.transaction(async (tx) => {
    for (const { l, photo } of withPhotos) await bookLine(tx, l, { qty: l.qty, photoKey: photo, on: receivedOn, by: opts.by ?? "system" });
    await closeIfComplete(tx, po, receivedOn);
  });
}

/** The reference picture deliveries of an item are checked against. */
export async function setItemPhoto(db: Db, itemId: number, key: string) {
  const [u] = await db.update(packagingItems).set({ photoKey: key }).where(eq(packagingItems.id, itemId)).returning({ id: packagingItems.id });
  if (!u) throw new Error("Packaging item not found.");
}

export async function listPos(db: Db) {
  const pos = await db
    .select({ po: purchaseOrders, supplier: suppliers })
    .from(purchaseOrders)
    .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
    .orderBy(desc(purchaseOrders.id));
  const ids = pos.map((p) => p.po.id);
  const lines = ids.length
    ? await db
        .select({ line: poLines, item: packagingItems })
        .from(poLines)
        .innerJoin(packagingItems, eq(poLines.itemId, packagingItems.id))
        .where(inArray(poLines.poId, ids))
        .orderBy(asc(poLines.id))
    : [];
  return pos.map((p) => {
    const ls = lines.filter((l) => l.line.poId === p.po.id);
    return { ...p, lines: ls, total: round2(ls.reduce((s, l) => s + l.line.qty * l.line.unitCost, 0)) };
  });
}
