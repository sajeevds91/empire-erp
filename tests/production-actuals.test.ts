import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { machines, orderLines, orders, productionLogs, shopOrders } from "@/db/schema";
import { efficiency, knockOn, makeableKg } from "@/domain/actuals";
import type { MachineSpec } from "@/domain/production";
import { seedDemo } from "@/demo/seed";
import { createShopOrders, logProduction } from "@/services/production";
import { freeCapacity } from "@/services/actuals";

const blender: MachineSpec = { id: 1, rateUnit: "kg_h", ratedSpeed: 1000, hoursPerDay: 20.5, efficiencyPct: 80 };
const at = (iso: string) => new Date(iso);

describe("efficiency", () => {
  it("is 100% when the kg made matches the plan, 50% when it is half", () => {
    const log = { startedAt: at("2026-12-01T06:00:00Z"), endedAt: at("2026-12-01T16:00:00Z"), downtimeMinutes: 0, kgDone: 8000 };
    expect(efficiency(blender, [log])).toMatchObject({ hours: 10, runHours: 10, kg: 8000, planKg: 8000, efficiencyPct: 100 });
    expect(efficiency(blender, [{ ...log, kgDone: 4000 }]).efficiencyPct).toBe(50);
  });
  it("splits the loss into availability and performance", () => {
    const log = { startedAt: at("2026-12-01T06:00:00Z"), endedAt: at("2026-12-01T16:00:00Z"), downtimeMinutes: 60, kgDone: 7200 };
    const e = efficiency(blender, [log]);
    expect(e.availabilityPct).toBe(90);
    expect(e.performancePct).toBe(80); // 7200 / (1000 x 9)
    expect(e.efficiencyPct).toBe(90);
  });
  it("is null with no logs", () => expect(efficiency(blender, []).efficiencyPct).toBeNull());
});

describe("knock-on", () => {
  it("running at 60% instead of 80% pushes the next job later and past its cut-off", () => {
    const jobs = [
      { id: 1, kg: 16400, cutoffOn: "2026-12-31", status: "running", remainingKg: 16400 },
      { id: 2, kg: 16400, cutoffOn: "2026-12-09", status: "planned" },
    ];
    const k = knockOn(blender, [], jobs, "2026-12-07", 60);
    const second = k.find((j) => j.jobId === 2)!;
    expect(second.plannedFinishDay).toBe("2026-12-08");
    expect(second.slipDays).toBeGreaterThanOrEqual(1);
    expect(second.late).toBe(true);
    expect(k.find((j) => j.jobId === 1)!.late).toBe(false);
  });
});

describe("what stock can make", () => {
  it("a 50/50 blend with 1000 kg of A and 5000 kg of B makes 2000 kg, limited by A", () => {
    const r = makeableKg([{ standardId: 1, percent: 50 }, { standardId: 2, percent: 50 }], new Map([[1, 1000], [2, 5000]]));
    expect(r).toEqual({ maxKg: 2000, limitingStandardId: 1 });
  });
  it("makes nothing when a standard is missing", () => {
    expect(makeableKg([{ standardId: 1, percent: 60 }, { standardId: 3, percent: 40 }], new Map([[1, 1000]])).maxKg).toBe(0);
  });
});

describe("production logs", () => {
  let db: Db;
  let soId: number;
  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, "2026-12-05");
    // A planned or released shop order to work with.
    const so = (await db.select().from(shopOrders)).find((s) => s.status === "released") ?? (await db.select().from(shopOrders)).find((s) => s.status === "planned")!;
    if (so.status === "planned") await db.update(shopOrders).set({ status: "released" }).where(eq(shopOrders.id, so.id));
    soId = so.id;
  }, 180_000);

  const base = () => ({ shopOrderId: soId, workDate: "2026-12-05", shift: "day" as const, startedAt: "2026-12-05T06:00", endedAt: "2026-12-05T14:00", kgDone: 100, downtimeMinutes: 30, downtimeReason: "changeover", by: "t" });

  it("refuses an end before the start, downtime longer than the run, and negative kg", async () => {
    await expect(logProduction(db, { ...base(), endedAt: "2026-12-05T05:00" }, "2026-12-05")).rejects.toThrow("The end time must be after the start.");
    await expect(logProduction(db, { ...base(), downtimeMinutes: 500 }, "2026-12-05")).rejects.toThrow("Downtime can't be longer than the run.");
    await expect(logProduction(db, { ...base(), kgDone: -1 }, "2026-12-05")).rejects.toThrow("Enter the kg done, 0 or more.");
  });

  it("a first log moves a released job to running; reaching its kg with a photo finishes it", async () => {
    await logProduction(db, base(), "2026-12-05");
    let so = await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, soId) });
    expect(so!.status).toBe("running");
    const left = so!.kg - 100;
    await logProduction(db, { ...base(), workDate: "2026-12-06", startedAt: "2026-12-06T06:00", endedAt: "2026-12-06T18:00", kgDone: left, photoKey: "jobs/t/photo" }, "2026-12-06");
    so = await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, soId) });
    expect(so!.status).toBe("done");
    expect(so!.kgOut).toBe(so!.kg);
    expect(await db.select().from(productionLogs).where(eq(productionLogs.shopOrderId, soId))).toHaveLength(2);
    await expect(logProduction(db, base(), "2026-12-06")).rejects.toThrow(/released or running/);
  });

  it("plans a new shop order on the line's machine when one is set", async () => {
    const so = (await db.select().from(shopOrders)).find((s) => s.status === "planned" && s.orderLineId && s.machineId)!;
    const order = await db.query.orders.findFirst({ where: eq(orders.id, so.orderId) });
    const current = await db.query.machines.findFirst({ where: eq(machines.id, so.machineId!) });
    const other = (await db.select().from(machines)).find((m) => m.workCentre === current!.workCentre && m.id !== current!.id)!;
    await db.delete(shopOrders).where(eq(shopOrders.orderId, so.orderId));
    await db.update(orderLines).set({ machineId: other.id }).where(eq(orderLines.orderId, so.orderId));
    if (order!.status !== "allocated" && order!.status !== "in_production") await db.update(orders).set({ status: "allocated" }).where(eq(orders.id, so.orderId));
    const made = await createShopOrders(db, so.orderId, "t", "2026-12-05");
    expect(made.length).toBeGreaterThan(0);
    expect(made.every((m) => m.machineId === other.id)).toBe(true);
  });

  it("free capacity: open hours per machine, and makeable blends capped at the open kg", async () => {
    const rows = await freeCapacity(db, "2026-12-05");
    expect(rows.length).toBe(4);
    for (const r of rows) {
      expect(r.openHours).toBeGreaterThanOrEqual(0);
      for (const mk of r.makeable) expect(mk.maxKg).toBeLessThanOrEqual(r.openKg);
    }
    expect(rows.some((r) => r.makeable.length > 0)).toBe(true);
  });
});
