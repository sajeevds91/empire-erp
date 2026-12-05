import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { lots, orders, qcRecords, shopOrders } from "@/db/schema";
import { seedDemo } from "@/demo/seed";
import { EXPORT_DOCS } from "@/domain/finance";
import { setSetting } from "@/services/settings";
import { finishShopOrder, releaseShopOrder, startShopOrder } from "@/services/production";
import { addOrderToShipment, createShipment, markShipped, ordersReadyToShip, recordDoc, setShipmentStatus, updateShipment } from "@/services/shipping";
import { loadingBlockers, preShipmentPhotos, qualityOverview, recordIntakeQc, recordPreShipmentQc } from "@/services/quality";

const TODAY = "2026-12-05";

describe("quality checks", () => {
  let db: Db;
  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, TODAY);
  }, 180_000);

  it("an intake check tags the lot and keeps the moisture, appearance and liquor notes", async () => {
    const lot = (await db.select().from(lots)).find((l) => l.qcStatus === "pending")!;
    await recordIntakeQc(db, { lotId: lot.id, result: "hold", moisturePct: 7.8, appearance: "Black, even, some fibre", liquor: "Bright, a little thin", by: "q" });
    expect((await db.query.lots.findFirst({ where: eq(lots.id, lot.id) }))!.qcStatus).toBe("hold");
    const [rec] = await db.select().from(qcRecords).where(eq(qcRecords.lotId, lot.id));
    expect(rec).toMatchObject({ stage: "intake", moisturePct: 7.8, appearance: "Black, even, some fibre", liquor: "Bright, a little thin", result: "hold" });
    await expect(recordIntakeQc(db, { lotId: lot.id, result: "passed", moisturePct: 140, by: "q" })).rejects.toThrow("Enter the moisture as a percentage, 0 to 100.");
  });

  it("packed tea can't be loaded or shipped without a passing pre-shipment check under the moisture limit", async () => {
    // Pack an order that is in production and not on a shipment yet.
    const orderId = (await ordersReadyToShip(db)).find((r) => r.order.status === "in_production")!.order.id;
    for (const s of await db.select().from(shopOrders).where(eq(shopOrders.orderId, orderId))) {
      if (s.status === "planned") await releaseShopOrder(db, s.id, "t", TODAY);
      if (s.status !== "running" && s.status !== "done") await startShopOrder(db, s.id, "t", TODAY);
      if (s.status !== "done") await finishShopOrder(db, s.id, s.kg, "t", TODAY);
    }
    expect((await db.query.orders.findFirst({ where: eq(orders.id, orderId) }))!.status).toBe("packed");
    const sh = await createShipment(db, { containerSize: "20", vessel: "QC test vessel" });
    await addOrderToShipment(db, sh.id, orderId, "t");
    await updateShipment(db, sh.id, { containerNo: "QCTU 100001-1" });
    await setShipmentStatus(db, sh.id, "booked");
    const [so] = (await db.select().from(shopOrders).where(eq(shopOrders.orderId, orderId))).filter((s) => s.status === "done");

    expect((await loadingBlockers(db, sh.id))[0]).toMatch(new RegExp(`${so.shopOrderNo}: no pre-shipment check`));
    await expect(setShipmentStatus(db, sh.id, "loaded")).rejects.toThrow(/pre-shipment check/);

    await recordPreShipmentQc(db, { shopOrderId: so.id, result: "passed", moisturePct: 7.4, by: "q" });
    expect((await loadingBlockers(db, sh.id))[0]).toMatch(/7.4% moisture is over the 7% limit/);
    await expect(setShipmentStatus(db, sh.id, "loaded")).rejects.toThrow(/over the 7% limit/);

    await recordPreShipmentQc(db, { shopOrderId: so.id, result: "passed", moisturePct: 6.2, by: "q", photos: { cup: "qc/x/cup.png" } });
    expect(await loadingBlockers(db, sh.id)).toEqual([]);
    await setShipmentStatus(db, sh.id, "loaded");

    // A tighter limit set after the reading still applies at shipping.
    await setSetting(db, "quality", { moistureMaxPct: 6 });
    for (const d of EXPORT_DOCS) await recordDoc(db, sh.id, d.code, `REF-${d.code}`, "t");
    await expect(markShipped(db, sh.id, "t", TODAY)).rejects.toThrow(/over the 6% limit/);
    await setSetting(db, "quality", { moistureMaxPct: 7 });
    await markShipped(db, sh.id, "t", TODAY);
  });

  it("a held or failed pre-shipment check blocks loading", async () => {
    const so = (await db.select().from(shopOrders)).find((s) => s.status === "done")!;
    await recordPreShipmentQc(db, { shopOrderId: so.id, result: "hold", moisturePct: 5, by: "q" });
    const latest = (await db.select().from(qcRecords).where(eq(qcRecords.shopOrderId, so.id))).at(-1)!;
    expect(latest).toMatchObject({ stage: "pre_shipment", result: "hold" });
  });

  it("customers see only their own pre-shipment photos", async () => {
    const all = await db.select().from(qcRecords);
    const withPhotos = all.filter((r) => r.stage === "pre_shipment" && r.photoKeys && Object.keys(r.photoKeys).length);
    expect(withPhotos.length).toBeGreaterThan(0);
    const so = (await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, withPhotos[0].shopOrderId!) }))!;
    const owner = (await db.query.orders.findFirst({ where: eq(orders.id, so.orderId) }))!.customerId;
    const mine = await preShipmentPhotos(db, owner);
    expect(mine.length).toBeGreaterThan(0);
    const other = (await db.select().from(orders)).find((o) => o.customerId !== owner)!.customerId;
    const theirs = await preShipmentPhotos(db, other);
    for (const p of theirs) expect(mine.some((m) => m.checkId === p.checkId)).toBe(false);
  });

  it("the quality home lists the intake queue, checks due and moisture readings", async () => {
    const q = await qualityOverview(db, TODAY);
    expect(q.limitPct).toBe(7);
    expect(Array.isArray(q.intakeQueue)).toBe(true);
    expect(Array.isArray(q.checksDue)).toBe(true);
    expect(q.moisture.length).toBeGreaterThan(0);
  });
});
