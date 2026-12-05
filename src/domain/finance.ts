import { addDays, daysBetween, weekStart } from "./dates";
import { round2 } from "./money";

/** Export levy, receivables, payables and cash-flow rules. */

/* ---------- Tea Board of Kenya levy ---------- */

export interface LevySettings {
  /** Levy as % of the auction value of the tea in the shipment line. */
  tbkLevyPct: number;
  /** Value-added packs of this net weight or less are exempt. */
  exemptMaxPackKg: number;
}

export const DEFAULT_LEVY: LevySettings = { tbkLevyPct: 0.8, exemptMaxPackKg: 10 };

export interface LevyLineInput {
  productType: "bulk" | "teabag" | string;
  packNetKg: number;
  /** Kg x auction price of the lots allocated to the line. */
  auctionValue: number;
}

/** Bulk is liable; tea-bag packs of 10 kg or less are exempt. */
export function tbkLevy(line: LevyLineInput, s: LevySettings = DEFAULT_LEVY) {
  const exempt = line.productType === "teabag" && line.packNetKg <= s.exemptMaxPackKg;
  return { exempt, levy: exempt ? 0 : round2((line.auctionValue * s.tbkLevyPct) / 100) };
}

/* ---------- Export documents ---------- */

export const EXPORT_DOCS = [
  { code: "commercial_invoice", name: "Commercial invoice" },
  { code: "packing_list", name: "Packing list" },
  { code: "certificate_of_origin", name: "Certificate of origin" },
  { code: "phytosanitary", name: "KEPHIS phytosanitary certificate" },
  { code: "tbk_export_permit", name: "TBK export permit" },
] as const;

export type ExportDocCode = (typeof EXPORT_DOCS)[number]["code"];

export function missingDocs(docs: Record<string, unknown>) {
  return EXPORT_DOCS.filter((d) => !docs[d.code]);
}

/* ---------- Payment terms and receivables ---------- */

/** Days of credit from payment terms like "CAD", "Advance", "LC 60", "Net 30", "30 days". */
export function termsDays(terms: string | null | undefined): number {
  const t = (terms ?? "").trim();
  const n = /(\d+)/.exec(t);
  if (n) return Number(n[1]);
  return 0; // CAD, advance, cash: due on the invoice date
}

export const dueDate = (issuedOn: string, terms: string | null | undefined) => addDays(issuedOn, termsDays(terms));

export const AGEING_BUCKETS = ["current", "1-30", "31-60", "61-90", "90+"] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];

export function ageingBucket(dueOn: string, today: string): AgeingBucket {
  const late = daysBetween(dueOn, today);
  if (late <= 0) return "current";
  if (late <= 30) return "1-30";
  if (late <= 60) return "31-60";
  if (late <= 90) return "61-90";
  return "90+";
}

export interface OpenItem {
  dueOn: string;
  amount: number;
  paid?: number;
}

export const openBalance = (i: OpenItem) => round2(Math.max(0, i.amount - (i.paid ?? 0)));

export function ageing(items: OpenItem[], today: string): Record<AgeingBucket, number> {
  const out = Object.fromEntries(AGEING_BUCKETS.map((b) => [b, 0])) as Record<AgeingBucket, number>;
  for (const i of items) out[ageingBucket(i.dueOn, today)] = round2(out[ageingBucket(i.dueOn, today)] + openBalance(i));
  return out;
}

/** Checks a payment against the open balance. */
export function checkPayment(invoice: OpenItem, amount: number) {
  if (!(amount > 0)) throw new Error("Enter a payment above 0.");
  const open = openBalance(invoice);
  if (amount > open + 0.005) throw new Error(`That is more than the ${open.toFixed(2)} still open on the invoice.`);
  return { paid: round2((invoice.paid ?? 0) + amount), settled: amount >= open - 0.005 };
}

/** Supplier bills can't be approved without the KRA eTIMS invoice number. */
export function checkBillApproval(bill: { etimsNo: string | null | undefined; amount: number }) {
  const n = bill.etimsNo?.trim() ?? "";
  if (!n) throw new Error("Add the supplier's eTIMS invoice number before approving: KRA can disallow the expense without it.");
  if (!(bill.amount > 0)) throw new Error("The bill amount must be above 0.");
}

/* ---------- Auction prompt payments ---------- */

export const PROMPT_DAYS = 14;

export interface PromptLot {
  saleNo: string | null;
  saleDate: string;
  broker: string | null;
  totalKg: number;
  auctionPricePerKg: number;
  levyPerKg: number;
}

/** What is owed to each broker for each sale, due 14 days after the sale. */
export function promptPayments(lots: PromptLot[]) {
  const map = new Map<string, { saleNo: string; broker: string; saleDate: string; dueOn: string; kg: number; amount: number }>();
  for (const l of lots) {
    const key = `${l.saleNo}|${l.broker}`;
    const row = map.get(key) ?? {
      saleNo: l.saleNo ?? "private",
      broker: l.broker ?? "Unknown broker",
      saleDate: l.saleDate,
      dueOn: addDays(l.saleDate, PROMPT_DAYS),
      kg: 0,
      amount: 0,
    };
    row.kg += l.totalKg;
    row.amount = round2(row.amount + l.totalKg * (l.auctionPricePerKg + l.levyPerKg));
    map.set(key, row);
  }
  return [...map.values()].sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : a.broker.localeCompare(b.broker)));
}

/* ---------- Cash-flow plan ---------- */

export interface CashItem {
  date: string;
  amount: number;
  kind: "in" | "out";
  label: string;
}

export interface CashWeek {
  weekOf: string;
  inflow: number;
  outflow: number;
  net: number;
  closing: number;
}

/**
 * Weekly plan from the week of `today`. Anything already due (overdue
 * receivables, unpaid bills) falls into the first week.
 */
export function cashFlowWeeks(items: CashItem[], today: string, weeks = 8, opening = 0): CashWeek[] {
  const first = weekStart(today);
  const out: CashWeek[] = Array.from({ length: weeks }, (_, i) => ({ weekOf: addDays(first, i * 7), inflow: 0, outflow: 0, net: 0, closing: 0 }));
  const last = addDays(first, weeks * 7 - 1);
  for (const it of items) {
    if (it.date > last) continue;
    const idx = it.date < first ? 0 : Math.floor(daysBetween(first, it.date) / 7);
    if (it.kind === "in") out[idx].inflow = round2(out[idx].inflow + it.amount);
    else out[idx].outflow = round2(out[idx].outflow + it.amount);
  }
  let bal = opening;
  for (const w of out) {
    w.net = round2(w.inflow - w.outflow);
    bal = round2(bal + w.net);
    w.closing = bal;
  }
  return out;
}

/* ---------- Pre vs post costing ---------- */

export interface CostingCompare {
  kg: number;
  revenue: number;
  preTea: number;
  postTea: number;
  preOther: number;
  postLabour: number;
  preLabour: number;
}

/** Margin promised on the PI against the margin made after tea and labour actuals. */
export function postCosting(c: CostingCompare) {
  const preCost = c.preTea + c.preOther + c.preLabour;
  const postCost = c.postTea + c.preOther + c.postLabour;
  const preMargin = c.revenue - preCost;
  const postMargin = c.revenue - postCost;
  return {
    preCost: round2(preCost),
    postCost: round2(postCost),
    preMarginPct: c.revenue > 0 ? round2((preMargin / c.revenue) * 100) : 0,
    postMarginPct: c.revenue > 0 ? round2((postMargin / c.revenue) * 100) : 0,
    teaVariance: round2(c.postTea - c.preTea),
    labourVariance: round2(c.postLabour - c.preLabour),
  };
}
