import { round2 } from "./money";

/**
 * Kenyan statutory payroll. Rates come from a dated table kept in Settings,
 * so a Finance Act change is a data edit, not a code change. All amounts are
 * KES per month. Check the table against the KRA PAYE brochure before go-live.
 */

export interface PayeBand {
  /** Upper limit of the band in KES a month; null for the top band. */
  upTo: number | null;
  ratePct: number;
}

export interface PayrollRates {
  validFrom: string;
  payeBands: PayeBand[];
  personalRelief: number;
  nssfEmployeePct: number;
  nssfEmployerPct: number;
  /** Most either side pays to NSSF in a month. */
  nssfMaxEach: number;
  shifPct: number;
  /** SHIF has a minimum monthly deduction. */
  shifMin: number;
  housingEmployeePct: number;
  housingEmployerPct: number;
}

export const DEFAULT_PAYROLL_RATES: PayrollRates[] = [
  {
    validFrom: "2026-02-01",
    payeBands: [
      { upTo: 24_000, ratePct: 10 },
      { upTo: 32_333, ratePct: 25 },
      { upTo: 500_000, ratePct: 30 },
      { upTo: 800_000, ratePct: 32.5 },
      { upTo: null, ratePct: 35 },
    ],
    personalRelief: 2_400,
    nssfEmployeePct: 6,
    nssfEmployerPct: 6,
    nssfMaxEach: 6_480,
    shifPct: 2.75,
    shifMin: 300,
    housingEmployeePct: 1.5,
    housingEmployerPct: 1.5,
  },
];

/** The table in force on a date: the latest one that started on or before it. */
export function ratesOn(table: PayrollRates[], date: string): PayrollRates {
  const sorted = [...table].sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1));
  const r = sorted.find((t) => t.validFrom <= date) ?? sorted[sorted.length - 1];
  if (!r) throw new Error("No payroll rate table set up.");
  return r;
}

export function payeOnTaxable(taxable: number, r: PayrollRates): number {
  let tax = 0;
  let lower = 0;
  for (const b of r.payeBands) {
    const upper = b.upTo ?? Number.POSITIVE_INFINITY;
    if (taxable > lower) tax += (Math.min(taxable, upper) - lower) * (b.ratePct / 100);
    lower = upper;
    if (taxable <= upper) break;
  }
  return round2(Math.max(0, tax - r.personalRelief));
}

export interface Payslip {
  gross: number;
  nssf: number;
  shif: number;
  housing: number;
  taxable: number;
  paye: number;
  net: number;
  employerNssf: number;
  employerHousing: number;
  employerCost: number;
}

/**
 * NSSF, SHIF and the housing levy are deducted before PAYE (allowable
 * deductions since December 2024); PAYE is then charged on the bands less
 * personal relief.
 */
export function payslip(gross: number, r: PayrollRates): Payslip {
  const g = Math.max(0, gross);
  const nssf = round2(Math.min((g * r.nssfEmployeePct) / 100, r.nssfMaxEach));
  const employerNssf = round2(Math.min((g * r.nssfEmployerPct) / 100, r.nssfMaxEach));
  const shif = g > 0 ? round2(Math.max((g * r.shifPct) / 100, r.shifMin)) : 0;
  const housing = round2((g * r.housingEmployeePct) / 100);
  const employerHousing = round2((g * r.housingEmployerPct) / 100);
  const taxable = round2(Math.max(0, g - nssf - shif - housing));
  const paye = payeOnTaxable(taxable, r);
  return {
    gross: round2(g),
    nssf,
    shif,
    housing,
    taxable,
    paye,
    net: round2(g - nssf - shif - housing - paye),
    employerNssf,
    employerHousing,
    employerCost: round2(g + employerNssf + employerHousing),
  };
}
