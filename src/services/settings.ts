import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { settings } from "@/db/schema";
import { DEFAULT_COST_SETTINGS, type CostSettings } from "@/domain/pricing";
import { DEFAULT_LANDED_COST, type LandedCostSettings } from "@/domain/auction";
import { DEFAULT_LICENCES, type LicenceRenewal } from "@/domain/compliance";
import { DEFAULT_LEVY, type LevySettings } from "@/domain/finance";
import { DEFAULT_PAYROLL_RATES, type PayrollRates } from "@/domain/payroll";

export const SETTING_DEFAULTS = {
  cost: DEFAULT_COST_SETTINGS as CostSettings,
  landedCost: DEFAULT_LANDED_COST as LandedCostSettings,
  /** Our buyer names or codes as they appear in the OKLO report. */
  ourBuyers: ["EMPIRE KENYA EPZ LTD", "EMPIRE"] as string[],
  /** Running counters for document numbers. */
  counters: { order: 0, pi: 0 } as Partial<Record<CounterKind, number>>,
  levy: DEFAULT_LEVY as LevySettings,
  /** Dated Kenyan payroll rate tables; the latest one in force on the pay date is used. */
  payrollRates: DEFAULT_PAYROLL_RATES as PayrollRates[],
  licences: DEFAULT_LICENCES as LicenceRenewal[],
  /** KES per USD, for showing payroll and KES bills next to USD sales. */
  kesPerUsd: { rate: 129 } as { rate: number },
  /** Days with no action before an open order shows as unattended. */
  sales: { unattendedDays: 5 } as { unattendedDays: number },
  /** Packed tea above this moisture can't be loaded. */
  quality: { moistureMaxPct: 7 } as { moistureMaxPct: number },
  /** Cash at the bank in USD and the credit lines behind it, for the 90-day capital view. Sample figures until finance enters real ones. */
  treasury: {
    cashUsd: 45_000,
    facilities: [
      { name: "Trade finance line", limitUsd: 250_000, drawnUsd: 180_000 },
      { name: "Overdraft", limitUsd: 50_000, drawnUsd: 10_000 },
    ],
  } as Treasury,
};

export interface Facility {
  name: string;
  limitUsd: number;
  drawnUsd: number;
}
export interface Treasury {
  cashUsd: number;
  facilities: Facility[];
}

export type CounterKind = "order" | "pi" | "shop" | "po" | "shipment" | "invoice";
const PREFIX: Record<CounterKind, string> = { order: "SO", pi: "PI", shop: "SH", po: "PO", shipment: "SHP", invoice: "INV" };

export type SettingKey = keyof typeof SETTING_DEFAULTS;

export async function getSetting<K extends SettingKey>(db: Db, key: K): Promise<(typeof SETTING_DEFAULTS)[K]> {
  const row = await db.query.settings.findFirst({ where: eq(settings.key, key) });
  const def = SETTING_DEFAULTS[key];
  if (!row) return def;
  if (Array.isArray(def)) return row.value as (typeof SETTING_DEFAULTS)[K];
  return { ...(def as object), ...(row.value as object) } as (typeof SETTING_DEFAULTS)[K];
}

export async function setSetting<K extends SettingKey>(db: Db, key: K, value: (typeof SETTING_DEFAULTS)[K]) {
  await db
    .insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
}

/** Next document number, e.g. EKL-SO-2026-0001. Runs inside the caller's transaction. */
export async function nextNumber(db: Db, kind: CounterKind, year = new Date().getUTCFullYear()) {
  const c = await getSetting(db, "counters");
  const n = (c[kind] ?? 0) + 1;
  await setSetting(db, "counters", { ...c, [kind]: n });
  return `EKL-${PREFIX[kind]}-${year}-${String(n).padStart(4, "0")}`;
}
