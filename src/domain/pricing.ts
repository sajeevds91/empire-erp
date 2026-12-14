import { round2, round4 } from "./money";

/**
 * Pre-costing of an order line and the minimum-margin rule.
 * All amounts are per kg in the order currency (USD by default).
 */

export interface CostSettings {
  /** Factory and admin overhead charged on every kg. */
  overheadPerKg: number;
  /** Finance cost as a share of the selling price (PCL interest while the order is open). */
  financeCostPct: number;
  /** Minimum gross margin on selling price, e.g. 8 = 8%. */
  minMarginPct: number;
  /** Freight per kg, added only for CFR/CIF terms. */
  freightPerKg: number;
  /** Kg in one container, for container estimates. */
  containerKg: number;
  /** Production labour per kg assumed at pre-costing, compared with the muster after production. */
  labourPerKg: number;
}

export const DEFAULT_COST_SETTINGS: CostSettings = {
  overheadPerKg: 0.12,
  financeCostPct: 1.5,
  minMarginPct: 8,
  freightPerKg: 0.1,
  containerKg: 24700,
  labourPerKg: 0.03,
};

export type Incoterm = "EXW" | "FOB" | "CFR" | "CIF";

export interface LineCostInput {
  blendCostPerKg: number;
  /** Packing cost of one pack (sack, or carton of tea bags). */
  packCostPerUnit: number;
  packNetKg: number;
  incoterm: Incoterm;
  pricePerKg: number;
  settings: CostSettings;
}

export interface LineCost {
  teaPerKg: number;
  packingPerKg: number;
  overheadPerKg: number;
  freightPerKg: number;
  financePerKg: number;
  totalCostPerKg: number;
  marginPerKg: number;
  marginPct: number;
  meetsMinimum: boolean;
  /** Lowest price per kg that still meets the minimum margin. */
  minimumPricePerKg: number;
}

export function costLine(input: LineCostInput): LineCost {
  const { settings: s } = input;
  const packingPerKg = input.packNetKg > 0 ? input.packCostPerUnit / input.packNetKg : 0;
  const freightPerKg = input.incoterm === "CFR" || input.incoterm === "CIF" ? s.freightPerKg : 0;
  const financePerKg = (input.pricePerKg * s.financeCostPct) / 100;
  const before = input.blendCostPerKg + packingPerKg + s.overheadPerKg + freightPerKg;
  const totalCostPerKg = before + financePerKg;
  const marginPerKg = input.pricePerKg - totalCostPerKg;
  const marginPct = input.pricePerKg > 0 ? (marginPerKg / input.pricePerKg) * 100 : -100;
  // price = before / (1 - finance% - minMargin%)
  const denom = 1 - (s.financeCostPct + s.minMarginPct) / 100;
  return {
    teaPerKg: round4(input.blendCostPerKg),
    packingPerKg: round4(packingPerKg),
    overheadPerKg: round4(s.overheadPerKg),
    freightPerKg: round4(freightPerKg),
    financePerKg: round4(financePerKg),
    totalCostPerKg: round4(totalCostPerKg),
    marginPerKg: round4(marginPerKg),
    marginPct: round2(marginPct),
    meetsMinimum: marginPct + 1e-9 >= s.minMarginPct,
    minimumPricePerKg: denom > 0 ? round4(before / denom) : Number.POSITIVE_INFINITY,
  };
}

export interface CustomerCredit {
  creditHold: boolean;
  creditLimit: number;
  outstanding: number;
  overdue: number;
}

export interface PiCheck {
  canIssue: boolean;
  blockers: string[];
  /** Blockers a director may override with a written reason. */
  overridable: boolean;
}

/**
 * Rules before a pro forma invoice can go out:
 * - every line meets the minimum margin
 * - the customer is not on credit hold and has nothing overdue
 * - the new order keeps the customer within the credit limit
 * - the order has at least one line
 */
export function checkPi(
  lines: { marginPct: number; meetsMinimum: boolean; value: number }[],
  credit: CustomerCredit,
  minMarginPct: number,
): PiCheck {
  const blockers: string[] = [];
  if (lines.length === 0) blockers.push("The order has no lines.");
  lines.forEach((l, i) => {
    if (!l.meetsMinimum) {
      blockers.push(`Line ${i + 1} margin ${l.marginPct}% is below the ${minMarginPct}% minimum.`);
    }
  });
  if (credit.creditHold) blockers.push("Customer is on credit hold.");
  if (credit.overdue > 0) blockers.push(`Customer has ${round2(credit.overdue)} overdue.`);
  const orderValue = lines.reduce((s, l) => s + l.value, 0);
  if (credit.creditLimit > 0 && credit.outstanding + orderValue > credit.creditLimit) {
    blockers.push(
      `Order takes the customer to ${round2(credit.outstanding + orderValue)}, above the ${round2(credit.creditLimit)} credit limit.`,
    );
  }
  return {
    canIssue: blockers.length === 0,
    blockers,
    overridable: blockers.length > 0 && lines.length > 0,
  };
}
