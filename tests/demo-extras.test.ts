import { beforeAll, describe, expect, it } from "vitest";
import { and, count, eq, inArray, isNull, like, lt } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { customerPos, invoices, shipments } from "@/db/schema";
import { seedDemo } from "@/demo/seed";
import { seedExtras } from "@/demo/extras";
import { addDays } from "@/domain/dates";
import { containersPackedByDay } from "@/services/containers";
import { listBalancers } from "@/services/stock";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkImage, localFileStore, type FileStore } from "@/lib/files";
import { listPos, listPackaging } from "@/services/procurement";
import { ensureBootstrapAdmin } from "@/services/users";
import { customerApplications, customers, customerUsers, screeningList } from "@/db/schema";
import { authenticateCustomer } from "@/services/customer-users";
import { portalRundown } from "@/services/customer-portal";
import { authenticate } from "@/services/users";
import { qboRecords } from "@/db/schema";
import { qboSummary } from "@/integrations/quickbooks/sync";

const TODAY = "2026-12-05";
process.env.DEMO_CUSTOMER_EMAIL = "buyer.pk@demo.example";
process.env.DEMO_CUSTOMER_PASSWORD = "Test-portal-pass-1";
process.env.DEMO_ACCOUNTS_EMAIL = "accounts@demo.example";
process.env.DEMO_ACCOUNTS_PASSWORD = "Test-accounts-pass-1";
let db: Db;
let store: FileStore;

beforeAll(async () => {
  db = await memoryDb();
  await seedDemo(db, TODAY);
  store = localFileStore(mkdtempSync(join(tmpdir(), "demo-photos-")));
  await seedExtras(db, TODAY, store);
}, 180_000);

describe("demo extras", () => {
  it("gives a year of packed containers, most weeks busy", async () => {
    const days = await containersPackedByDay(db, addDays(TODAY, -364), TODAY);
    const total = days.reduce((s, d) => s + d.containers, 0);
    expect(total).toBeGreaterThan(200);
    expect(total).toBeLessThan(400);
    // The history skips Sundays; only the base demo's own shipments may fall on one.
    const sundays = days.filter((d) => new Date(`${d.day}T00:00:00Z`).getUTCDay() === 0).reduce((s, d) => s + d.containers, 0);
    expect(sundays).toBeLessThanOrEqual(2);
  });

  it("every loaded, shipped or arrived shipment has a packed date", async () => {
    const rows = await db.select().from(shipments).where(isNull(shipments.loadedOn));
    expect(rows.every((s) => ["planned", "booked"].includes(s.status))).toBe(true);
  });

  it("creates the Indus 120-container contract once, even when run twice", async () => {
    await seedExtras(db, TODAY, store);
    const [{ n }] = await db.select({ n: count() }).from(customerPos);
    expect(n).toBe(2);
    const po = await db.query.customerPos.findFirst({ where: eq(customerPos.poNo, "ILT/PO/2026/014") });
    expect(po?.containers).toBe(120);
  });

  it("history invoices are mostly settled: only a few run late", async () => {
    const late = await db
      .select()
      .from(invoices)
      .where(and(like(invoices.etimsRef, "KRA-ETIMS-DEMO-H%"), eq(invoices.status, "open"), lt(invoices.dueOn, addDays(TODAY, -3))));
    expect(late.length).toBeGreaterThan(0);
    expect(late.length).toBeLessThanOrEqual(4);
  });
});

import { salesDashboard } from "@/services/sales";
import { orders, orderLines, users } from "@/db/schema";

describe("demo sales team", () => {
  it("adds three salespeople who own customers and orders, with dates and machines set", async () => {
    const team = await db.select().from(users).where(eq(users.role, "sales"));
    expect(team.map((u) => u.name).sort()).toEqual(expect.arrayContaining(["Aisha Hassan", "Brian Kiptoo", "Zawadi Mutiso"]));
    const rows = await salesDashboard(db, TODAY);
    const named = rows.filter((r) => r.owner && ["Aisha Hassan", "Brian Kiptoo", "Zawadi Mutiso"].includes(r.owner.name));
    expect(named).toHaveLength(3);
    expect(named.every((r) => r.thisMonth.orders + r.lastMonth.orders > 0)).toBe(true);
    expect(rows.flatMap((r) => r.unattended).length).toBeGreaterThanOrEqual(2);
    const open = await db.select().from(orders).where(inArray(orders.status, ["enquiry", "confirmed", "pi_issued", "allocated", "in_production", "packed"]));
    expect(open.filter((o) => o.source === "erp").every((o) => o.requiredDelivery)).toBe(true);
    const lines = await db.select().from(orderLines).where(inArray(orderLines.orderId, open.map((o) => o.id)));
    expect(lines.filter((l) => l.machineId).length).toBeGreaterThan(lines.length / 2);
  });
});

import { atRiskOrders, machineActuals, projectJobs } from "@/services/actuals";
import { productionLogs, shopOrders, machines as machinesT } from "@/db/schema";

describe("demo production actuals", () => {
  it("logs every running and done shop order, with tea bag machine 1 running slow", async () => {
    const jobs = await db.select().from(shopOrders).where(inArray(shopOrders.status, ["running", "done"]));
    const logs = await db.select().from(productionLogs);
    for (const j of jobs) expect(logs.some((l) => l.shopOrderId === j.id)).toBe(true);
    const acts = await machineActuals(db, addDays(TODAY, -14), TODAY);
    const tbm1 = acts.find((a) => a.machine.code === "TBM-1")!;
    const absolute = (tbm1.eff.efficiencyPct! / 100) * tbm1.machine.efficiencyPct;
    expect(absolute).toBeGreaterThan(58);
    expect(absolute).toBeLessThan(66);
  });

  it("the slow tea bag machine knocks the Felixstowe tea bag order past its cut-off", async () => {
    const proj = await projectJobs(db, TODAY);
    expect(proj.some((p) => p.machine.code === "TBM-1" && p.slipDays > 0)).toBe(true);
    const risk = await atRiskOrders(db, TODAY);
    const uk = risk.find((r) => r.order.customer === "Thamesbrook Tea Co");
    expect(uk?.job.machine.code).toBe("TBM-1");
    void machinesT;
  });

  it("keeps two blend balancers back, Felixstowe and Karachi, each traced to its purchases", async () => {
    const bs = await listBalancers(db);
    expect(bs).toHaveLength(2);
    expect(bs.map((b) => b.order?.customer).sort()).toEqual(["Indus Leaf Traders", "Thamesbrook Tea Co"].sort());
    for (const b of bs) expect(b.sources.reduce((t, s) => t + s.kg, 0)).toBeCloseTo(b.balance.kg, 6);
    expect(bs.some((b) => b.balance.remainingKg < b.balance.kg)).toBe(true);
  });

  it("gives every packaging item a reference photo and every received line a photo, all real PNGs", async () => {
    const items = await listPackaging(db);
    expect(items.every((i) => i.item.photoKey)).toBe(true);
    const lines = (await listPos(db)).flatMap((p) => p.lines).filter((l) => l.line.receivedQty !== null);
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) {
      const f = await store.get(l.line.photoKey!);
      expect(checkImage(f!.bytes, f!.contentType)).toBe("image/png");
    }
    const partly = (await listPos(db)).find((p) => p.po.status === "ordered" && p.lines.some((l) => l.line.receivedQty !== null));
    expect(partly?.lines.some((l) => l.line.receivedQty === null)).toBe(true);
  });

  it("a fresh demo database still lets the first director sign in from ADMIN_EMAIL", async () => {
    const was = { e: process.env.ADMIN_EMAIL, p: process.env.ADMIN_PASSWORD };
    process.env.ADMIN_EMAIL = "first.director@empire.local";
    process.env.ADMIN_PASSWORD = "a-test-only-password-1";
    try {
      const u = await ensureBootstrapAdmin(db);
      expect(u?.role).toBe("director");
      expect(await ensureBootstrapAdmin(db)).toBeNull();
    } finally {
      process.env.ADMIN_EMAIL = was.e;
      process.env.ADMIN_PASSWORD = was.p;
    }
  });

  it("gives the portal buyers a port, a monthly use and a lead time", async () => {
    const pk = (await db.query.customers.findFirst({ where: eq(customers.code, "DEMO-PK") }))!;
    expect(pk).toMatchObject({ destinationPort: "Karachi", leadTimeDays: 45 });
    expect(pk.monthlyUseKg).toBeGreaterThan(0);
    const r = await portalRundown(db, pk.id, TODAY);
    expect(r.runOutOn).not.toBeNull();
  });

  it("has applications in every state and a screening list", async () => {
    const apps = await db.select().from(customerApplications);
    const by = (s: string) => apps.filter((a) => a.status === s).length;
    expect([by("pending"), by("held"), by("approved"), by("rejected")]).toEqual([2, 1, 1, 1]);
    expect((await db.select().from(screeningList)).length).toBe(6);
  });

  it("creates the demo buyer's portal login from the environment", async () => {
    const r = await authenticateCustomer(db, "buyer.pk@demo.example", "Test-portal-pass-1");
    expect(r.ok).toBe(true);
    const u = (await db.select().from(customerUsers).where(eq(customerUsers.email, "buyer.pk@demo.example")))[0];
    expect(u.mustChangePassword).toBe(false);
  });

  it("has an accounts user and a first QuickBooks sample sync", async () => {
    const r = await authenticate(db, "accounts@demo.example", "Test-accounts-pass-1");
    expect(r.ok && r.user.role).toBe("accounts");
    expect((await db.select().from(qboRecords)).length).toBeGreaterThan(0);
    expect((await qboSummary(db, TODAY)).lastSyncAt).not.toBeNull();
  });
});
