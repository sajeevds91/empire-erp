import { beforeAll, describe, expect, it } from "vitest";
import { memoryDb, type Db } from "@/db/client";
import { seedDemo } from "@/demo/seed";
import { PAIRS, sampleRates, shillingSensitivity } from "@/domain/fx";
import { capitalRequired, fxPanel, saveTreasury } from "@/services/treasury";
import { setSetting } from "@/services/settings";

const TODAY = "2026-12-05";

describe("shilling sensitivity", () => {
  it("moves the USD cost of KES payroll and local bills, and the margin with it", () => {
    const rows = shillingSensitivity({ kesPerUsd: 129, payrollKes: 12_900_000, localKes: 2_580_000, marginUsd: 250_000 });
    expect(rows.map((r) => r.movePct)).toEqual([-10, -5, 0, 5, 10]);
    const base = rows.find((r) => r.movePct === 0)!;
    expect(base.payrollUsd).toBe(100_000);
    expect(base.localUsd).toBe(20_000);
    expect(base.marginUsd).toBe(250_000);
    expect(base.changeUsd).toBe(0);
    // Shilling 10% stronger: 129 / 1.1 = 117.27 KES to the dollar, so the same shillings cost more dollars.
    const strong = rows.find((r) => r.movePct === 10)!;
    expect(strong.kesPerUsd).toBeCloseTo(117.27, 2);
    expect(strong.payrollUsd).toBe(110_000);
    expect(strong.marginUsd).toBe(238_000);
    expect(strong.changeUsd).toBe(-12_000);
    // Shilling 5% weaker: 129 / 0.95 = 135.79; payroll costs 95,000 dollars.
    const weak = rows.find((r) => r.movePct === -5)!;
    expect(weak.payrollUsd).toBe(95_000);
    expect(weak.changeUsd).toBe(6_000);
  });
});

describe("sample rates", () => {
  it("gives two years of weekly USD/KES and the context pairs, with no Brazilian real", () => {
    expect(PAIRS.map((p) => p.code)).toEqual(["USDKES", "GBPUSD", "EURUSD", "USDLKR"]);
    expect(PAIRS.some((p) => p.code.includes("BRL"))).toBe(false);
    const h = sampleRates.history("USDKES", TODAY, 104);
    expect(h).toHaveLength(104);
    expect(h.at(-1)!.date <= TODAY).toBe(true);
    for (const p of h) expect(p.rate).toBeGreaterThan(115);
    for (const p of h) expect(p.rate).toBeLessThan(145);
    expect(sampleRates.history("USDKES", TODAY, 104)).toEqual(h);
    expect(sampleRates.history("GBPUSD", TODAY, 52).at(-1)!.rate).toBeGreaterThan(1);
    expect(sampleRates.history("USDLKR", TODAY, 52).at(-1)!.rate).toBeGreaterThan(250);
    expect(sampleRates.sample).toBe(true);
  });
});

describe("capital required over 90 days", () => {
  let db: Db;
  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, TODAY);
  }, 180_000);

  it("adds up what has to be paid out against cash, facilities and money due in", async () => {
    await setSetting(db, "treasury", { cashUsd: 400_000, facilities: [{ name: "Trade finance line", limitUsd: 500_000, drawnUsd: 200_000 }] });
    const c = await capitalRequired(db, TODAY);
    expect(c.days).toBe(90);
    expect(c.needs.map((n) => n.key)).toEqual(["orders", "auction", "packaging", "payroll", "bills"]);
    const total = c.needs.reduce((s, n) => s + n.usd, 0);
    expect(c.totalNeedUsd).toBeCloseTo(total, 2);
    expect(c.cashUsd).toBe(400_000);
    expect(c.undrawnUsd).toBe(300_000);
    expect(c.headroomUsd).toBeCloseTo(400_000 + 300_000 + c.inflowsUsd - total, 2);
    expect(c.needs.find((n) => n.key === "payroll")!.usd).toBeGreaterThan(0);
    for (const n of c.needs) expect(n.usd).toBeGreaterThanOrEqual(0);
  });

  it("money long overdue isn't counted on to come in", async () => {
    const before = (await capitalRequired(db, TODAY)).inflowsUsd;
    const { createInvoice } = await import("@/services/finance");
    const { customers } = await import("@/db/schema");
    const [cust] = await db.select().from(customers).limit(1);
    await createInvoice(db, { customerId: cust.id, issuedOn: "2026-01-02", amount: 77_000, currency: "USD" });
    expect((await capitalRequired(db, TODAY)).inflowsUsd).toBe(before);
    await createInvoice(db, { customerId: cust.id, issuedOn: TODAY, amount: 1_000, currency: "USD" });
    expect((await capitalRequired(db, TODAY)).inflowsUsd).toBeCloseTo(before + 1_000, 2);
  });

  it("finance can update cash and facilities, but not to nonsense", async () => {
    await expect(saveTreasury(db, { cashUsd: -1, facilities: [] })).rejects.toThrow("Cash can't be below zero.");
    await expect(saveTreasury(db, { cashUsd: 1, facilities: [{ name: "Line", limitUsd: 100, drawnUsd: 150 }] })).rejects.toThrow("Line: drawn is more than the limit.");
    await saveTreasury(db, { cashUsd: 90_000, facilities: [{ name: " Overdraft ", limitUsd: 50_000, drawnUsd: 0 }, { name: "", limitUsd: 0, drawnUsd: 0 }] });
    const c = await capitalRequired(db, TODAY);
    expect(c.cashUsd).toBe(90_000);
    expect(c.facilities).toEqual([{ name: "Overdraft", limitUsd: 50_000, drawnUsd: 0 }]);
    expect(c.undrawnUsd).toBe(50_000);
  });

  it("the FX panel uses the same KES costs as the capital view, labelled as sample rates", async () => {
    const f = await fxPanel(db, TODAY);
    const c = await capitalRequired(db, TODAY);
    expect(f.sample).toBe(true);
    expect(f.kes).toHaveLength(104);
    expect(f.context.map((x) => x.pair)).toEqual(["GBPUSD", "EURUSD", "USDLKR"]);
    expect(f.payrollKes).toBe(c.payrollKes);
    expect(f.sensitivity.find((r) => r.movePct === 0)!.payrollUsd).toBeCloseTo(c.needs.find((n) => n.key === "payroll")!.usd, 1);
  });
});
