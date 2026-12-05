import { beforeAll, describe, expect, it } from "vitest";
import { and, count, eq, isNull, like, lt } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { customerPos, invoices, shipments } from "@/db/schema";
import { seedDemo } from "@/demo/seed";
import { seedExtras } from "@/demo/extras";
import { addDays } from "@/domain/dates";
import { containersPackedByDay } from "@/services/containers";

const TODAY = "2026-12-05";
let db: Db;

beforeAll(async () => {
  db = await memoryDb();
  await seedDemo(db, TODAY);
  await seedExtras(db, TODAY);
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
    await seedExtras(db, TODAY);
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
