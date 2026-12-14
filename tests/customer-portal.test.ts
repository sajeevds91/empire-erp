import { beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryDb, type Db } from "@/db/client";
import { customerPos, customers, invoices, orders, shipmentOrders, shipments } from "@/db/schema";
import { seedDemo } from "@/demo/seed";
import { seedExtras } from "@/demo/extras";
import { localFileStore } from "@/lib/files";
import { stockRunDown } from "@/domain/stock-rundown";
import { positionOnRoute, ROUTES } from "@/domain/routes";
import { sampleTracking } from "@/integrations/tracking";
import { placePortalEnquiry, portalAccountManager, portalOverview, portalRundown, portalShipments, portalUpdates } from "@/services/customer-portal";

const TODAY = "2026-12-05";

describe("stock run-down", () => {
  // 100 kg a day exactly: 36 500 kg a year.
  const monthlyUseKg = 36500 / 12;

  it("works out when the tea runs out and when to reorder", () => {
    const r = stockRunDown({ receipts: [{ on: "2026-11-01", kg: 20000 }], monthlyUseKg, today: TODAY, leadTimeDays: 60 });
    expect(r.runOutOn).toBe("2027-05-19");
    expect(r.reorderBy).toBe("2027-02-18");
    expect(r.months).toHaveLength(13);
    expect(r.months[0].month).toBe("2026-06");
    expect(r.months.at(-1)!.month).toBe("2027-06");
    const nov = r.months.find((m) => m.month === "2026-11")!;
    expect(nov).toMatchObject({ openingKg: 0, receivedKg: 20000, usedKg: 3000, closingKg: 17000 });
    expect(r.advice).toMatch(/2027-02-18|18 Feb/);
  });

  it("says order now when the reorder date has passed", () => {
    const r = stockRunDown({ receipts: [{ on: "2026-11-01", kg: 6000 }], monthlyUseKg, today: TODAY, leadTimeDays: 60 });
    expect(r.runOutOn).toBe("2026-12-30");
    expect(r.reorderBy! < TODAY).toBe(true);
    expect(r.advice).toMatch(/^Order now/);
  });

  it("never lets stock go below zero", () => {
    const r = stockRunDown({ receipts: [], monthlyUseKg, today: TODAY, leadTimeDays: 60 });
    expect(r.months.every((m) => m.closingKg >= 0 && m.usedKg === 0)).toBe(true);
  });
});

describe("sea routes", () => {
  it("interpolates along the cumulative distance", () => {
    const route: [number, number][] = [[0, 0], [0, 10], [10, 10]];
    expect(positionOnRoute(route, 0)).toEqual({ lat: 0, lon: 0 });
    expect(positionOnRoute(route, 0.5)).toEqual({ lat: 0, lon: 10 });
    expect(positionOnRoute(route, 1)).toEqual({ lat: 10, lon: 10 });
    expect(positionOnRoute(route, 0.25)).toEqual({ lat: 0, lon: 5 });
  });

  it("has a route from Mombasa for every demo port", () => {
    for (const port of ["Karachi", "Alexandria", "Felixstowe", "Mersin", "Jebel Ali", "Durban", "Port Sudan"]) {
      const r = ROUTES[port];
      expect(r, port).toBeDefined();
      expect(r.waypoints[0]).toEqual([-4.05, 39.67]);
    }
  });

  it("the sample tracker puts a ship halfway at the midpoint of its voyage", () => {
    const p = sampleTracking.position({ destination: "Karachi", etd: "2026-12-01", eta: "2026-12-09", status: "shipped" }, TODAY);
    expect(p.pct).toBeCloseTo(0.5);
    expect(sampleTracking.position({ destination: "Karachi", etd: "2026-12-01", eta: "2026-12-09", status: "arrived" }, TODAY).pct).toBe(1);
    expect(sampleTracking.position({ destination: "Karachi", etd: "2026-12-10", eta: "2026-12-20", status: "loaded" }, TODAY).pct).toBe(0);
  });
});

describe("customer portal data", () => {
  let db: Db;
  let a: number;
  let b: number;

  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, TODAY);
    await seedExtras(db, TODAY, localFileStore(mkdtempSync(join(tmpdir(), "portal-"))));
    a = (await db.query.customers.findFirst({ where: eq(customers.code, "DEMO-PK") }))!.id;
    b = (await db.query.customers.findFirst({ where: eq(customers.code, "DEMO-UK") }))!.id;
  }, 180_000);

  async function shipmentNosOf(customerId: number) {
    const rows = await db
      .select({ no: shipments.shipmentNo })
      .from(shipmentOrders)
      .innerJoin(shipments, eq(shipmentOrders.shipmentId, shipments.id))
      .innerJoin(orders, eq(shipmentOrders.orderId, orders.id))
      .where(eq(orders.customerId, customerId));
    return new Set(rows.map((r) => r.no));
  }

  it("lists recent updates newest first, only from the customer's own shipments and invoices", async () => {
    const mine = await portalUpdates(db, a, TODAY, 50);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((u) => u.on <= TODAY)).toBe(true);
    expect(mine.map((u) => u.on)).toEqual([...mine.map((u) => u.on)].sort().reverse());
    const bInvoices = (await db.select().from(invoices).where(eq(invoices.customerId, b))).map((i) => i.invoiceNo);
    const bShipments = [...(await shipmentNosOf(b))];
    const aShipments = await shipmentNosOf(a);
    for (const u of mine) {
      expect(bInvoices.some((no) => u.title.includes(no))).toBe(false);
      expect(bShipments.filter((no) => !aShipments.has(no)).some((no) => u.title.includes(no))).toBe(false);
    }
    expect(await portalUpdates(db, a, TODAY)).toHaveLength(Math.min(5, mine.length));
  });

  it("names the customer's salesperson as their account manager", async () => {
    const c = await db.query.customers.findFirst({ where: eq(customers.id, a) });
    const m = await portalAccountManager(db, a);
    if (c?.ownerId) expect(m?.name).toBeTruthy();
    else expect(m).toBeNull();
  });

  it("customer A sees none of customer B's invoices, shipments or POs", async () => {
    const bInvoices = new Set((await db.select().from(invoices).where(eq(invoices.customerId, b))).map((i) => i.invoiceNo));
    const bShipments = await shipmentNosOf(b);
    const bPos = new Set((await db.select().from(customerPos).where(eq(customerPos.customerId, b))).map((p) => p.poNo));
    expect(bInvoices.size + bShipments.size).toBeGreaterThan(0);

    const o = await portalOverview(db, a, TODAY);
    expect(o.payables.length + o.pos.length).toBeGreaterThan(0);
    for (const p of o.payables) expect(bInvoices.has(p.invoiceNo)).toBe(false);
    for (const p of o.pos) expect(bPos.has(p.po.poNo)).toBe(false);

    const s = await portalShipments(db, a, sampleTracking, TODAY);
    expect(s.length).toBeGreaterThan(0);
    const aShipments = await shipmentNosOf(a);
    for (const x of s) {
      expect(bShipments.has(x.shipmentNo)).toBe(false);
      expect(aShipments.has(x.shipmentNo)).toBe(true);
    }
  });

  it("counts each PO's containers as shipped, on the way and pending", async () => {
    const o = await portalOverview(db, a, TODAY);
    const po = o.pos.find((p) => p.po.poNo === "ILT/PO/2026/014")!;
    expect(po.containers).toBe(120);
    expect(po.shipped + po.onTheWay + po.pending).toBe(120);
    expect(po.shipped).toBeGreaterThan(0);
    // Cross-check against the shipments themselves.
    const rows = await db
      .select({ id: shipments.id, status: shipments.status })
      .from(orders)
      .innerJoin(shipmentOrders, eq(shipmentOrders.orderId, orders.id))
      .innerJoin(shipments, eq(shipmentOrders.shipmentId, shipments.id))
      .where(eq(orders.customerPoId, po.po.id));
    const ids = (st: string[]) => new Set(rows.filter((r) => st.includes(r.status)).map((r) => r.id)).size;
    expect(po.shipped).toBe(ids(["arrived"]));
    expect(po.onTheWay).toBe(ids(["loaded", "shipped"]));
  });

  it("gives twelve months of purchases and a run-down for the customer", async () => {
    const o = await portalOverview(db, a, TODAY);
    expect(o.purchases).toHaveLength(12);
    expect(o.purchases.at(-1)!.month).toBe("2026-12");
    expect(o.purchases.reduce((s, m) => s + m.kg, 0)).toBeGreaterThan(0);
    const r = await portalRundown(db, a, TODAY);
    expect(r.months).toHaveLength(13);
  });

  it("a portal enquiry is an enquiry order for the signed-in customer only, with no prices", async () => {
    const r = await placePortalEnquiry(db, a, [{ blendCode: "EK-STRONG", packCode: undefined, units: 400 }], "20", "portal:buyer@indus.example");
    const o = (await db.query.orders.findFirst({ where: eq(orders.id, r.orderId) }))!;
    expect(o).toMatchObject({ customerId: a, status: "enquiry", source: "portal" });
    expect(o.requestedItems![0]).not.toHaveProperty("targetPricePerKg");
    await expect(placePortalEnquiry(db, a, [{ blendCode: "NOPE", units: 1 }], "20", "x")).rejects.toThrow();
    await expect(placePortalEnquiry(db, a, [], "20", "x")).rejects.toThrow();
    const bOrders = await db.select().from(orders).where(inArray(orders.customerId, [b]));
    expect(bOrders.some((x) => x.source === "portal")).toBe(false);
  });
});
