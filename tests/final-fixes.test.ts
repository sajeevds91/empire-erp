import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryDb, type Db } from "@/db/client";
import { blendComponents, lots, orderLines, orders, pallets, purchaseRequests, shopOrders, teaStandards } from "@/db/schema";
import { seedDemo } from "@/demo/seed";
import { seedExtras } from "@/demo/extras";
import { localFileStore } from "@/lib/files";
import { can } from "@/lib/session-token";
import { requestPurchase } from "@/services/buying";
import { allocateOrder, releaseAllocation } from "@/services/orders";
import { logProduction, releaseShopOrder, startShopOrder } from "@/services/production";

const TODAY = "2026-12-05";
let db: Db;

beforeAll(async () => {
  db = await memoryDb();
  await seedDemo(db, TODAY);
  await seedExtras(db, TODAY, localFileStore(mkdtempSync(join(tmpdir(), "final-fixes-"))));
}, 240_000);

describe("a buyer can't post stock without a director", () => {
  it("can't import an auction catalogue, which posts lots at cost", () => {
    expect(can("buyer", "importAuction")).toBe(false);
    expect(can("director", "importAuction")).toBe(true);
  });

  async function openOrderWithBlend() {
    const os = await db.select().from(orders).where(inArray(orders.status, ["confirmed", "pi_issued"]));
    for (const o of os) {
      const ls = await db.select().from(orderLines).where(eq(orderLines.orderId, o.id));
      if (!ls.length) continue;
      const comps = await db.select().from(blendComponents).where(eq(blendComponents.blendId, ls[0].blendId));
      if (comps.length) return { o, line: ls[0], comp: comps[0] };
    }
    throw new Error("no open order with a blend");
  }
  const base = { purpose: "order" as const, saleDate: "2026-12-01", pricePerKg: 3.1 };

  it("posts a buy for an order at once only when the order's blends use that standard", async () => {
    const { o, comp } = await openOrderWithBlend();
    const blendStds = new Set((await db.select().from(blendComponents)).filter((c) => c.blendId === comp.blendId).map((c) => c.standardId));
    const other = (await db.select().from(teaStandards)).find((s) => !blendStds.has(s.id))!;
    const r = await requestPurchase(db, { ...base, orderId: o.id, standardId: other.id, kg: 100 }, "buyer@test");
    expect(r.status).toBe("pending");
    expect(r.lotId).toBeNull();
  });

  it("sends a buy for more than the order needs to a director", async () => {
    const { o, line, comp } = await openOrderWithBlend();
    const need = (line.kg * comp.percent) / 100;
    const big = await requestPurchase(db, { ...base, orderId: o.id, standardId: comp.standardId, kg: Math.ceil(need * 10 + 50_000) }, "buyer@test");
    expect(big.status).toBe("pending");
    expect(big.lotId).toBeNull();
    const ok = await requestPurchase(db, { ...base, orderId: o.id, standardId: comp.standardId, kg: Math.max(1, Math.floor(need / 4)) }, "buyer@test");
    expect(ok.status).toBe("posted");
    expect(ok.lotId).not.toBeNull();
    const pending = await db.select().from(purchaseRequests).where(and(eq(purchaseRequests.orderId, o.id), eq(purchaseRequests.status, "pending")));
    expect(pending.length).toBeGreaterThanOrEqual(2);
  });
});

describe("tea issued to an order comes off its pallets", () => {
  const palletKg = async (lotId: number) => (await db.select().from(pallets).where(eq(pallets.lotId, lotId))).reduce((t, p) => t + p.qty, 0);

  it("keeps each lot's pallets equal to its stock through allocation and release", async () => {
    const o = (await db.select().from(orders).where(eq(orders.status, "pi_issued")))[0];
    expect(o).toBeTruthy();
    const planned = await allocateOrder(db, o.id, "t");
    const lotIds = [...new Set(planned.map((p) => p.lotId))];
    expect(lotIds.length).toBeGreaterThan(0);
    for (const id of lotIds) {
      const lot = (await db.query.lots.findFirst({ where: eq(lots.id, id) }))!;
      if ((await db.select().from(pallets).where(eq(pallets.lotId, id))).length === 0 && lot.remainingKg > 0) continue; // never put away
      expect(await palletKg(id)).toBeCloseTo(lot.remainingKg, 2);
    }
    await releaseAllocation(db, o.id, "t");
    for (const id of lotIds) {
      const lot = (await db.query.lots.findFirst({ where: eq(lots.id, id) }))!;
      expect(await palletKg(id)).toBeCloseTo(lot.remainingKg, 2);
    }
  });
});

describe("a planner's hold stops the job everywhere", () => {
  it("refuses release, start and logging a shift while the job is held", async () => {
    const released = (await db.select().from(shopOrders)).find((s) => s.status === "released");
    const planned = (await db.select().from(shopOrders)).find((s) => s.status === "planned");
    expect(released ?? planned).toBeTruthy();
    if (planned) {
      await db.update(shopOrders).set({ holdReason: "Customer changed the label" }).where(eq(shopOrders.id, planned.id));
      await expect(releaseShopOrder(db, planned.id, "factory@test", TODAY)).rejects.toThrow(/on hold/i);
      await db.update(shopOrders).set({ holdReason: null }).where(eq(shopOrders.id, planned.id));
    }
    if (released) {
      await db.update(shopOrders).set({ holdReason: "Customer changed the label" }).where(eq(shopOrders.id, released.id));
      await expect(startShopOrder(db, released.id, "factory@test", TODAY)).rejects.toThrow(/on hold/i);
      const log = { shopOrderId: released.id, workDate: TODAY, shift: "day" as const, startedAt: `${TODAY}T06:00`, endedAt: `${TODAY}T10:00`, kgDone: 10, by: "factory@test" };
      await expect(logProduction(db, log, TODAY)).rejects.toThrow(/on hold/i);
      await db.update(shopOrders).set({ holdReason: null }).where(eq(shopOrders.id, released.id));
    }
  });
});

describe("logging the last shift doesn't finish a job without a photo", () => {
  it("leaves the job running when the logs reach its kg, and finishes it when that log carries a photo", async () => {
    const s = (await db.select().from(shopOrders)).find((x) => x.status === "running");
    expect(s).toBeTruthy();
    const log = (kg: number, photoKey?: string) => ({ shopOrderId: s!.id, workDate: TODAY, shift: "night" as const, startedAt: `${TODAY}T18:00`, endedAt: `${TODAY}T23:00`, kgDone: kg, by: "factory@test", photoKey });
    const done = async () => (await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, s!.id) }))!;
    const { productionLogs } = await import("@/db/schema");
    const before = (await db.select().from(productionLogs).where(eq(productionLogs.shopOrderId, s!.id))).reduce((t, l) => t + l.kgDone, 0);
    await logProduction(db, log(Math.max(0, s!.kg - before)), TODAY);
    expect((await done()).status).toBe("running");
    await logProduction(db, log(0, "jobs/test/photo"), TODAY);
    const after = await done();
    expect(after.status).toBe("done");
    expect(after.completionPhoto).toBe("jobs/test/photo");
  });
});
