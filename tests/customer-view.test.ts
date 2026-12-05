import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { orders, shopOrders } from "@/db/schema";
import { seedDemo } from "@/demo/seed";
import { orderStage, STAGES } from "@/domain/order-progress";
import { currentLeg, sampleSchedule } from "@/domain/sailing";
import { portalOrderProgress } from "@/services/customer-portal";
import { finishShopOrder, releaseShopOrder, startShopOrder } from "@/services/production";
import { customerPhotoKey, preShipmentPhotos, recordPreShipmentQc } from "@/services/quality";
import { qcRecords } from "@/db/schema";

const TODAY = "2026-12-05";

describe("order stage for the customer", () => {
  const job = (status: string, kgDone = 0, cleared = false) => ({ status, kgDone, cleared });
  it("follows the jobs and the shipment", () => {
    expect(STAGES.map((s) => s.label)).toEqual(["Planned", "Blending", "Packing", "QC passed", "Loaded"]);
    expect(orderStage({ jobs: [], shipmentStatus: null })).toBe("planned");
    expect(orderStage({ jobs: [job("planned"), job("planned")], shipmentStatus: null })).toBe("planned");
    expect(orderStage({ jobs: [job("released"), job("planned")], shipmentStatus: null })).toBe("blending");
    expect(orderStage({ jobs: [job("running", 0)], shipmentStatus: null })).toBe("blending");
    expect(orderStage({ jobs: [job("running", 400)], shipmentStatus: null })).toBe("packing");
    expect(orderStage({ jobs: [job("done", 1000, false)], shipmentStatus: "booked" })).toBe("packing");
    expect(orderStage({ jobs: [job("done", 1000, true), job("running", 10)], shipmentStatus: null })).toBe("packing");
    expect(orderStage({ jobs: [job("done", 1000, true), job("done", 500, true)], shipmentStatus: "booked" })).toBe("qc_passed");
    expect(orderStage({ jobs: [job("done", 1000, true)], shipmentStatus: "loaded" })).toBe("loaded");
    expect(orderStage({ jobs: [job("done", 1000, true)], shipmentStatus: "shipped" })).toBe("loaded");
  });
});

describe("sample sailing schedule", () => {
  const ship = { shipmentNo: "SHP-0007", vessel: "Kilindini Star", etd: "2026-11-20", eta: "2026-12-06", destination: "Karachi, Pakistan" };

  it("calls Mombasa, Salalah, Jebel Ali and Karachi, ending at the customer's ETA", () => {
    const s = sampleSchedule(ship)!;
    expect(s.vessel).toBe("Kilindini Star");
    expect(s.voyage).toMatch(/^[A-Z0-9]+$/);
    expect(s.calls.map((c) => c.port)).toEqual(["Mombasa", "Salalah", "Jebel Ali", "Karachi"]);
    expect(s.calls[0].on).toBe("2026-11-20");
    expect(s.calls[3].on).toBe("2026-12-06");
    expect(s.destinationIndex).toBe(3);
    for (let i = 1; i < s.calls.length; i++) expect(s.calls[i].on >= s.calls[i - 1].on).toBe(true);
  });

  it("goes on past the customer's port when it is earlier in the rotation", () => {
    const s = sampleSchedule({ ...ship, destination: "Jebel Ali", eta: "2026-12-02" })!;
    expect(s.destinationIndex).toBe(2);
    expect(s.calls[2].on).toBe("2026-12-02");
    expect(s.calls.map((c) => c.port)).toEqual(["Mombasa", "Salalah", "Jebel Ali", "Karachi"]);
  });

  it("sails direct to a port outside the rotation, and needs a sailing date", () => {
    expect(sampleSchedule({ ...ship, destination: "Durban" })!.calls.map((c) => c.port)).toEqual(["Mombasa", "Durban"]);
    expect(sampleSchedule({ ...ship, etd: null })).toBeNull();
  });

  it("the current leg comes from the schedule and today's date", () => {
    const { calls } = sampleSchedule(ship)!;
    expect(currentLeg(calls, "2026-11-18")).toEqual({ kind: "before" });
    expect(currentLeg(calls, calls[1].on)).toEqual({ kind: "in_port", index: 1 });
    const mid = currentLeg(calls, "2026-11-24");
    expect(mid.kind).toBe("sailing");
    if (mid.kind === "sailing") {
      expect(mid.from).toBe(0);
      expect(mid.to).toBe(1);
      expect(mid.pct).toBeGreaterThan(0);
      expect(mid.pct).toBeLessThan(1);
    }
    expect(currentLeg(calls, "2026-12-30")).toEqual({ kind: "after" });
  });
});

describe("portal order progress", () => {
  let db: Db;
  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, TODAY);
  }, 180_000);

  it("shows each open order's stage, for the customer's own orders only", async () => {
    const o = (await db.select().from(orders)).find((x) => x.status === "in_production")!;
    const mine = await portalOrderProgress(db, o.customerId);
    const row = mine.find((r) => r.orderId === o.id)!;
    expect(row).toBeTruthy();
    expect(["blending", "packing", "planned"]).toContain(row.stage);
    for (const r of mine) {
      const ord = (await db.query.orders.findFirst({ where: eq(orders.id, r.orderId) }))!;
      expect(ord.customerId).toBe(o.customerId);
      expect(["shipped", "closed", "cancelled", "enquiry"]).not.toContain(ord.status);
    }

    // Pack it and clear it: QC passed.
    for (const s of await db.select().from(shopOrders).where(eq(shopOrders.orderId, o.id))) {
      if (s.status === "planned") await releaseShopOrder(db, s.id, "t", TODAY);
      if (s.status !== "running" && s.status !== "done") await startShopOrder(db, s.id, "t", TODAY);
      if (s.status !== "done") await finishShopOrder(db, s.id, s.kg, "t", TODAY);
    }
    for (const s of await db.select().from(shopOrders).where(eq(shopOrders.orderId, o.id))) await recordPreShipmentQc(db, { shopOrderId: s.id, result: "passed", moisturePct: 6, by: "q" });
    expect((await portalOrderProgress(db, o.customerId)).find((r) => r.orderId === o.id)!.stage).toBe("qc_passed");
  });

  it("a pre-shipment photo is served only to the customer whose order it is", async () => {
    const rec = (await db.select().from(qcRecords)).find((r) => r.stage === "pre_shipment" && r.result === "passed" && r.photoKeys?.cup)!;
    const so = (await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, rec.shopOrderId!) }))!;
    const owner = (await db.query.orders.findFirst({ where: eq(orders.id, so.orderId) }))!.customerId;
    expect(await customerPhotoKey(db, owner, rec.id, "cup")).toBe(rec.photoKeys!.cup);
    expect(await customerPhotoKey(db, owner, rec.id, "nonsense")).toBeNull();
    const other = (await db.select().from(orders)).find((x) => x.customerId !== owner)!.customerId;
    expect(await customerPhotoKey(db, other, rec.id, "cup")).toBeNull();
    expect((await preShipmentPhotos(db, other)).some((p) => p.checkId === rec.id)).toBe(false);
  });
});
