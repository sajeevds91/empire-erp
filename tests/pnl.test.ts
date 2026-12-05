import { describe, expect, it } from "vitest";
import { benchmarkTable, computeRatios, pnlFlags } from "@/domain/pnl";

const kenya = {
  revenue: 1_750_000,
  gross_profit: 236_250,
  operating_profit: 98_000,
  finance_cost: 65_100,
  net_profit: 32_900,
  bulk_gp_per_kg: 0.56,
  teabag_gp_per_kg: 1.79,
  teabag_kg_share_pct: 10,
  receivables_provision_pct: 25.1,
  equity_to_assets_pct: 1.6,
  intercompany_payable: 1_330_000,
  break_even_revenue_annual: 24_000_000,
  revenue_run_rate_annual: 15_300_000,
};
const empire = { revenue: 2510, gross_profit: 321.28, operating_profit: 266.06, forex: 173.19, net_profit: 323.79 };

describe("P&L benchmark", () => {
  it("computes ratios from amounts and direct values", () => {
    const r = computeRatios(kenya);
    expect(r.gross_margin_pct).toBe(13.5);
    expect(r.overheads_pct).toBe(7.9);
    expect(r.receivables_provision_pct).toBe(25.1);
    expect(r.break_even_gap_pct).toBeCloseTo(56.86, 1);
    expect(computeRatios(empire).net_margin_ex_forex_pct).toBe(6);
  });
  it("raises the improvement flags the directors asked for", () => {
    const flags = pnlFlags(kenya, empire, { operating_profit: 51_000, finance_cost: 331_000 });
    const ids = flags.map((f) => f.id);
    expect(ids).toEqual(expect.arrayContaining(["finance-cost", "overheads", "mix", "receivables", "break-even", "one-offs", "capital"]));
    expect(ids).not.toContain("gross-margin"); // Kenya 13.5% is above Empire 12.8%
    expect(flags[0].severity).toBe("high");
  });
  it("marks rows where Kenya is worse", () => {
    const t = benchmarkTable(computeRatios(kenya), computeRatios(empire));
    expect(t.find((r) => r.key === "operating_margin_pct")?.worse).toBe(true);
    expect(t.find((r) => r.key === "gross_margin_pct")?.worse).toBe(false);
  });
});
