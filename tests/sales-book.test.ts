import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { orderLines, users } from "@/db/schema";
import { followUpDue, nextExpectedOrder } from "@/domain/sales-cadence";
import { seedDemo } from "@/demo/seed";
import { seedExtras } from "@/demo/extras";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localFileStore } from "@/lib/files";
import { myBook } from "@/services/sales-book";
import { roleHome } from "@/lib/role-paths";

describe("next expected order", () => {
  it("comes when the last order runs out at the customer's monthly use", () => {
    // 6,000 kg at 2,000 kg a month lasts 91 days (24,000 kg a year over 365 days).
    expect(nextExpectedOrder({ orders: [{ on: "2026-09-01", kg: 6000 }], monthlyUseKg: 2000 })).toEqual({ on: "2026-12-01", basis: "use", coverDays: 91 });
  });

  it("counts from the latest order, whatever order they come in", () => {
    const orders = [
      { on: "2026-09-01", kg: 6000 },
      { on: "2026-03-01", kg: 1000 },
    ];
    expect(nextExpectedOrder({ orders, monthlyUseKg: 2000 })?.on).toBe("2026-12-01");
  });

  it("falls back to the average gap between orders when monthly use isn't known", () => {
    const orders = [
      { on: "2026-03-10", kg: 2000 },
      { on: "2026-01-10", kg: 2000 },
      { on: "2026-05-10", kg: 2000 },
    ];
    // Gaps of 59 and 61 days average 60.
    expect(nextExpectedOrder({ orders, monthlyUseKg: null })).toEqual({ on: "2026-07-09", basis: "gaps", coverDays: 60 });
  });

  it("has no date with one order and no monthly use, or no orders at all", () => {
    expect(nextExpectedOrder({ orders: [{ on: "2026-03-10", kg: 2000 }], monthlyUseKg: 0 })).toBeNull();
    expect(nextExpectedOrder({ orders: [], monthlyUseKg: 2000 })).toBeNull();
  });

  it("ignores orders with no kg on them", () => {
    const orders = [
      { on: "2026-09-01", kg: 6000 },
      { on: "2026-10-15", kg: 0 },
    ];
    expect(nextExpectedOrder({ orders, monthlyUseKg: 2000 })?.on).toBe("2026-12-01");
  });
});

describe("follow-up due", () => {
  it("is two weeks before the next expected order", () => {
    expect(followUpDue({ nextExpectedOn: "2026-12-20", openFollowUpOn: null })).toBe("2026-12-06");
  });
  it("is an open follow-up when that comes sooner", () => {
    expect(followUpDue({ nextExpectedOn: "2026-12-20", openFollowUpOn: "2026-12-01" })).toBe("2026-12-01");
    expect(followUpDue({ nextExpectedOn: "2026-12-20", openFollowUpOn: "2026-12-30" })).toBe("2026-12-06");
  });
  it("is nothing when there's neither", () => {
    expect(followUpDue({ nextExpectedOn: null, openFollowUpOn: null })).toBeNull();
  });
});

describe("a salesperson's book, on a seeded database", () => {
  let db: Db;
  const TODAY = "2026-12-05";
  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, TODAY);
    await seedExtras(db, TODAY, localFileStore(mkdtempSync(join(tmpdir(), "sales-book-"))));
  }, 180_000);

  it("is the sales role's home", () => {
    expect(roleHome("sales")).toBe("/sales/my");
  });

  it("lists only my customers, each with its last order, next expected order and follow-up", async () => {
    const aisha = (await db.query.users.findFirst({ where: eq(users.email, "aisha.hassan@empire.local") }))!;
    const book = await myBook(db, { id: aisha.id, name: aisha.name, email: aisha.email, role: "sales" }, TODAY);
    expect(book.customers.length).toBeGreaterThan(0);
    for (const c of book.customers) {
      expect(c.customer.ownerId).toBe(aisha.id);
      if (c.next) expect(c.followUpOn).not.toBeNull();
      if (c.followUpOn) expect(c.followUpDue).toBe(c.followUpOn <= TODAY);
    }
    expect(book.customers.some((c) => c.lastOrder)).toBe(true);
    for (const c of book.customers) {
      if (!c.lastOrder) continue;
      // The last order's kg is its own lines' kg, and an unpriced enquiry is not an order yet.
      const lines = await db.select().from(orderLines).where(eq(orderLines.orderId, c.lastOrder.id));
      expect(c.lastOrder.kg).toBeCloseTo(lines.reduce((t, l) => t + l.kg, 0), 3);
      expect(c.lastOrder.status).not.toBe("enquiry");
    }
    // Soonest follow-up first; customers with none go last.
    const dates = book.customers.map((c) => c.followUpOn ?? "9999");
    expect([...dates].sort()).toEqual(dates);
  });

  it("lists my open leads to follow up, soonest first, and leaves out won and lost ones", async () => {
    const aisha = (await db.query.users.findFirst({ where: eq(users.email, "aisha.hassan@empire.local") }))!;
    const book = await myBook(db, { id: aisha.id, name: aisha.name, email: aisha.email, role: "sales" }, TODAY);
    expect(book.leads.length).toBeGreaterThan(0);
    for (const l of book.leads) {
      expect(["won", "lost"]).not.toContain(l.lead.stage);
      expect(l.due).toBe(!!l.lead.nextOn && l.lead.nextOn <= TODAY);
    }
    const dates = book.leads.map((l) => l.lead.nextOn ?? "9999");
    expect([...dates].sort()).toEqual(dates);
    // The director's leads are not hers.
    expect(book.leads.some((l) => l.lead.owner === "Director")).toBe(false);
  });
});
