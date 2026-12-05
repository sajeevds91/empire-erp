import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { blends, customers, machines, orderEvents, orders, packSizes } from "@/db/schema";
import { seedBasics } from "@/demo/basics";
import { kenyaCompanyId } from "@/services/company";
import { addLine, createOrder, setDeliveryDate, setLineMachine, setOwner } from "@/services/orders";
import { saveMachine } from "@/services/production";
import { createUser } from "@/services/users";

let db: Db;
let companyId: number;
let blender: number;
let bagger: number;
let aisha: number;
let brian: number;

beforeAll(async () => {
  db = await memoryDb();
  await seedBasics(db);
  companyId = await kenyaCompanyId(db);
  await saveMachine(db, { code: "BLD-T", name: "Blender T", workCentre: "bulk_blending", rateUnit: "kg_h", ratedSpeed: 400 });
  await saveMachine(db, { code: "TBM-T", name: "Bagger T", workCentre: "tea_bagging", rateUnit: "bags_min", ratedSpeed: 250, bagGrams: 2 });
  blender = (await db.query.machines.findFirst({ where: eq(machines.code, "BLD-T") }))!.id;
  bagger = (await db.query.machines.findFirst({ where: eq(machines.code, "TBM-T") }))!.id;
  aisha = (await createUser(db, { email: "aisha@test.local", name: "Aisha Test", role: "sales", password: "a-long-test-password" })).user.id;
  brian = (await createUser(db, { email: "brian@test.local", name: "Brian Test", role: "sales", password: "a-long-test-password" })).user.id;
});

const byCode = async (code: string) => (await db.query.customers.findFirst({ where: eq(customers.code, code) }))!;
const blend = async (code: string) => (await db.query.blends.findFirst({ where: eq(blends.code, code) }))!;
const pack = async (code: string) => (await db.query.packSizes.findFirst({ where: eq(packSizes.code, code) }))!;

describe("order control: owners, delivery dates, machines", () => {
  it("a staff order needs a required delivery date; an agent enquiry may leave it empty", async () => {
    const c = await byCode("DEMO-PK");
    await expect(createOrder(db, { companyId, customerId: c.id, incoterm: "FOB", by: "s" })).rejects.toThrow("Enter the required delivery date.");
    const agent = await createOrder(db, { companyId, customerId: c.id, incoterm: "FOB", source: "agent", by: "agent" });
    expect(agent.requiredDelivery).toBeNull();
  });

  it("the owner defaults from the customer", async () => {
    const c = await byCode("DEMO-EG");
    await db.update(customers).set({ ownerId: aisha }).where(eq(customers.id, c.id));
    const o = await createOrder(db, { companyId, customerId: c.id, incoterm: "FOB", requiredDelivery: "2027-01-20", by: "s" });
    expect(o.ownerId).toBe(aisha);
    expect(o.lastActionAt).not.toBeNull();
  });

  it("refuses a tea-bag blend on a blender, accepts it on a tea bag machine", async () => {
    const c = await byCode("DEMO-PK");
    const o = await createOrder(db, { companyId, customerId: c.id, incoterm: "FOB", requiredDelivery: "2027-01-20", by: "s" });
    const tb = await blend("EK-TB-CLASSIC");
    const p = await pack("TB-100x2G");
    await expect(addLine(db, { orderId: o.id, blendId: tb.id, packSizeId: p.id, units: 10, pricePerKg: 6, machineId: blender, by: "s" })).rejects.toThrow(
      "Blender T can't make EK-TB-CLASSIC: wrong work centre.",
    );
    const line = await addLine(db, { orderId: o.id, blendId: tb.id, packSizeId: p.id, units: 10, pricePerKg: 6, machineId: bagger, by: "s" });
    expect(line.machineId).toBe(bagger);
    await expect(setLineMachine(db, line.id, blender, "s")).rejects.toThrow(/wrong work centre/);
  });

  it("changing the delivery date, machine or owner writes a change event with old and new", async () => {
    const c = await byCode("DEMO-PK");
    const o = await createOrder(db, { companyId, customerId: c.id, incoterm: "FOB", requiredDelivery: "2027-01-20", by: "s" });
    const line = await addLine(db, { orderId: o.id, blendId: (await blend("EK-STRONG")).id, packSizeId: (await pack("SACK-50")).id, units: 40, pricePerKg: 4, by: "s" });
    await setDeliveryDate(db, o.id, "2027-02-03", "aisha@test.local");
    await setLineMachine(db, line.id, blender, "aisha@test.local");
    await setOwner(db, o.id, brian, "dir@test.local");
    const ev = await db.select().from(orderEvents).where(and(eq(orderEvents.orderId, o.id), eq(orderEvents.kind, "change")));
    const text = ev.map((e) => e.message).join("\n");
    expect(text).toContain("2027-01-20");
    expect(text).toContain("2027-02-03");
    expect(text).toContain("Blender T");
    expect(text).toContain("Brian Test");
    const after = await db.query.orders.findFirst({ where: eq(orders.id, o.id) });
    expect(after).toMatchObject({ requiredDelivery: "2027-02-03", ownerId: brian });
  });
});

import { orderBottlenecks, type OrderFacts } from "@/domain/bottlenecks";

const TODAY = "2026-12-05";
const base: OrderFacts = {
  status: "confirmed",
  requiredDelivery: "2027-01-30",
  hasPi: false,
  allocatedKg: 0,
  kg: 1000,
  shopOrders: [],
  linesWithoutMachine: 0,
  lastActionAt: "2026-12-04T09:00:00Z",
  overdueFollowUps: 0,
};
const codes = (f: Partial<OrderFacts>) => orderBottlenecks({ ...base, ...f }, TODAY).map((b) => b.code);

describe("order bottlenecks", () => {
  it("confirmed without a PI", () => expect(codes({})).toEqual(["no_pi"]));
  it("PI issued but stock not allocated", () => expect(codes({ status: "pi_issued", hasPi: true })).toEqual(["not_allocated"]));
  it("allocated but not planned", () => expect(codes({ status: "allocated", hasPi: true, allocatedKg: 1000 })).toEqual(["not_planned"]));
  it("no delivery date", () => expect(codes({ requiredDelivery: null })).toContain("no_delivery_date"));
  it("a line or shop order with no machine", () => {
    expect(codes({ linesWithoutMachine: 1 })).toContain("no_machine");
    expect(codes({ status: "in_production", hasPi: true, allocatedKg: 1000, shopOrders: [{ status: "planned", materialsCompleteOn: "2026-12-06", machineId: null, plannedFinish: null }] })).toContain("no_machine");
  });
  it("planned shop order with packaging not in", () =>
    expect(codes({ status: "allocated", hasPi: true, allocatedKg: 1000, shopOrders: [{ status: "planned", materialsCompleteOn: null, machineId: 1, plannedFinish: "2026-12-10T12:00:00Z" }] })).toEqual(["packaging_short"]));
  it("unattended for five days or more", () => {
    expect(codes({ lastActionAt: "2026-11-30T09:00:00Z" })).toContain("unattended");
    expect(codes({ lastActionAt: "2026-12-01T09:00:00Z" })).not.toContain("unattended");
  });
  it("overdue follow-ups", () => expect(codes({ overdueFollowUps: 2 })).toContain("follow_up_overdue"));
  it("delivery at risk when production finishes too late", () => {
    const so = { status: "planned", materialsCompleteOn: "2026-12-06", machineId: 1, plannedFinish: "2027-01-30T10:00:00Z" };
    const b = orderBottlenecks({ ...base, status: "in_production", hasPi: true, allocatedKg: 1000, shopOrders: [so] }, TODAY);
    expect(b.map((x) => x.code)).toEqual(["delivery_at_risk"]);
    expect(b[0].severity).toBe("bad");
  });
  it("closed, cancelled and shipped orders raise none", () => {
    for (const status of ["closed", "cancelled", "shipped"]) expect(codes({ status, requiredDelivery: null, lastActionAt: "2026-01-01T00:00:00Z" })).toEqual([]);
  });
});

import { salesDashboard } from "@/services/sales";

describe("sales dashboard", () => {
  it("splits orders by owner and compares this month with last month", async () => {
    const dash = await memoryDb();
    await seedBasics(dash);
    const cid = await kenyaCompanyId(dash);
    const a = (await createUser(dash, { email: "a@t.local", name: "Ann Sales", role: "sales", password: "a-long-test-password" })).user.id;
    const b = (await createUser(dash, { email: "b@t.local", name: "Ben Sales", role: "sales", password: "a-long-test-password" })).user.id;
    const pk = (await dash.query.customers.findFirst({ where: eq(customers.code, "DEMO-PK") }))!;
    const strong = (await dash.query.blends.findFirst({ where: eq(blends.code, "EK-STRONG") }))!;
    const sack = (await dash.query.packSizes.findFirst({ where: eq(packSizes.code, "SACK-50") }))!;
    const mk = async (owner: number, created: string, units: number, delivery = "2027-02-01") => {
      const o = await createOrder(dash, { companyId: cid, customerId: pk.id, incoterm: "FOB", ownerId: owner, requiredDelivery: delivery, by: "t" });
      await addLine(dash, { orderId: o.id, blendId: strong.id, packSizeId: sack.id, units, pricePerKg: 4, by: "t" });
      await dash.update(orders).set({ createdAt: new Date(`${created}T09:00:00Z`), lastActionAt: new Date(`${created}T09:00:00Z`) }).where(eq(orders.id, o.id));
      return o;
    };
    await mk(a, "2026-12-02", 100); // this month, 5,000 kg
    await mk(a, "2026-12-03", 40, "2026-12-09"); // this month, due this week
    await mk(a, "2026-11-10", 20); // last month, idle since → unattended
    await mk(b, "2026-11-20", 60);
    const cancelled = await mk(b, "2026-12-01", 10);
    await dash.update(orders).set({ status: "cancelled" }).where(eq(orders.id, cancelled.id));

    const rows = await salesDashboard(dash, "2026-12-05");
    const ann = rows.find((r) => r.owner?.name === "Ann Sales")!;
    const ben = rows.find((r) => r.owner?.name === "Ben Sales")!;
    expect(ann.thisMonth).toEqual({ kg: 7000, value: 28000, orders: 2 });
    expect(ann.lastMonth).toEqual({ kg: 1000, value: 4000, orders: 1 });
    expect(ben.thisMonth.orders).toBe(0);
    expect(ben.lastMonth).toEqual({ kg: 3000, value: 12000, orders: 1 });
    expect(ann.pending).toBe(3);
    expect(ann.dueThisWeek.map((o) => o.requiredDelivery)).toEqual(["2026-12-09"]);
    expect(ann.unattended).toHaveLength(1);
    expect(ann.bottlenecks.length).toBeGreaterThan(0);
    expect(rows.some((r) => r.owner === null)).toBe(true);
  });
});
