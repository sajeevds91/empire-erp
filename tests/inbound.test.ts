import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { packagingItems, purchaseOrders, shopOrders, suppliers } from "@/db/schema";
import { availableOn, CLEARANCE_DAYS, inboundPlan, type PlanJob } from "@/domain/inbound";
import { seedDemo } from "@/demo/seed";
import { createPo, markPoOrdered, materialsNeeded } from "@/services/procurement";
import { inboundVsPlan, setImportDetails } from "@/services/inbound";
import { pathAllowed } from "@/lib/role-paths";

describe("when a purchase order's goods can be used", () => {
  it("is the promised date for a local order", () => {
    expect(availableOn({ sourcing: "local", expectedOn: "2026-12-10", eta: null, clearance: "pending" })).toBe("2026-12-10");
  });
  it("is the ETA plus clearance and the road from the port for an import", () => {
    expect(availableOn({ sourcing: "import", expectedOn: "2026-12-10", eta: "2026-12-15", clearance: "pending" })).toBe(`2026-12-${15 + CLEARANCE_DAYS.pending}`);
    expect(availableOn({ sourcing: "import", expectedOn: null, eta: "2026-12-15", clearance: "cleared" })).toBe(`2026-12-${15 + CLEARANCE_DAYS.cleared}`);
    expect(CLEARANCE_DAYS.pending).toBeGreaterThan(CLEARANCE_DAYS.lodged);
    expect(CLEARANCE_DAYS.lodged).toBeGreaterThan(CLEARANCE_DAYS.cleared);
  });
  it("falls back to the promised date for an import with no ETA yet", () => {
    expect(availableOn({ sourcing: "import", expectedOn: "2026-12-20", eta: null, clearance: "pending" })).toBe("2026-12-20");
  });
});

describe("inbound against the plan", () => {
  const TODAY = "2026-12-05";
  const job = (over: Partial<PlanJob> = {}): PlanJob => ({
    id: 1,
    orderId: 10,
    start: "2026-12-10",
    finish: "2026-12-12",
    cutoff: "2026-12-14",
    needs: [{ itemId: 7, need: 1000 }],
    ...over,
  });

  it("is ready today when stock covers the job", () => {
    const [r] = inboundPlan([job()], new Map([[7, 1500]]), [], TODAY);
    expect(r).toMatchObject({ status: "in_stock", readyOn: TODAY, delayDays: 0, newStart: "2026-12-10", newFinish: "2026-12-12", atRisk: false });
  });

  it("is in time when a local order lands before the start", () => {
    const [r] = inboundPlan([job()], new Map([[7, 400]]), [{ poNo: "PO-1", sourcing: "local", itemId: 7, qty: 600, on: "2026-12-08" }], TODAY);
    expect(r).toMatchObject({ status: "local_in_time", readyOn: "2026-12-08", delayDays: 0, atRisk: false });
    expect(r.from).toEqual([{ poNo: "PO-1", sourcing: "local", on: "2026-12-08", qty: 600 }]);
  });

  it("pushes the job start and flags the order when an import is late", () => {
    const [r] = inboundPlan([job()], new Map(), [{ poNo: "PO-9", sourcing: "import", itemId: 7, qty: 1000, on: "2026-12-16" }], TODAY);
    expect(r.status).toBe("import_late");
    expect(r.readyOn).toBe("2026-12-16");
    expect(r.delayDays).toBe(6);
    expect(r.newStart).toBe("2026-12-16");
    expect(r.newFinish).toBe("2026-12-18");
    expect(r.atRisk).toBe(true); // finishes after the 14 Dec cargo cut-off
  });

  it("is late but not at risk when the push still finishes before the cut-off", () => {
    const [r] = inboundPlan([job({ cutoff: "2026-12-31" })], new Map(), [{ poNo: "PO-9", sourcing: "import", itemId: 7, qty: 1000, on: "2026-12-16" }], TODAY);
    expect(r).toMatchObject({ status: "import_late", atRisk: false, newFinish: "2026-12-18" });
  });

  it("is short, and at risk, when nothing on order covers the job", () => {
    const [r] = inboundPlan([job()], new Map([[7, 100]]), [{ poNo: "PO-1", sourcing: "local", itemId: 7, qty: 200, on: "2026-12-08" }], TODAY);
    expect(r).toMatchObject({ status: "short", readyOn: null, newStart: null, atRisk: true });
  });

  it("gives stock and inbound to the most urgent job first, so two jobs can't count the same cartons", () => {
    const urgent = job({ id: 1, cutoff: "2026-12-14" });
    const later = job({ id: 2, cutoff: "2026-12-30", start: "2026-12-20", finish: "2026-12-22" });
    const res = inboundPlan([later, urgent], new Map([[7, 1000]]), [{ poNo: "PO-2", sourcing: "import", itemId: 7, qty: 1000, on: "2026-12-18" }], TODAY);
    const byId = new Map(res.map((r) => [r.id, r]));
    expect(byId.get(1)!.status).toBe("in_stock");
    expect(byId.get(2)!).toMatchObject({ status: "import_in_time", readyOn: "2026-12-18" });
  });

  it("is ready when the last thing it waits for lands", () => {
    const j = job({ needs: [{ itemId: 7, need: 1000 }, { itemId: 8, need: 50 }] });
    const [r] = inboundPlan(
      [j],
      new Map(),
      [
        { poNo: "PO-L", sourcing: "local", itemId: 7, qty: 1000, on: "2026-12-07" },
        { poNo: "PO-I", sourcing: "import", itemId: 8, qty: 50, on: "2026-12-09" },
      ],
      TODAY,
    );
    expect(r).toMatchObject({ status: "import_in_time", readyOn: "2026-12-09" });
  });
});

describe("inbound against the plan, on a seeded database", () => {
  let db: Db;
  const TODAY = "2026-12-05";
  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, TODAY);
  }, 180_000);

  it("is open to the buyer and the planner", () => {
    expect(pathAllowed("buyer", "/procurement/inbound")).toBe(true);
    expect(pathAllowed("planner", "/procurement/inbound")).toBe(true);
  });

  it("keeps an import's details, and refuses an import without origin, port or ETA", async () => {
    const sup = (await db.select().from(suppliers))[0];
    const items = await db.select().from(packagingItems);
    const po = await createPo(db, { supplierId: sup.id, lines: [{ itemId: items[0].id, qty: 10, unitCost: 1 }], by: "buyer@test" });
    await expect(setImportDetails(db, po.id, { sourcing: "import", origin: "", port: "Mombasa", shipDate: null, eta: "2026-12-20", clearance: "pending" })).rejects.toThrow(/origin/i);
    await expect(setImportDetails(db, po.id, { sourcing: "import", origin: "Ningbo, China", port: "Mombasa", shipDate: null, eta: null, clearance: "pending" })).rejects.toThrow(/ETA/);
    await expect(setImportDetails(db, po.id, { sourcing: "import", origin: "Ningbo, China", port: "Mombasa", shipDate: "2026-12-21", eta: "2026-12-20", clearance: "pending" })).rejects.toThrow(/before/);
    await setImportDetails(db, po.id, { sourcing: "import", origin: "Ningbo, China", port: "Mombasa", shipDate: "2026-11-20", eta: "2026-12-20", clearance: "lodged" });
    const after = (await db.query.purchaseOrders.findFirst({ where: eq(purchaseOrders.id, po.id) }))!;
    expect(after).toMatchObject({ sourcing: "import", origin: "Ningbo, China", port: "Mombasa", shipDate: "2026-11-20", eta: "2026-12-20", clearance: "lodged" });
  });

  it("pushes a job whose packaging comes on a late import, and flags its order", async () => {
    const job = (await db.select().from(shopOrders)).find((s) => s.status === "planned" && s.plannedStart);
    expect(job).toBeTruthy();
    const needs = await materialsNeeded(db, job!.packSizeId, job!.units);
    expect(needs.length).toBeGreaterThan(0);
    // Nothing in stock: the job waits on what is ordered.
    for (const n of needs) await db.update(packagingItems).set({ onHand: 0 }).where(eq(packagingItems.id, n.itemId));
    const sup = (await db.select().from(suppliers))[0];
    const start = job!.plannedStart!.toISOString().slice(0, 10);
    const eta = new Date(Date.parse(`${job!.cargoCutoffOn}T00:00:00Z`) + 5 * 86_400_000).toISOString().slice(0, 10);
    const po = await createPo(db, { supplierId: sup.id, lines: needs.map((n) => ({ itemId: n.itemId, qty: n.need * 10, unitCost: 1 })), by: "buyer@test" });
    await markPoOrdered(db, po.id, TODAY);
    await setImportDetails(db, po.id, { sourcing: "import", origin: "Ningbo, China", port: "Mombasa", shipDate: TODAY, eta, clearance: "pending" });

    const view = await inboundVsPlan(db, TODAY);
    const row = view.jobs.find((j) => j.job.id === job!.id)!;
    expect(row.plan.status).toBe("import_late");
    expect(row.plan.newStart! > start).toBe(true);
    expect(row.plan.atRisk).toBe(true);
    const order = view.orders.find((o) => o.order.id === job!.orderId)!;
    expect(order.atRisk).toBe(true);
    expect(order.finalOn! > job!.cargoCutoffOn).toBe(true);
  });
});
