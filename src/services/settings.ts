import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { settings } from "@/db/schema";
import { DEFAULT_COST_SETTINGS, type CostSettings } from "@/domain/pricing";
import { DEFAULT_LANDED_COST, type LandedCostSettings } from "@/domain/auction";

export const SETTING_DEFAULTS = {
  cost: DEFAULT_COST_SETTINGS as CostSettings,
  landedCost: DEFAULT_LANDED_COST as LandedCostSettings,
  /** Our buyer names or codes as they appear in the OKLO report. */
  ourBuyers: ["EMPIRE KENYA EPZ LTD", "EMPIRE"] as string[],
  /** Running counters for document numbers. */
  counters: { order: 0, pi: 0 } as { order: number; pi: number },
};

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
export async function nextNumber(db: Db, kind: "order" | "pi", year = new Date().getUTCFullYear()) {
  const c = await getSetting(db, "counters");
  const n = (c[kind] ?? 0) + 1;
  await setSetting(db, "counters", { ...c, [kind]: n });
  const prefix = kind === "order" ? "SO" : "PI";
  return `EKL-${prefix}-${year}-${String(n).padStart(4, "0")}`;
}
