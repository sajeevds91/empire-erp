import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { lots, orders, shopOrders } from "@/db/schema";
import { recipeStandards, splitBySources } from "@/domain/balancers";
import { seedDemo } from "@/demo/seed";
import { createBlendBalance, listBalancers, stockByStandard } from "@/services/stock";

describe("splitting a balancer over its sources", () => {
  it("100 kg over three equal sources sums exactly, the remainder on the largest", () => {
    const r = splitBySources(
      [
        { lotId: 1, standardId: 1, kg: 50 },
        { lotId: 2, standardId: 2, kg: 50 },
        { lotId: 3, standardId: 3, kg: 50 },
      ],
      100,
    );
    expect(r.map((x) => x.kg)).toEqual([33.334, 33.333, 33.333]);
    expect(r.reduce((s, x) => s + x.kg, 0)).toBeCloseTo(100, 9);
  });
  it("splits in proportion and puts the rounding on the biggest source", () => {
    const r = splitBySources(
      [
        { lotId: 1, standardId: 1, kg: 10 },
        { lotId: 2, standardId: 2, kg: 20 },
        { lotId: 3, standardId: 1, kg: 70 },
      ],
      7,
    );
    expect(r.map((x) => x.kg)).toEqual([0.7, 1.4, 4.9]);
  });
  it("returns nothing for no sources or no kg", () => {
    expect(splitBySources([], 10)).toEqual([]);
    expect(splitBySources([{ lotId: 1, standardId: 1, kg: 5 }], 0)).toEqual([]);
  });
});

describe("recipe standards", () => {
  it("turns percentages into kg of each standard", () => {
    expect(recipeStandards([{ standardId: 1, percent: 60 }, { standardId: 2, percent: 40 }], 500)).toEqual([
      { standardId: 1, kg: 300 },
      { standardId: 2, kg: 200 },
    ]);
  });
});

describe("blend balancers and stock by standard", () => {
  let db: Db;
  let closedId: number;
  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, "2026-12-05");
    closedId = (await db.select().from(orders)).find((o) => o.status === "closed")!.id;
  }, 180_000);

  it("refuses zero kg and more kg than the order packed", async () => {
    const packed = (await db.select().from(shopOrders).where(eq(shopOrders.orderId, closedId))).reduce((s, x) => s + (x.kgOut ?? 0), 0);
    expect(packed).toBeGreaterThan(0);
    const base = { orderId: closedId, by: "t", today: "2026-12-05" };
    await expect(createBlendBalance(db, { ...base, kg: 0 })).rejects.toThrow("Enter the kg kept back, more than 0.");
    await expect(createBlendBalance(db, { ...base, kg: packed + 1 })).rejects.toThrow(/more than the order packed/);
  });

  it("keeps a balancer back from an order with its sources and weighted cost", async () => {
    const b = await createBlendBalance(db, { orderId: closedId, kg: 120, location: "Bay 4", by: "t", today: "2026-12-05" });
    const order = (await db.select().from(orders).where(eq(orders.id, closedId)))[0];
    expect(b.code).toBe(`BB-${order.orderNo}`);
    expect(b.kg).toBe(120);
    expect(b.remainingKg).toBe(120);
    expect(b.costPerKg).toBeGreaterThan(0);
    const [listed] = (await listBalancers(db)).filter((x) => x.balance.id === b.id);
    expect(listed.sources.reduce((s, x) => s + x.kg, 0)).toBeCloseTo(120, 6);
    expect(listed.sources.every((s) => s.lot && s.lot.saleNo !== undefined)).toBe(true);
    expect(listed.recipe.length).toBeGreaterThan(0);
    expect(listed.blend.code).toBeTruthy();
  });

  it("the same order can't get a second balancer", async () => {
    await expect(createBlendBalance(db, { orderId: closedId, kg: 10, by: "t", today: "2026-12-05" })).rejects.toThrow(/already has a balancer/);
  });

  it("stock by standard totals match the kg left in the lots", async () => {
    const groups = await stockByStandard(db, "2026-12-05");
    const all = await db.select().from(lots);
    const left = all.filter((l) => l.remainingKg > 0).reduce((s, l) => s + l.remainingKg, 0);
    expect(groups.reduce((s, g) => s + g.kg, 0)).toBeCloseTo(left, 3);
    for (const g of groups) expect(g.lots.reduce((s, l) => s + l.kg, 0)).toBeCloseTo(g.kg, 3);
    expect(groups.some((g) => g.balancers.length > 0)).toBe(true);
    const anyLot = groups.flatMap((g) => g.lots)[0];
    expect(anyLot.ageDays).toBeGreaterThanOrEqual(0);
  });
});
