import { beforeAll, describe, expect, it } from "vitest";
import { memoryDb, type Db } from "@/db/client";
import { seedDemo } from "@/demo/seed";
import { companyDashboard } from "@/services/dashboard";
import { listOrders } from "@/services/orders";
import { planningBoard } from "@/services/production";
import { listShipments } from "@/services/shipping";
import { receivables } from "@/services/finance";
import { customerAccount } from "@/services/portal";
import { customers } from "@/db/schema";
import { eq } from "drizzle-orm";

const TODAY = "2026-12-05";
let db: Db;

beforeAll(async () => {
  db = await memoryDb();
  await seedDemo(db, TODAY);
}, 120_000);

describe("demo company", () => {
  it("has orders at every stage", async () => {
    const all = await listOrders(db);
    const stages = new Set(all.map((r) => r.order.status));
    for (const s of ["enquiry", "confirmed", "pi_issued", "allocated", "in_production", "packed", "shipped", "closed"]) expect(stages).toContain(s);
    expect(all.length).toBe(15);
  });
  it("plans production with a breakdown, a late job and a blocked job", async () => {
    const plan = await planningBoard(db, TODAY, 21);
    const jobs = plan.board.flatMap((b) => b.jobs);
    expect(plan.board).toHaveLength(4);
    expect(plan.board.some((b) => b.downtime.some((d) => d.reason === "breakdown"))).toBe(true);
    expect(jobs.some((j) => j.blockers.some((x) => x.includes("Packaging")))).toBe(true);
    expect(jobs.some((j) => j.s.status === "running")).toBe(true);
  });
  it("has five shipments and ageing receivables", async () => {
    expect(await listShipments(db)).toHaveLength(5);
    const r = await receivables(db, TODAY);
    expect(r.overdue).toBeGreaterThan(0);
    expect(r.total["90+"]).toBeGreaterThan(0);
  });
  it("feeds the whole-company dashboard", async () => {
    const d = await companyDashboard(db, { today: TODAY, withPnl: true });
    expect(d.flow.map((f) => f.key)).toEqual(["bought", "stock", "allocated", "production", "packed", "shipped"]);
    expect(d.flow.find((f) => f.key === "stock")!.kg).toBeGreaterThan(0);
    expect(d.people.headcount).toBe(13);
    expect(d.people.casualsToday).toBeGreaterThan(0);
    expect(d.compliance.length).toBeGreaterThan(0);
    expect(d.pnl).not.toBeNull();
  });
  it("shows a customer only their own shipments and invoices", async () => {
    const [pk] = await db.select().from(customers).where(eq(customers.code, "DEMO-PK"));
    const acc = await customerAccount(db, pk.id, TODAY);
    const all = await listOrders(db);
    expect(acc.shipments.length + acc.invoices.length).toBeGreaterThan(0);
    const mine = new Set(all.filter((r) => r.order.customerId === pk.id).map((r) => r.order.orderNo));
    for (const s of acc.shipments) for (const o of s.orders) expect(mine.has(o)).toBe(true);
    for (const s of acc.shipments) if (s.status === "booked" || s.status === "loaded") expect(s.blNo).toBeNull();
    expect(acc.balance).toBeCloseTo(acc.invoices.reduce((t, i) => t + i.balance, 0));
    expect(Object.keys(acc.invoices[0] ?? {})).not.toContain("cost");
  });
});
