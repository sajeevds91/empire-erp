import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { lots, orders, stockMovements, teaStandards } from "@/db/schema";
import { seedDemo } from "@/demo/seed";
import { SAMPLE_EVENTS, samplePrices, yearOverlay } from "@/domain/tea-prices";
import { fifoLotsByStandard } from "@/services/lots";
import { decidePurchase, pendingPurchases, requestPurchase } from "@/services/buying";
import { can } from "@/lib/session-token";
import { pathAllowed, roleHome } from "@/lib/role-paths";

const TODAY = "2026-12-05";

describe("sample auction prices", () => {
  it("gives four years of weekly prices per standard, the same on every load", () => {
    const p = samplePrices({ code: "BP1-A", estimatePerKg: 3.2 }, TODAY);
    expect(p.length).toBe(209);
    expect(p.at(-1)!.date <= TODAY).toBe(true);
    expect(p[0].date < "2023-01-01").toBe(true);
    for (const x of p) expect(x.pricePerKg).toBeGreaterThan(0.8);
    expect(samplePrices({ code: "BP1-A", estimatePerKg: 3.2 }, TODAY)).toEqual(p);
    expect(samplePrices({ code: "PF1-B", estimatePerKg: 3.2 }, TODAY)).not.toEqual(p);
    // Centred near the standard's estimate.
    const avg = p.reduce((s, x) => s + x.pricePerKg, 0) / p.length;
    expect(avg).toBeGreaterThan(3.2 * 0.75);
    expect(avg).toBeLessThan(3.2 * 1.25);
  });

  it("overlays each year on the same 52 weeks", () => {
    const o = yearOverlay(samplePrices({ code: "BP1-A", estimatePerKg: 3.2 }, TODAY));
    expect(o.map((y) => y.year)).toEqual([2022, 2023, 2024, 2025, 2026]);
    for (const y of o) for (const pt of y.points) expect(pt.week).toBeGreaterThanOrEqual(1), expect(pt.week).toBeLessThanOrEqual(53);
    expect(o.find((y) => y.year === 2024)!.points.length).toBeGreaterThanOrEqual(52);
  });

  it("has weather, demand and shipping events, all marked as samples", () => {
    expect(new Set(SAMPLE_EVENTS.map((e) => e.kind))).toEqual(new Set(["weather", "demand", "shipping"]));
    for (const e of SAMPLE_EVENTS) expect(e.sample).toBe(true);
  });
});

describe("buying for an order or for stock", () => {
  let db: Db;
  let standardId: number;
  let orderId: number;
  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, TODAY);
    standardId = (await db.select().from(teaStandards))[0].id;
    orderId = (await db.select().from(orders)).find((o) => ["confirmed", "pi_issued", "allocated", "in_production"].includes(o.status))!.id;
  }, 180_000);

  const base = () => ({ standardId, saleNo: "2026/49", saleDate: "2026-12-01", broker: "Highland Brokers", brokerLot: String(Math.floor(Math.random() * 1e6)), garden: "Kiptenden", grade: "BP1", kg: 1200, pricePerKg: 3.1 });

  it("a buy for an order posts the lot straight away, at landed cost", async () => {
    const r = await requestPurchase(db, { ...base(), purpose: "order", orderId }, "buyer@x");
    expect(r.status).toBe("posted");
    const lot = (await db.query.lots.findFirst({ where: eq(lots.id, r.lotId!) }))!;
    expect(lot.remainingKg).toBe(1200);
    expect(lot.costPerKg).toBeGreaterThan(3.1);
    expect(lot.qcStatus).toBe("pending");
    const mv = await db.select().from(stockMovements).where(eq(stockMovements.lotId, lot.id));
    expect(mv).toMatchObject([{ kind: "receipt", kg: 1200 }]);
  });

  it("a buy for an order needs an open order", async () => {
    await expect(requestPurchase(db, { ...base(), purpose: "order" }, "b")).rejects.toThrow("Choose the order this tea is for.");
    const closed = (await db.select().from(orders)).find((o) => ["shipped", "closed"].includes(o.status))!;
    await expect(requestPurchase(db, { ...base(), purpose: "order", orderId: closed.id }, "b")).rejects.toThrow("That order is no longer open.");
    await expect(requestPurchase(db, { ...base(), purpose: "order", orderId, kg: 0 }, "b")).rejects.toThrow("Enter the kilos bought.");
  });

  it("a buy for stock posts nothing until a director approves it", async () => {
    const lotsBefore = (await db.select().from(lots)).length;
    const r = await requestPurchase(db, { ...base(), purpose: "stock" }, "buyer@x");
    expect(r.status).toBe("pending");
    expect(r.lotId).toBeNull();
    expect((await db.select().from(lots)).length).toBe(lotsBefore);
    expect((await pendingPurchases(db)).some((p) => p.req.id === r.id)).toBe(true);
  });

  it("rejection needs a reason and posts nothing", async () => {
    const lotsBefore = (await db.select().from(lots)).length;
    const r = await requestPurchase(db, { ...base(), purpose: "stock" }, "buyer@x");
    await expect(decidePurchase(db, r.id, false, "Director", "")).rejects.toThrow("Say why it is rejected.");
    const d = await decidePurchase(db, r.id, false, "Director", "Enough BP1 in stock");
    expect(d.status).toBe("rejected");
    expect((await db.select().from(lots)).length).toBe(lotsBefore);
    await expect(decidePurchase(db, r.id, true, "Director")).rejects.toThrow("Only a request waiting for approval can be decided.");
  });

  it("approval posts the lot, which costs FIFO by its sale date like any other lot", async () => {
    const r = await requestPurchase(db, { ...base(), purpose: "stock", saleDate: "2020-01-07", kg: 500, pricePerKg: 2.5 }, "buyer@x");
    const d = await decidePurchase(db, r.id, true, "Director");
    expect(d.status).toBe("approved");
    const lot = (await db.query.lots.findFirst({ where: eq(lots.id, d.lotId!) }))!;
    expect(lot.remainingKg).toBe(500);
    // Pass QC so it is available, then it is first in line for its standard: the oldest sale date.
    await db.update(lots).set({ qcStatus: "passed" }).where(eq(lots.id, lot.id));
    const fifo = (await fifoLotsByStandard(db, [standardId])).get(standardId)!;
    const ordered = [...fifo].sort((a, b) => (a.acquiredOn < b.acquiredOn ? -1 : a.acquiredOn > b.acquiredOn ? 1 : a.id - b.id));
    expect(ordered[0].id).toBe(lot.id);
    expect(ordered[0].costPerKg).toBe(lot.costPerKg);
    expect((await pendingPurchases(db)).some((p) => p.req.id === r.id)).toBe(false);
  });

  it("a lot can't be bought twice", async () => {
    const b = base();
    await requestPurchase(db, { ...b, purpose: "order", orderId }, "b");
    await expect(requestPurchase(db, { ...b, purpose: "order", orderId }, "b")).rejects.toThrow(/already/);
  });

  it("buyers request; only directors approve; the buyer lands on the buying page", () => {
    expect(can("buyer", "requestPurchase")).toBe(true);
    expect(can("buyer", "approvePurchase")).toBe(false);
    expect(can("director", "approvePurchase")).toBe(true);
    expect(can("sales", "requestPurchase")).toBe(false);
    expect(roleHome("buyer")).toBe("/buying");
    expect(pathAllowed("buyer", "/buying")).toBe(true);
  });
});
