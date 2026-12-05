import { round2 } from "./money";

/**
 * Directors' P&L benchmark: Empire Kenya (EKL) against Empire Teas Sri Lanka (ETL).
 *
 * The two companies report in different currencies, so the benchmark compares
 * ratios, not amounts. A monthly upload gives line amounts; where the source
 * only quotes a ratio (for example "finance cost is 36.5% of gross profit"),
 * the ratio can be given directly with the same key as the ratio below.
 */

export const PNL_LINES = {
  revenue: "Revenue",
  cost_of_sales: "Cost of sales",
  gross_profit: "Gross profit",
  overheads: "Admin, selling and distribution overheads",
  operating_profit: "Operating profit",
  finance_cost: "Finance cost",
  forex: "Exchange gain / (loss)",
  one_offs: "One-off items",
  net_profit: "Net profit",
  kg_sold: "Kg sold",
  bulk_kg: "Bulk kg sold",
  teabag_kg: "Tea bag kg sold",
  bulk_gp_per_kg: "Bulk gross profit per kg",
  teabag_gp_per_kg: "Tea bag gross profit per kg",
  receivables: "Trade receivables",
  receivables_provision: "Provision for doubtful receivables",
  equity: "Shareholders' equity",
  total_assets: "Total assets",
  intercompany_payable: "Owed to group companies",
  break_even_revenue_annual: "Break-even revenue (annual)",
  revenue_run_rate_annual: "Revenue run-rate (annual)",
} as const;

export type PnlLineCode = keyof typeof PNL_LINES;
export type PnlLines = Partial<Record<string, number>>;

export interface Ratios {
  gross_margin_pct?: number;
  operating_margin_pct?: number;
  net_margin_pct?: number;
  net_margin_ex_forex_pct?: number;
  overheads_pct?: number;
  finance_cost_to_gp_pct?: number;
  finance_cost_to_operating_profit_pct?: number;
  overheads_per_kg?: number;
  revenue_per_kg?: number;
  teabag_kg_share_pct?: number;
  bulk_gp_pct?: number;
  teabag_gp_pct?: number;
  receivables_provision_pct?: number;
  equity_to_assets_pct?: number;
  break_even_gap_pct?: number;
}

export const RATIO_LABELS: Record<keyof Ratios, string> = {
  gross_margin_pct: "Gross margin %",
  operating_margin_pct: "Operating margin %",
  net_margin_pct: "Net margin %",
  net_margin_ex_forex_pct: "Net margin before exchange %",
  overheads_pct: "Overheads % of revenue",
  finance_cost_to_gp_pct: "Finance cost % of gross profit",
  finance_cost_to_operating_profit_pct: "Finance cost % of operating profit",
  overheads_per_kg: "Overheads per kg",
  revenue_per_kg: "Revenue per kg",
  teabag_kg_share_pct: "Tea bags % of kg",
  bulk_gp_pct: "Bulk gross margin %",
  teabag_gp_pct: "Tea bag gross margin %",
  receivables_provision_pct: "Bad-debt provision % of receivables",
  equity_to_assets_pct: "Equity % of assets",
  break_even_gap_pct: "Revenue needed above run-rate to break even %",
};

const pct = (a?: number, b?: number) =>
  a === undefined || b === undefined || b === 0 ? undefined : round2((a / b) * 100);
const per = (a?: number, b?: number) =>
  a === undefined || b === undefined || b === 0 ? undefined : round2(a / b);

/** Computes each ratio from amounts; falls back to a ratio given directly in the upload. */
export function computeRatios(l: PnlLines): Ratios {
  const gp = l.gross_profit ?? (l.revenue !== undefined && l.cost_of_sales !== undefined ? l.revenue - l.cost_of_sales : undefined);
  const overheads =
    l.overheads ?? (gp !== undefined && l.operating_profit !== undefined ? gp - l.operating_profit : undefined);
  const kg = l.kg_sold ?? (l.bulk_kg !== undefined && l.teabag_kg !== undefined ? l.bulk_kg + l.teabag_kg : undefined);
  const netExForex =
    l.net_profit !== undefined ? l.net_profit - (l.forex ?? 0) - (l.one_offs ?? 0) : undefined;
  const computed: Ratios = {
    gross_margin_pct: pct(gp, l.revenue),
    operating_margin_pct: pct(l.operating_profit, l.revenue),
    net_margin_pct: pct(l.net_profit, l.revenue),
    net_margin_ex_forex_pct: pct(netExForex, l.revenue),
    overheads_pct: pct(overheads, l.revenue),
    finance_cost_to_gp_pct: pct(l.finance_cost, gp),
    finance_cost_to_operating_profit_pct:
      l.operating_profit !== undefined && l.operating_profit > 0 ? pct(l.finance_cost, l.operating_profit) : undefined,
    overheads_per_kg: per(overheads, kg),
    revenue_per_kg: per(l.revenue, kg),
    teabag_kg_share_pct: pct(l.teabag_kg, kg),
    receivables_provision_pct: pct(l.receivables_provision, l.receivables),
    equity_to_assets_pct: pct(l.equity, l.total_assets),
    break_even_gap_pct:
      l.break_even_revenue_annual !== undefined && l.revenue_run_rate_annual
        ? round2((l.break_even_revenue_annual / l.revenue_run_rate_annual - 1) * 100)
        : undefined,
  };
  const out: Ratios = {};
  for (const key of Object.keys(RATIO_LABELS) as (keyof Ratios)[]) {
    const v = computed[key] ?? l[key];
    if (v !== undefined && Number.isFinite(v)) out[key] = v;
  }
  return out;
}

export type Severity = "high" | "medium" | "low";

export interface PnlFlag {
  id: string;
  severity: Severity;
  title: string;
  detail: string;
  action: string;
  kenya?: number;
  benchmark?: number;
}

export interface BenchmarkRow {
  key: keyof Ratios;
  label: string;
  kenya?: number;
  benchmark?: number;
  gap?: number;
  /** True when a higher value is better for the business. */
  higherIsBetter: boolean;
  worse: boolean;
}

const HIGHER_IS_BETTER: Partial<Record<keyof Ratios, boolean>> = {
  gross_margin_pct: true,
  operating_margin_pct: true,
  net_margin_pct: true,
  net_margin_ex_forex_pct: true,
  revenue_per_kg: true,
  teabag_kg_share_pct: true,
  bulk_gp_pct: true,
  teabag_gp_pct: true,
  equity_to_assets_pct: true,
};

export function benchmarkTable(kenya: Ratios, benchmark: Ratios): BenchmarkRow[] {
  return (Object.keys(RATIO_LABELS) as (keyof Ratios)[])
    .filter((k) => kenya[k] !== undefined || benchmark[k] !== undefined)
    .map((key) => {
      const k = kenya[key];
      const b = benchmark[key];
      const higherIsBetter = HIGHER_IS_BETTER[key] ?? false;
      const gap = k !== undefined && b !== undefined ? round2(k - b) : undefined;
      const worse = gap !== undefined && (higherIsBetter ? gap < -0.5 : gap > 0.5);
      return { key, label: RATIO_LABELS[key], kenya: k, benchmark: b, gap, higherIsBetter, worse };
    });
}

/**
 * Improvement flags for the directors. Each flag compares Kenya with the
 * Empire Teas benchmark (or with a fixed rule where no benchmark exists) and
 * says what to look at. Thresholds are deliberately simple so they can be
 * explained in a board meeting.
 */
export function pnlFlags(
  kenya: PnlLines,
  benchmark: PnlLines,
  kenyaYtd?: PnlLines,
  benchmarkYtd?: PnlLines,
): PnlFlag[] {
  const k = computeRatios(kenya);
  const b = computeRatios(benchmark);
  const ky = kenyaYtd ? computeRatios(kenyaYtd) : {};
  const by = benchmarkYtd ? computeRatios(benchmarkYtd) : {};
  const flags: PnlFlag[] = [];

  // 1. Finance cost against operating profit (year to date is the honest view).
  const kFinOp = ky.finance_cost_to_operating_profit_pct ?? k.finance_cost_to_operating_profit_pct;
  const ytdOp = kenyaYtd?.operating_profit;
  const ytdFin = kenyaYtd?.finance_cost;
  if ((ytdFin !== undefined && ytdOp !== undefined && ytdFin > ytdOp) || (kFinOp !== undefined && kFinOp > 100)) {
    flags.push({
      id: "finance-cost",
      severity: "high",
      title: "Finance cost is larger than operating profit",
      detail:
        ytdFin !== undefined && ytdOp !== undefined
          ? `Year to date, finance cost is ${fmt(ytdFin)} against operating profit of ${fmt(ytdOp)}.`
          : `Finance cost is ${kFinOp}% of operating profit.`,
      action:
        "Shorten the cash cycle: faster auction-to-shipment, collect on CAD terms, and fund stock against confirmed orders only.",
      kenya: ky.finance_cost_to_gp_pct ?? k.finance_cost_to_gp_pct,
      benchmark: by.finance_cost_to_gp_pct ?? b.finance_cost_to_gp_pct,
    });
  }

  // 2. Gross margin below the benchmark.
  if (k.gross_margin_pct !== undefined && b.gross_margin_pct !== undefined && k.gross_margin_pct < b.gross_margin_pct - 0.5) {
    flags.push({
      id: "gross-margin",
      severity: "medium",
      title: "Gross margin is below Empire Teas",
      detail: `Kenya ${k.gross_margin_pct}% against ${b.gross_margin_pct}%.`,
      action: "Hold the minimum-margin rule on every pro forma invoice and review blends that cost more than planned.",
      kenya: k.gross_margin_pct,
      benchmark: b.gross_margin_pct,
    });
  }

  // 3. Overheads heavier than the benchmark.
  if (k.overheads_pct !== undefined && b.overheads_pct !== undefined && k.overheads_pct > b.overheads_pct * 1.5) {
    flags.push({
      id: "overheads",
      severity: "high",
      title: "Overheads take a much bigger share of revenue",
      detail: `Overheads are ${k.overheads_pct}% of revenue in Kenya against ${b.overheads_pct}% at Empire Teas${
        k.overheads_per_kg !== undefined ? ` (${k.overheads_per_kg} per kg)` : ""
      }.`,
      action: "Grow kg through the same site and cost base, and review fixed costs line by line against the Empire Teas cost per kg.",
      kenya: k.overheads_pct,
      benchmark: b.overheads_pct,
    });
  }

  // 4. Product mix: tea bags earn more per kg but are a small share.
  const tbShare = k.teabag_kg_share_pct;
  const tbGp = kenya.teabag_gp_per_kg;
  const bulkGp = kenya.bulk_gp_per_kg;
  if (tbShare !== undefined && tbShare < 25 && tbGp !== undefined && bulkGp !== undefined && tbGp > bulkGp * 1.5) {
    flags.push({
      id: "mix",
      severity: "medium",
      title: "Tea bags earn more per kg but are a small share of volume",
      detail: `Tea bags are ${tbShare}% of kg and earn ${tbGp} per kg, against ${bulkGp} per kg for bulk.`,
      action: "Target tea bag and value-added customers; every extra point of mix lifts gross profit more than bulk volume does.",
      kenya: tbShare,
    });
  }

  // 5. Bad-debt provision.
  if (k.receivables_provision_pct !== undefined && k.receivables_provision_pct > 10) {
    flags.push({
      id: "receivables",
      severity: "high",
      title: "A quarter of receivables is provided for as doubtful",
      detail: `The provision is ${k.receivables_provision_pct}% of trade receivables.`,
      action: "Enforce credit holds and limits before any PI goes out (the ERP blocks it), and chase overdue accounts weekly.",
      kenya: k.receivables_provision_pct,
      benchmark: b.receivables_provision_pct,
    });
  }

  // 6. Break-even.
  if (k.break_even_gap_pct !== undefined && k.break_even_gap_pct > 0) {
    flags.push({
      id: "break-even",
      severity: "high",
      title: "Revenue is below break-even",
      detail: `Break-even needs ${fmt(kenya.break_even_revenue_annual)} a year against a run-rate of ${fmt(
        kenya.revenue_run_rate_annual,
      )}, a gap of ${k.break_even_gap_pct}%.`,
      action: "Combine volume growth with margin and overhead work; volume alone is not enough at the current margin.",
      kenya: k.break_even_gap_pct,
    });
  }

  // 7. Benchmark profit flattered by exchange gains or one-offs.
  if (
    b.net_margin_pct !== undefined &&
    b.net_margin_ex_forex_pct !== undefined &&
    b.net_margin_pct - b.net_margin_ex_forex_pct > 2
  ) {
    flags.push({
      id: "one-offs",
      severity: "low",
      title: "Compare against Empire Teas before exchange gains",
      detail: `Empire Teas reports ${b.net_margin_pct}% net, but ${b.net_margin_ex_forex_pct}% before exchange gains. Use the lower figure as the target.`,
      action: "Judge Kenya against operating results, not reported net profit.",
      kenya: k.net_margin_ex_forex_pct,
      benchmark: b.net_margin_ex_forex_pct,
    });
  }

  // 8. Capital structure.
  if (k.equity_to_assets_pct !== undefined && k.equity_to_assets_pct < 10) {
    flags.push({
      id: "capital",
      severity: "medium",
      title: "Very thin equity; the business runs on group and bank funding",
      detail: `Equity is ${k.equity_to_assets_pct}% of assets${
        kenya.intercompany_payable ? `, with ${fmt(kenya.intercompany_payable)} owed to group companies` : ""
      }.`,
      action: "Agree a recapitalisation or convert part of the intercompany balance, which also cuts finance cost.",
      kenya: k.equity_to_assets_pct,
      benchmark: b.equity_to_assets_pct,
    });
  }

  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  return flags.sort((x, y) => order[x.severity] - order[y.severity]);
}

function fmt(n?: number) {
  if (n === undefined) return "n/a";
  const abs = Math.abs(n);
  const s = abs >= 1_000_000 ? `${round2(abs / 1_000_000)}M` : abs >= 1000 ? `${round2(abs / 1000)}K` : `${round2(abs)}`;
  return n < 0 ? `-${s}` : s;
}
