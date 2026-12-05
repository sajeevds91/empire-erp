import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { lots, qcRecords, stockMovements, teaStandards } from "@/db/schema";
import type { FifoLot } from "@/domain/fifo";
import { olderLotsSkipped } from "@/domain/fifo";

export type Lot = typeof lots.$inferSelect;

export const toFifoLot = (l: Lot): FifoLot => ({
  id: l.id,
  acquiredOn: l.saleDate,
  remainingKg: l.remainingKg,
  costPerKg: l.costPerKg,
  available: l.qcStatus === "passed",
});

export async function listLots(db: Db, opts: { inStockOnly?: boolean; standardId?: number } = {}) {
  const where = [];
  if (opts.inStockOnly) where.push(gt(lots.remainingKg, 0));
  if (opts.standardId) where.push(eq(lots.standardId, opts.standardId));
  return db
    .select({ lot: lots, standard: teaStandards })
    .from(lots)
    .leftJoin(teaStandards, eq(lots.standardId, teaStandards.id))
    .where(where.length ? and(...where) : undefined)
    .orderBy(asc(lots.saleDate), asc(lots.id));
}

/** In-stock lots grouped by standard, in FIFO form, for costing and allocation. */
export async function fifoLotsByStandard(db: Db, standardIds: number[]) {
  const map = new Map<number, FifoLot[]>();
  if (standardIds.length === 0) return map;
  const rows = await db
    .select()
    .from(lots)
    .where(and(inArray(lots.standardId, standardIds), gt(lots.remainingKg, 0)));
  for (const r of rows) {
    const list = map.get(r.standardId!) ?? [];
    list.push(toFifoLot(r));
    map.set(r.standardId!, list);
  }
  return map;
}

export async function recordQc(
  db: Db,
  input: { lotId: number; result: "passed" | "failed" | "hold"; moisturePct?: number; notes?: string; by: string },
) {
  await db.transaction(async (tx) => {
    await tx.insert(qcRecords).values(input);
    await tx.update(lots).set({ qcStatus: input.result }).where(eq(lots.id, input.lotId));
  });
}

export async function assignStandard(db: Db, lotId: number, standardId: number | null) {
  await db.update(lots).set({ standardId }).where(eq(lots.id, lotId));
}

export async function stockSummary(db: Db) {
  return db
    .select({
      standardId: teaStandards.id,
      code: teaStandards.code,
      name: teaStandards.name,
      lots: sql<number>`count(${lots.id})::int`,
      kg: sql<number>`coalesce(sum(${lots.remainingKg}),0)::float`,
      value: sql<number>`coalesce(sum(${lots.remainingKg} * ${lots.costPerKg}),0)::float`,
      oldest: sql<string | null>`min(${lots.saleDate})`,
    })
    .from(teaStandards)
    .leftJoin(lots, and(eq(lots.standardId, teaStandards.id), gt(lots.remainingKg, 0)))
    .groupBy(teaStandards.id)
    .orderBy(teaStandards.code);
}

/** Manual pick check: which older lots of the same standard would be skipped. */
export async function fifoPickCheck(db: Db, lotId: number) {
  const lot = await db.query.lots.findFirst({ where: eq(lots.id, lotId) });
  if (!lot?.standardId) return [];
  const same = await db
    .select()
    .from(lots)
    .where(and(eq(lots.standardId, lot.standardId), gt(lots.remainingKg, 0)));
  return olderLotsSkipped(same.map(toFifoLot), lotId);
}

export async function lotMovements(db: Db, lotId: number) {
  return db.select().from(stockMovements).where(eq(stockMovements.lotId, lotId)).orderBy(stockMovements.id);
}
