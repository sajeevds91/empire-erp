import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { blends, customers, orders, packSizes, shopOrders } from "@/db/schema";
import { BASE_DAY, seedBasics } from "@/demo/basics";
import { addDays } from "@/domain/dates";
import { EXPORT_DOCS } from "@/domain/finance";
import { kenyaCompanyId } from "@/services/company";
import { approveBill, listInvoices, recordPayment, saveBill, setBillEtims } from "@/services/finance";
import { convertLead, ensureCompliancePeriod, listCompliance, saveLead } from "@/services/leads";
import { addLine, allocateOrder, createOrder, issuePi } from "@/services/orders";
import { payrollPreview, recordMuster, saveEmployee } from "@/services/people";
import { createPo, markPoOrdered, receivePo, savePackagingItem, saveSupplier, setBomLine } from "@/services/procurement";
import {
  createShopOrders,
  finishShopOrder,
  logDowntime,
  planningBoard,
  refreshMaterials,
  releaseShopOrder,
  saveMachine,
  startShopOrder,
} from "@/services/production";
import { recordPreShipmentQc } from "@/services/quality";
import { addOrderToShipment, createShipment, getShipment, markShipped, recordDoc, setShipmentStatus, updateShipment } from "@/services/shipping";

const TODAY = BASE_DAY;
let db: Db;
let companyId: number;
let sackItem: number;

const one = async <T,>(p: Promise<T[]>) => (await p)[0];
const blendId = async (code: string) => (await one(db.select().from(blends).where(eq(blends.code, code)))).id;
const packId = async (code: string) => (await one(db.select().from(packSizes).where(eq(packSizes.code, code)))).id;
const cust = async (code: string) => one(db.select().from(customers).where(eq(customers.code, code)));

/** An order with one line of 50 kg sacks, allocated, ready for production. */
async function allocatedOrder(units: number, shipBy = addDays(TODAY, 10), code = "DEMO-UK") {
  const c = await cust(code);
  const o = await createOrder(db, { companyId, customerId: c.id, incoterm: "FOB", shipBy, requiredDelivery: "2027-03-01", by: "t" });
  await addLine(db, { orderId: o.id, blendId: await blendId("EK-STRONG"), packSizeId: await packId("SACK-50"), units, pricePerKg: 4, by: "t" });
  await issuePi(db, { orderId: o.id, by: "t", canOverride: true, overrideReason: "test override, director ok" });
  await allocateOrder(db, o.id, "t");
  return o.id;
}

beforeAll(async () => {
  db = await memoryDb();
  await seedBasics(db);
  companyId = await kenyaCompanyId(db);
  await saveSupplier(db, { code: "S1", name: "Sack supplier", kind: "packaging", etimsStatus: "registered" });
  const s1 = (await db.query.suppliers.findFirst())!.id;
  await savePackagingItem(db, { code: "SK50", name: "Sack 50", kind: "sack", unit: "pcs", onHand: 30, reorderLevel: 10, unitCost: 100, supplierId: s1 });
  sackItem = (await db.query.packagingItems.findFirst())!.id;
  await setBomLine(db, await packId("SACK-50"), sackItem, 1);
  await saveMachine(db, { code: "B1", name: "Blender", workCentre: "bulk_blending", rateUnit: "kg_h", ratedSpeed: 100, crewSize: 4 });
}, 60_000);

describe("production planning", () => {
  it("schedules a shop order back from the cargo cut-off less the inspection day", async () => {
    const id = await allocatedOrder(20);
    const [s] = await createShopOrders(db, id, "t", TODAY);
    expect(s).toMatchObject({ kg: 1000, cargoCutoffOn: addDays(TODAY, 10), inspectionOn: addDays(TODAY, 9) });
    const fresh = (await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, s.id) }))!;
    // 100 kg/h x 80% = 80 kg/h: 1000 kg is 12.5 h, finishing on the inspection day.
    expect(fresh.plannedFinish!.toISOString().slice(0, 10)).toBe(addDays(TODAY, 9));
    expect(fresh.late).toBe(false);
  });

  it("blocks release while packaging is short, then releases once a PO is received", async () => {
    const id = await allocatedOrder(40); // needs 40 sacks; 30 on hand, 20 already promised
    const [s] = await createShopOrders(db, id, "t", TODAY);
    await expect(releaseShopOrder(db, s.id, "t", TODAY)).rejects.toThrow(/Packaging materials/);
    const sup = (await db.query.suppliers.findFirst())!.id;
    const po = await createPo(db, { supplierId: sup, lines: [{ itemId: sackItem, qty: 100, unitCost: 100 }], by: "t" });
    await markPoOrdered(db, po.id, TODAY);
    await receivePo(db, po.id, TODAY, { photoFor: (l) => `po/${po.id}/line-${l}` });
    await refreshMaterials(db, TODAY); // the receive-PO screen action does this
    const job = (await planningBoard(db, TODAY)).board[0].jobs.find((j) => j.s.id === s.id)!;
    expect(job.blockers).toEqual([]);
    await releaseShopOrder(db, s.id, "t", TODAY);
    const item = (await db.query.packagingItems.findFirst())!;
    expect(item.onHand).toBe(30 + 100 - 40);
  });

  it("blocks release when the blend loses its approval", async () => {
    const id = await allocatedOrder(4);
    const [s] = await createShopOrders(db, id, "t", TODAY);
    const b = await blendId("EK-STRONG");
    await db.update(blends).set({ status: "draft" }).where(eq(blends.id, b));
    await expect(releaseShopOrder(db, s.id, "t", TODAY)).rejects.toThrow(/not approved/);
    await db.update(blends).set({ status: "approved" }).where(eq(blends.id, b));
  });

  it("re-plans when a breakdown is logged and flags the job late", async () => {
    const id = await allocatedOrder(12, addDays(TODAY, 2));
    const [s] = await createShopOrders(db, id, "t", TODAY);
    expect((await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, s.id) }))!.late).toBe(false);
    const m = (await db.query.machines.findFirst())!;
    await logDowntime(db, { machineId: m.id, startsOn: TODAY, endsOn: addDays(TODAY, 3), reason: "breakdown", by: "t" }, TODAY);
    expect((await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, s.id) }))!.late).toBe(true);
    const plan = await planningBoard(db, TODAY);
    expect(plan.board[0].utilisationWeek).toBeGreaterThan(0);
  });

  it("moves the order to in production, then packed when every shop order is done", async () => {
    const id = await allocatedOrder(2);
    const [s] = await createShopOrders(db, id, "t", TODAY);
    await releaseShopOrder(db, s.id, "t", TODAY);
    await startShopOrder(db, s.id, "t", TODAY);
    expect((await db.query.orders.findFirst({ where: eq(orders.id, id) }))!.status).toBe("in_production");
    await expect(finishShopOrder(db, s.id, 500, "t", TODAY)).rejects.toThrow(/kg packed/);
    await finishShopOrder(db, s.id, 99, "t", TODAY);
    const done = (await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, s.id) }))!;
    expect(done).toMatchObject({ status: "done", kgOut: 99, lossPct: 1 });
    expect((await db.query.orders.findFirst({ where: eq(orders.id, id) }))!.status).toBe("packed");
  });
});

describe("shipping", () => {
  it("needs all five documents and packed orders, works out the levy and raises invoices", async () => {
    const id = await allocatedOrder(2, addDays(TODAY, 5), "DEMO-PK");
    const sh = await createShipment(db, { containerSize: "20", cutoffOn: addDays(TODAY, 5), vessel: "Test vessel" });
    await addOrderToShipment(db, sh.id, id, "t");
    await expect(addOrderToShipment(db, sh.id, id, "t")).rejects.toThrow(/already on a shipment/);
    await setShipmentStatus(db, sh.id, "booked");
    await expect(setShipmentStatus(db, sh.id, "loaded")).rejects.toThrow(/container number/);
    await updateShipment(db, sh.id, { containerNo: "TEST 123" });
    await setShipmentStatus(db, sh.id, "loaded");
    await expect(markShipped(db, sh.id, "t", TODAY)).rejects.toThrow(/Record these documents/);
    for (const d of EXPORT_DOCS) await recordDoc(db, sh.id, d.code, `REF-${d.code}`, "t");
    await expect(markShipped(db, sh.id, "t", TODAY)).rejects.toThrow(/Not packed yet/);

    const [s] = await createShopOrders(db, id, "t", TODAY);
    await releaseShopOrder(db, s.id, "t", TODAY);
    await startShopOrder(db, s.id, "t", TODAY);
    await finishShopOrder(db, s.id, 100, "t", TODAY);

    const detail = (await getShipment(db, sh.id))!;
    // Bulk is liable: 0.8% of the auction value of the allocated lots.
    expect(detail.levy).toBeGreaterThan(0);
    expect(detail.levy).toBeCloseTo(detail.orders[0].lines[0].auctionValue * 0.008, 2);

    // Packed tea needs a passing pre-shipment check under the moisture limit before it sails.
    await expect(markShipped(db, sh.id, "t", TODAY)).rejects.toThrow(/pre-shipment check/);
    await recordPreShipmentQc(db, { shopOrderId: s.id, result: "passed", moisturePct: 6, by: "t" });
    const invs = await markShipped(db, sh.id, "t", TODAY);
    expect(invs).toHaveLength(1);
    expect(invs[0]).toMatchObject({ amount: 400, dueOn: TODAY, status: "open" });
    expect((await db.query.orders.findFirst({ where: eq(orders.id, id) }))!.status).toBe("shipped");
  });
});

describe("finance", () => {
  it("won't approve a supplier bill without an eTIMS number", async () => {
    const sup = (await db.query.suppliers.findFirst())!.id;
    const id = await saveBill(db, { billNo: "B-1", supplierId: sup, kind: "other", issuedOn: TODAY, dueOn: TODAY, currency: "KES", amount: 1000 });
    await expect(approveBill(db, id, "t")).rejects.toThrow(/eTIMS/);
    await setBillEtims(db, id, "ETIMS-1");
    await approveBill(db, id, "t");
  });

  it("payments update the invoice and the customer's balance, and refuse over-payment", async () => {
    const pk = await cust("DEMO-PK");
    const [inv] = (await listInvoices(db, { customerId: pk.id, openOnly: true })).map((r) => r.inv);
    expect((await cust("DEMO-PK")).outstanding).toBe(inv.amount);
    await expect(recordPayment(db, { invoiceId: inv.id, amount: inv.amount + 1, method: "bank", paidOn: TODAY, by: "t" })).rejects.toThrow();
    await recordPayment(db, { invoiceId: inv.id, amount: 150, method: "mpesa", ref: "QX1", paidOn: TODAY, by: "t" });
    expect((await cust("DEMO-PK")).outstanding).toBe(inv.amount - 150);
    await recordPayment(db, { invoiceId: inv.id, amount: inv.amount - 150, method: "bank", paidOn: TODAY, by: "t" });
    expect((await listInvoices(db, { customerId: pk.id })).find((r) => r.inv.id === inv.id)!.inv.status).toBe("paid");
    expect((await cust("DEMO-PK")).outstanding).toBe(0);
  });
});

describe("people", () => {
  it("pays casuals for the days in the muster", async () => {
    const id = await saveEmployee(db, { staffNo: "C1", name: "Casual one", kind: "casual", department: "Production", payBasis: "daily", rate: 800, payMethod: "mpesa" });
    await expect(saveEmployee(db, { staffNo: "C2", name: "Wrong", kind: "casual", department: "Production", payBasis: "monthly", rate: 800 })).rejects.toThrow(/by the day/);
    for (const d of [1, 2, 3]) await recordMuster(db, { workDate: `2026-12-0${d}`, shift: "day", employeeIds: [id], by: "t" });
    await recordMuster(db, { workDate: "2026-12-01", shift: "day", employeeIds: [id], by: "t" }); // same day again: no double count
    const p = await payrollPreview(db, "2026-12");
    const row = p.rows.find((r) => r.employee.id === id)!;
    expect(row.daysWorked).toBe(3);
    expect(row.slip.gross).toBe(2400);
    expect(p.totals.mpesa).toBe(row.slip.net);
  });
});

describe("leads and compliance", () => {
  it("converts a lead into a customer once", async () => {
    const id = await saveLead(db, { company: "Demo Prospect Ltd", source: "trade_fair", country: "Kenya" });
    const c = await convertLead(db, id);
    expect(c.code).toBe("DEMOPR");
    await expect(convertLead(db, id)).rejects.toThrow(/already a customer/);
    expect((await db.query.leads.findFirst({ where: (l, { eq: e }) => e(l.id, id) }))!.stage).toBe("won");
  });

  it("creates a month's checklist once", async () => {
    await ensureCompliancePeriod(db, "2026-11");
    await ensureCompliancePeriod(db, "2026-11");
    const items = await listCompliance(db, "2026-12-01", "2026-12-31");
    expect(items.filter((i) => i.code === "paye")).toHaveLength(1);
    expect(items.find((i) => i.code === "tbk_levy")!.dueOn).toBe("2026-12-10");
  });
});
