import { describe, expect, it } from "vitest";
import { allocateFifo, olderLotsSkipped } from "@/domain/fifo";
import { checkRecipe, costBlend } from "@/domain/blend";
import { checkPi, costLine, DEFAULT_COST_SETTINGS } from "@/domain/pricing";
import { kgForUnits, teaBagCartonKg, unitsForKg } from "@/domain/packs";
import { landedCost, parseGeneralReport, toIsoDate } from "@/domain/auction";

const lot = (id: number, acquiredOn: string, remainingKg: number, costPerKg: number, available = true) => ({ id, acquiredOn, remainingKg, costPerKg, available });

describe("FIFO", () => {
  it("issues the oldest lot first and reports shortfall", () => {
    const r = allocateFifo([lot(2, "2026-11-01", 100, 2), lot(1, "2026-10-01", 50, 3), lot(3, "2026-09-01", 500, 1, false)], 120);
    expect(r.allocations).toEqual([
      { lotId: 1, kg: 50, costPerKg: 3 },
      { lotId: 2, kg: 70, costPerKg: 2 },
    ]);
    expect(r.averageCostPerKg).toBeCloseTo((150 + 140) / 120, 4);
    expect(allocateFifo([lot(1, "2026-10-01", 10, 1)], 15).shortfallKg).toBe(5);
  });
  it("flags a manual pick that skips older stock", () => {
    const lots = [lot(1, "2026-10-01", 10, 1), lot(2, "2026-11-01", 10, 1)];
    expect(olderLotsSkipped(lots, 2).map((l) => l.id)).toEqual([1]);
    expect(olderLotsSkipped(lots, 1)).toEqual([]);
  });
});

describe("blends", () => {
  it("needs shares that add to 100", () => {
    expect(checkRecipe([{ standardId: 1, percent: 60 }, { standardId: 2, percent: 30 }]).ok).toBe(false);
    expect(checkRecipe([{ standardId: 1, percent: 60 }, { standardId: 2, percent: 40 }]).ok).toBe(true);
    expect(checkRecipe([{ standardId: 1, percent: 50 }, { standardId: 1, percent: 50 }]).ok).toBe(false);
  });
  it("costs from FIFO lots and estimates a shortfall", () => {
    const c = costBlend(
      [{ standardId: 1, percent: 50 }, { standardId: 2, percent: 50 }],
      100,
      new Map([[1, [lot(1, "2026-10-01", 100, 2)]], [2, [lot(2, "2026-10-01", 20, 3)]]]),
      new Map([[2, 4]]),
    );
    expect(c.components[1].shortfallKg).toBe(30);
    expect(c.usesEstimates).toBe(true);
    expect(c.totalCost).toBeCloseTo(50 * 2 + 20 * 3 + 30 * 4, 4);
  });
});

describe("pricing and PI rules", () => {
  it("computes margin and the minimum price", () => {
    const l = costLine({ blendCostPerKg: 3, packCostPerUnit: 1.6, packNetKg: 50, incoterm: "FOB", pricePerKg: 3.4, settings: DEFAULT_COST_SETTINGS });
    expect(l.freightPerKg).toBe(0);
    expect(l.meetsMinimum).toBe(false);
    const atMin = costLine({ blendCostPerKg: 3, packCostPerUnit: 1.6, packNetKg: 50, incoterm: "FOB", pricePerKg: l.minimumPricePerKg, settings: DEFAULT_COST_SETTINGS });
    expect(atMin.marginPct).toBeCloseTo(DEFAULT_COST_SETTINGS.minMarginPct, 1);
    expect(costLine({ blendCostPerKg: 3, packCostPerUnit: 0, packNetKg: 50, incoterm: "CIF", pricePerKg: 4, settings: DEFAULT_COST_SETTINGS }).freightPerKg).toBe(0.1);
  });
  it("blocks a PI on margin, hold, overdue and limit", () => {
    const r = checkPi([{ marginPct: 5, meetsMinimum: false, value: 90 }], { creditHold: true, creditLimit: 100, outstanding: 20, overdue: 5 }, 8);
    expect(r.canIssue).toBe(false);
    expect(r.blockers).toHaveLength(4);
    expect(checkPi([{ marginPct: 10, meetsMinimum: true, value: 50 }], { creditHold: false, creditLimit: 0, outstanding: 0, overdue: 0 }, 8).canIssue).toBe(true);
  });
});

describe("packs", () => {
  it("handles sacks and tea bag cartons", () => {
    expect(teaBagCartonKg(24, 100, 2)).toBe(4.8);
    expect(unitsForKg(1001, 50)).toBe(21);
    expect(kgForUnits(21, 50)).toBe(1050);
  });
});

describe("OKLO General Report", () => {
  const table = [
    ["OKLO Smart Auction - General Report"],
    ["Sale No", "Sale Date", "Broker", "Broker Lot", "Garden", "Grade", "Pkgs", "Net Kg", "Price", "Buyer", "Status"],
    ["2026/48", "01/12/2026", "BRK", "101", "Garden X", "BP1", 40, 2400, 2.9, "EMPIRE KENYA EPZ LTD", "Sold"],
    ["2026/48", "01/12/2026", "BRK", "102", "Garden Y", "PF1", 30, 1800, "", "", "Unsold"],
    ["2026/48", "", "BRK", "", "Garden Z", "PD", 30, 1800, 2.5, "Other", "Sold"],
  ];
  it("finds the header row, maps aliases and rejects broken rows", () => {
    const r = parseGeneralReport(table);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ saleNo: "2026/48", saleDate: "2026-12-01", brokerLot: "101", kg: 2400, pricePerKg: 2.9, status: "sold" });
    expect(r.rows[1].status).toBe("unsold");
    expect(r.rejected).toEqual([{ row: 5, reason: "Missing sale no, broker or broker lot." }]);
  });
  it("reads dates and landed cost", () => {
    expect(toIsoDate(46357)).toBe("2026-12-01");
    expect(landedCost(3, { levyPct: 0.8, brokeragePct: 0.5, handlingPerKg: 0.02 })).toEqual({ levyPerKg: 0.024, costPerKg: 3.059 });
  });
});
