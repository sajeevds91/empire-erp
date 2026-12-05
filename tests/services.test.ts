import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { blends, customers, lots, orders, packSizes } from "@/db/schema";
import { seedBasics } from "@/demo/basics";
import { agentLogFollowUp, agentOrderStatus, agentPlaceOrder, findAgentCustomer } from "@/services/agent";
import { importGeneralReport } from "@/services/auction-import";
import { kenyaCompanyId } from "@/services/company";
import { listFollowUps } from "@/services/follow-ups";
import { addLine, allocateOrder, createOrder, getOrder, issuePi, piCheck, releaseAllocation } from "@/services/orders";
import { directorsView } from "@/services/pnl";
import { authenticate, createUser, resetPassword } from "@/services/users";

let db: Db;
let companyId: number;

beforeAll(async () => {
  db = await memoryDb();
  await seedBasics(db);
  companyId = await kenyaCompanyId(db);
});

const byCode = async (code: string) => (await db.query.customers.findFirst({ where: eq(customers.code, code) }))!;
const blend = async (code: string) => (await db.query.blends.findFirst({ where: eq(blends.code, code) }))!;
const pack = async (code: string) => (await db.query.packSizes.findFirst({ where: eq(packSizes.code, code) }))!;

describe("auction import", () => {
  const table = [
    ["Sale No", "Sale Date", "Broker", "Broker Lot", "Garden", "Grade", "Net Kg", "Price", "Buyer"],
    ["2026/48", "2026-12-01", "BRK", "9001", "G1", "BP1", 1200, 3, "Empire Kenya EPZ Ltd"],
    ["2026/48", "2026-12-01", "BRK", "9002", "G2", "PF1", 1300, 3.2, "Someone Else"],
  ];
  it("adds our lots once, at landed cost, pending QC", async () => {
    const first = await importGeneralReport(db, { fileName: "a.xlsx", table, expectedRows: 2, by: "t", companyId });
    expect(first).toMatchObject({ rowsRead: 2, pricesAdded: 2, lotsAdded: 1, duplicates: 0, countMatches: true });
    const again = await importGeneralReport(db, { fileName: "a.xlsx", table, by: "t", companyId });
    expect(again).toMatchObject({ pricesAdded: 0, lotsAdded: 0, duplicates: 2 });
    const lot = await db.query.lots.findFirst({ where: eq(lots.brokerLot, "9001") });
    expect(lot).toMatchObject({ qcStatus: "pending", costPerKg: 3.059, levyPerKg: 0.024 });
  });
});

describe("order to PI to stock", () => {
  it("blocks a low-margin PI, lets a director override with a reason, then allocates FIFO", async () => {
    const c = await byCode("DEMO-PK");
    const o = await createOrder(db, { companyId, customerId: c.id, incoterm: "FOB", requiredDelivery: "2027-03-01", by: "sales@x" });
    await expect(addLine(db, { orderId: o.id, blendId: (await blend("EK-BRIGHT")).id, packSizeId: (await pack("SACK-50")).id, units: 10, pricePerKg: 4, by: "s" })).rejects.toThrow(/not approved/);
    await expect(addLine(db, { orderId: o.id, blendId: (await blend("EK-STRONG")).id, packSizeId: (await pack("TB-100x2G")).id, units: 10, pricePerKg: 4, by: "s" })).rejects.toThrow(/is for teabag/);
    const line = await addLine(db, { orderId: o.id, blendId: (await blend("EK-STRONG")).id, packSizeId: (await pack("SACK-50")).id, kg: 1990, pricePerKg: 3.1, by: "s" });
    expect(line.units).toBe(40);
    expect(line.kg).toBe(2000);

    const check = await piCheck(db, o.id);
    expect(check.canIssue).toBe(false);
    await expect(issuePi(db, { orderId: o.id, by: "sales@x", canOverride: false })).rejects.toThrow(/PI blocked/);
    await expect(issuePi(db, { orderId: o.id, by: "dir@x", canOverride: true, overrideReason: "short" })).rejects.toThrow(/10 characters/);
    const pi = await issuePi(db, { orderId: o.id, by: "dir@x", canOverride: true, overrideReason: "Strategic first order with this buyer" });
    expect(pi.overrideReason).toMatch(/Strategic/);
    expect(pi.piNo).toMatch(/^EKL-PI-\d{4}-0001$/);

    const planned = await allocateOrder(db, o.id, "coord@x");
    // 40% BP1 = 800 kg from the oldest BP1 lot (2,400 kg, 6 Oct sale)
    const bp1 = planned.filter((p) => p.kg === 800);
    expect(bp1).toHaveLength(1);
    const lot = await db.query.lots.findFirst({ where: eq(lots.id, bp1[0].lotId) });
    expect(lot?.saleDate).toBe("2026-10-06");
    expect(lot?.remainingKg).toBe(1600);

    await releaseAllocation(db, o.id, "coord@x");
    expect((await db.query.lots.findFirst({ where: eq(lots.id, bp1[0].lotId) }))?.remainingKg).toBe(2400);
    expect((await getOrder(db, o.id))?.order.status).toBe("pi_issued");

    const fus = await listFollowUps(db, { customerId: c.id });
    expect(fus.some((f) => f.f.orderId === o.id && f.f.owner === "agent" && /PI/.test(f.f.reason))).toBe(true);
  });

  it("refuses allocation when QC-passed stock is short and changes nothing", async () => {
    const c = await byCode("DEMO-UK");
    const o = await createOrder(db, { companyId, customerId: c.id, incoterm: "FOB", requiredDelivery: "2027-03-01", by: "s" });
    await addLine(db, { orderId: o.id, blendId: (await blend("EK-STRONG")).id, packSizeId: (await pack("SACK-50")).id, units: 400, pricePerKg: 9, by: "s" });
    await issuePi(db, { orderId: o.id, by: "s", canOverride: true, overrideReason: "Test override for credit limit" });
    const before = await db.select().from(lots);
    await expect(allocateOrder(db, o.id, "c")).rejects.toThrow(/Not enough QC-passed stock/);
    expect(await db.select().from(lots)).toEqual(before);
  });
});

describe("voice agent", () => {
  it("finds the customer by link or phone and keeps them to their own orders", async () => {
    const c = await byCode("DEMO-PK");
    expect((await findAgentCustomer(db, { token: c.portalToken! }))?.id).toBe(c.id);
    expect((await findAgentCustomer(db, { phone: "0300 000 0000" }))?.id).toBe(c.id);
    expect(await findAgentCustomer(db, { token: "not-a-real-token-xyz" })).toBeNull();

    const r = await agentPlaceOrder(
      db,
      c.id,
      { items: [{ blendCode: "ek-strong", units: 20, targetPricePerKg: 3.9 }, { blendCode: "EK-TB-CLASSIC", units: 50 }], destination: "Karachi" },
      companyId,
    );
    expect(r.linesCreated).toEqual(["EK-STRONG"]);
    expect(r.waitingForPrice).toEqual(["EK-TB-CLASSIC"]);
    const o = (await db.query.orders.findFirst({ where: eq(orders.orderNo, r.orderNo) }))!;
    expect(o.source).toBe("agent");
    expect(o.requestedItems).toHaveLength(2);

    await expect(agentPlaceOrder(db, c.id, { items: [{ blendCode: "EK-BRIGHT", units: 1 }] }, companyId)).rejects.toThrow(/approved blend/);
    const other = await byCode("DEMO-UK");
    expect(await agentOrderStatus(db, other.id, r.orderNo)).toBeNull();
    expect((await agentOrderStatus(db, c.id, r.orderNo.toLowerCase()))?.status).toBe("Enquiry");
  });

  it("closes a follow-up and books the next one, or hands to sales", async () => {
    const c = await byCode("DEMO-PK");
    const open = await listFollowUps(db, { customerId: c.id });
    const target = open[0].f;
    const r = await agentLogFollowUp(db, c.id, { followUpId: target.id, outcome: "Wants to talk about price", needsPerson: true });
    expect(r.closed).toBe(target.id);
    const after = await listFollowUps(db, { customerId: c.id });
    expect(after.find((f) => f.f.id === r.next!.id)?.f.owner).toBe("sales");
    const other = await byCode("DEMO-EG");
    await expect(agentLogFollowUp(db, other.id, { followUpId: after[0].f.id, outcome: "x" })).rejects.toThrow(/not on this customer/);
  });
});

describe("users", () => {
  it("locks after five wrong passwords and resets end old passwords", async () => {
    const { user } = await createUser(db, { email: "Sales@Example.com", name: "S", role: "sales", password: "a-long-password-1" });
    expect((await authenticate(db, "sales@example.com", "a-long-password-1")).ok).toBe(true);
    for (let i = 0; i < 4; i++) expect(await authenticate(db, "sales@example.com", "nope-nope-nope")).toEqual({ ok: false, reason: "invalid" });
    expect(await authenticate(db, "sales@example.com", "nope-nope-nope")).toEqual({ ok: false, reason: "locked" });
    expect(await authenticate(db, "sales@example.com", "a-long-password-1")).toEqual({ ok: false, reason: "locked" });
    const { password } = await resetPassword(db, user.id);
    const r = await authenticate(db, "sales@example.com", password);
    expect(r.ok && r.user.mustChangePassword).toBe(true);
    expect(r.ok && r.user.sessionVersion).toBe(2);
  });
});

describe("directors' view", () => {
  it("benchmarks the seeded May 2026 P&L", async () => {
    const v = await directorsView(db);
    expect(v?.kenya.period).toBe("2026-05");
    expect(v?.benchmark?.companyCode).toBe("ETL");
    expect(v?.flags.map((f) => f.id)).toContain("finance-cost");
  });
});
