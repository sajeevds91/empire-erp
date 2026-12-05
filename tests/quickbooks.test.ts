import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryDb, type Db } from "@/db/client";
import { bills, invoices, qboCustomerMap, qboRecords } from "@/db/schema";
import { seedDemo } from "@/demo/seed";
import { seedExtras } from "@/demo/extras";
import { localFileStore } from "@/lib/files";
import { open, seal } from "@/lib/crypto-box";
import { authorizeUrl } from "@/integrations/quickbooks/oauth";
import { sampleSource } from "@/integrations/quickbooks/sample";
import { qboSummary, syncQuickBooks } from "@/integrations/quickbooks/sync";
import { getSetting } from "@/services/settings";

const TODAY = "2026-12-05";

describe("sealed secrets", () => {
  it("round-trips and hides the text", async () => {
    const s = seal("refresh-token-abc123");
    expect(s).not.toContain("refresh-token");
    expect(open(s)).toBe("refresh-token-abc123");
    expect(seal("x")).not.toBe(seal("x"));
  });
  it("refuses a tampered box", () => {
    const s = seal("secret");
    const bad = s.slice(0, -2) + (s.endsWith("A") ? "BB" : "AA");
    expect(() => open(bad)).toThrow();
  });
});

describe("QuickBooks OAuth", () => {
  it("builds Intuit's authorize URL with the accounting scope and the state", () => {
    process.env.QBO_CLIENT_ID = "test-client";
    process.env.QBO_REDIRECT_URI = "https://erp.example/api/quickbooks/callback";
    const u = new URL(authorizeUrl("state-xyz-123"));
    expect(u.origin).toBe("https://appcenter.intuit.com");
    expect(u.searchParams.get("scope")).toBe("com.intuit.quickbooks.accounting");
    expect(u.searchParams.get("state")).toBe("state-xyz-123");
    expect(u.searchParams.get("client_id")).toBe("test-client");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.toString()).toContain("scope=com.intuit.quickbooks.accounting");
  });
});

describe("QuickBooks sync, sample mode", () => {
  let db: Db;
  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, TODAY);
    await seedExtras(db, TODAY, localFileStore(mkdtempSync(join(tmpdir(), "qbo-"))));
  }, 180_000);

  it("is idempotent: twice gives the same counts and no duplicates", async () => {
    const a = await syncQuickBooks(db, sampleSource(db, TODAY), "test");
    const n1 = (await db.select().from(qboRecords)).length;
    const b = await syncQuickBooks(db, sampleSource(db, TODAY), "test");
    const n2 = (await db.select().from(qboRecords)).length;
    expect(b).toEqual(a);
    expect(n2).toBe(n1);
    expect(a.invoices).toBe((await db.select().from(invoices)).length);
    expect(a.bills).toBe((await db.select().from(bills)).length);
    expect(a.customers).toBeGreaterThan(0);
  });

  it("maps customers by exact normalised name", async () => {
    const maps = await db.select().from(qboCustomerMap);
    expect(maps.length).toBeGreaterThan(0);
    const thames = await db.query.customers.findFirst({ where: (c, { eq }) => eq(c.code, "DEMO-UK") });
    expect(maps.some((m) => m.customerId === thames!.id)).toBe(true);
  });

  it("the summary equals the open invoices and bills", async () => {
    const s = await qboSummary(db, TODAY);
    const inv = await db.select().from(invoices);
    const ar = inv.reduce((t, i) => t + Math.max(0, i.amount - i.paid), 0);
    const overdue = inv.filter((i) => i.dueOn < TODAY).reduce((t, i) => t + Math.max(0, i.amount - i.paid), 0);
    const rate = (await getSetting(db, "kesPerUsd")).rate;
    const bl = await db.select().from(bills);
    const ap = bl.filter((b) => b.status !== "paid").reduce((t, b) => t + (b.currency === "KES" ? b.amount / rate : b.amount), 0);
    expect(s.receivables).toBeCloseTo(ar, 0);
    expect(s.overdue).toBeCloseTo(overdue, 0);
    expect(s.payables).toBeCloseTo(ap, 0);
    expect(s.agedAr.reduce((t, b) => t + b.amount, 0)).toBeCloseTo(ar, 0);
    expect(s.agedAp.reduce((t, b) => t + b.amount, 0)).toBeCloseTo(ap, 0);
    expect(s.mode).toBe("sample");
    expect(s.lastSyncAt).not.toBeNull();
  });

  it("drops a record that QuickBooks no longer has", async () => {
    await db.insert(qboRecords).values({ entity: "invoice", qboId: "gone-1", amount: 5, balance: 5, currency: "USD", data: {} });
    await syncQuickBooks(db, sampleSource(db, TODAY), "test");
    expect((await db.select().from(qboRecords).where(eq(qboRecords.qboId, "gone-1"))).length).toBe(0);
  });
});
