import { desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { auctionPrices, blendComponents, blends, teaStandards } from "@/db/schema";
import { checkRecipe, costBlend, type BlendComponentInput } from "@/domain/blend";
import { fifoLotsByStandard } from "./lots";

export async function listBlends(db: Db) {
  return db.select().from(blends).orderBy(blends.code);
}

export async function getBlend(db: Db, id: number) {
  const blend = await db.query.blends.findFirst({ where: eq(blends.id, id) });
  if (!blend) return null;
  const components = await db
    .select({ c: blendComponents, s: teaStandards })
    .from(blendComponents)
    .innerJoin(teaStandards, eq(blendComponents.standardId, teaStandards.id))
    .where(eq(blendComponents.blendId, id));
  return { blend, components };
}

export async function saveBlend(
  db: Db,
  input: { id?: number; code: string; name: string; productType: "bulk" | "teabag"; components: BlendComponentInput[] },
) {
  const check = checkRecipe(input.components);
  if (!check.ok) throw new Error(check.errors.join(" "));
  return db.transaction(async (tx) => {
    let id = input.id;
    if (id) {
      const current = await tx.query.blends.findFirst({ where: eq(blends.id, id) });
      if (!current) throw new Error("Blend not found.");
      // Any recipe change needs the taster again.
      await tx
        .update(blends)
        .set({
          code: input.code,
          name: input.name,
          productType: input.productType,
          version: current.version + 1,
          status: "draft",
          approvedBy: null,
          approvedAt: null,
        })
        .where(eq(blends.id, id));
      await tx.delete(blendComponents).where(eq(blendComponents.blendId, id));
    } else {
      const [b] = await tx
        .insert(blends)
        .values({ code: input.code, name: input.name, productType: input.productType })
        .returning();
      id = b.id;
    }
    await tx.insert(blendComponents).values(input.components.map((c) => ({ blendId: id!, ...c })));
    return id!;
  });
}

export async function submitBlend(db: Db, id: number) {
  await db.update(blends).set({ status: "pending_approval" }).where(eq(blends.id, id));
}

/** Tea-taster decision. Only approved blends can go on an order. */
export async function decideBlend(db: Db, id: number, approve: boolean, by: string, notes?: string) {
  const b = await db.query.blends.findFirst({ where: eq(blends.id, id) });
  if (!b) throw new Error("Blend not found.");
  if (b.status !== "pending_approval") throw new Error("Only a blend waiting for approval can be decided.");
  await db
    .update(blends)
    .set({
      status: approve ? "approved" : "rejected",
      tasterNotes: notes ?? null,
      approvedBy: approve ? by : null,
      approvedAt: approve ? new Date() : null,
    })
    .where(eq(blends.id, id));
}

/** Latest auction price per standard is used for any kg we don't hold. */
async function estimates(db: Db, standardIds: number[]) {
  const map = new Map<number, number>();
  if (!standardIds.length) return map;
  const stds = await db.select().from(teaStandards).where(inArray(teaStandards.id, standardIds));
  for (const s of stds) {
    if (s.estimatePerKg) map.set(s.id, s.estimatePerKg);
    else if (s.grade) {
      const [p] = await db
        .select()
        .from(auctionPrices)
        .where(eq(auctionPrices.grade, s.grade))
        .orderBy(desc(auctionPrices.saleDate))
        .limit(1);
      if (p?.pricePerKg) map.set(s.id, p.pricePerKg);
    }
  }
  return map;
}

export async function costBlendById(db: Db, blendId: number, kg: number) {
  const comps = await db.select().from(blendComponents).where(eq(blendComponents.blendId, blendId));
  const ids = comps.map((c) => c.standardId);
  const lotsBy = await fifoLotsByStandard(db, ids);
  return costBlend(
    comps.map((c) => ({ standardId: c.standardId, percent: c.percent })),
    kg,
    lotsBy,
    await estimates(db, ids),
  );
}

export async function listStandards(db: Db) {
  return db.select().from(teaStandards).orderBy(teaStandards.code);
}
