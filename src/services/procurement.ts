import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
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

/** Receiving adds every line to packaging stock and books a draft supplier bill. */
export async function receivePo(db: Db, id: number, receivedOn: string) {
  const po = await db.query.purchaseOrders.findFirst({ where: eq(purchaseOrders.id, id) });
  if (!po) throw new Error("Purchase order not found.");
  if (po.status !== "ordered") throw new Error(po.status === "received" ? "This purchase order is already received." : "Send the purchase order before receiving it.");
  const lines = await db.select().from(poLines).where(eq(poLines.poId, id));
  await db.transaction(async (tx) => {
    for (const l of lines) {
      await tx
        .update(packagingItems)
        .set({ onHand: sql`${packagingItems.onHand} + ${l.qty}`, unitCost: l.unitCost })
        .where(eq(packagingItems.id, l.itemId));
    }
    await tx.update(purchaseOrders).set({ status: "received", receivedOn }).where(eq(purchaseOrders.id, id));
    await tx.insert(bills).values({
      billNo: po.poNo,
      supplierId: po.supplierId,
      kind: "packaging",
      issuedOn: receivedOn,
      dueOn: receivedOn,
      currency: po.currency,
      amount: round2(lines.reduce((s, l) => s + l.qty * l.unitCost, 0)),
      poId: po.id,
    });
  });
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
