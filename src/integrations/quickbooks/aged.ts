import { ageingBucket } from "@/domain/finance";
import type { AgedRow } from "./types";

/** Aged balances by name in home currency, from open documents with due dates. */
export function agedFrom(rows: { name?: string | null; dueDate?: string | null; balance: number; exchangeRate: number }[], today: string): AgedRow[] {
  const by = new Map<string, AgedRow>();
  for (const r of rows) {
    if (r.balance <= 0) continue;
    const name = r.name ?? "Unnamed";
    const e = by.get(name) ?? { name, current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, total: 0 };
    const v = r.balance * r.exchangeRate;
    const b = r.dueDate ? ageingBucket(r.dueDate, today) : "current";
    if (b === "current") e.current += v;
    else if (b === "1-30") e.d1_30 += v;
    else if (b === "31-60") e.d31_60 += v;
    else if (b === "61-90") e.d61_90 += v;
    else e.d90plus += v;
    e.total += v;
    by.set(name, e);
  }
  return [...by.values()].sort((a, b) => b.total - a.total);
}
