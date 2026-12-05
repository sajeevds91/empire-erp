import { and, desc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { pnlReports } from "@/db/schema";
import { benchmarkTable, computeRatios, PNL_LINES, pnlFlags, type PnlLines } from "@/domain/pnl";

export const KENYA = "EKL";
export const BENCHMARK = "ETL";

export async function savePnl(
  db: Db,
  input: { companyCode: string; period: string; currency: string; lines: PnlLines; ytdLines?: PnlLines; source?: string },
) {
  if (!/^\d{4}-\d{2}$/.test(input.period)) throw new Error("Period must look like 2026-05.");
  const clean = (l?: PnlLines) =>
    l ? Object.fromEntries(Object.entries(l).filter(([, v]) => typeof v === "number" && Number.isFinite(v))) as Record<string, number> : undefined;
  const values = {
    companyCode: input.companyCode,
    period: input.period,
    currency: input.currency,
    lines: clean(input.lines)!,
    ytdLines: clean(input.ytdLines) ?? null,
    source: input.source ?? null,
  };
  await db
    .insert(pnlReports)
    .values(values)
    .onConflictDoUpdate({ target: [pnlReports.companyCode, pnlReports.period], set: values });
}

/** Parses "revenue,1750000" lines (or the same as a CSV export) into P&L lines. */
export function parsePnlCsv(text: string): { lines: PnlLines; ytdLines: PnlLines; unknown: string[] } {
  const lines: PnlLines = {};
  const ytdLines: PnlLines = {};
  const unknown: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const [codeRaw, month, ytd] = raw.split(",").map((s) => s.trim());
    if (!codeRaw || codeRaw.toLowerCase() === "code") continue;
    const code = codeRaw.toLowerCase();
    const known = code in PNL_LINES || code.endsWith("_pct");
    if (!known) {
      unknown.push(codeRaw);
      continue;
    }
    const m = Number(month?.replace(/[\s,]/g, ""));
    const y = Number(ytd?.replace(/[\s,]/g, ""));
    if (month && Number.isFinite(m)) lines[code] = m;
    if (ytd && Number.isFinite(y)) ytdLines[code] = y;
  }
  return { lines, ytdLines, unknown };
}

export async function periods(db: Db) {
  const rows = await db.select({ company: pnlReports.companyCode, period: pnlReports.period }).from(pnlReports);
  return rows;
}

async function report(db: Db, company: string, period?: string) {
  const [r] = await db
    .select()
    .from(pnlReports)
    .where(period ? and(eq(pnlReports.companyCode, company), eq(pnlReports.period, period)) : eq(pnlReports.companyCode, company))
    .orderBy(desc(pnlReports.period))
    .limit(1);
  return r ?? null;
}

/** The directors' view: latest Kenya month (or the one asked for) against the latest Empire Teas month on or before it. */
export async function directorsView(db: Db, period?: string) {
  const kenya = await report(db, KENYA, period);
  if (!kenya) return null;
  const all = await db
    .select()
    .from(pnlReports)
    .where(eq(pnlReports.companyCode, BENCHMARK))
    .orderBy(desc(pnlReports.period));
  const benchmark = all.find((r) => r.period <= kenya.period) ?? all[0] ?? null;
  const k = computeRatios(kenya.lines);
  const b = benchmark ? computeRatios(benchmark.lines) : {};
  return {
    kenya,
    benchmark,
    kenyaRatios: k,
    kenyaYtdRatios: kenya.ytdLines ? computeRatios(kenya.ytdLines) : null,
    table: benchmarkTable(k, b),
    flags: pnlFlags(kenya.lines, benchmark?.lines ?? {}, kenya.ytdLines ?? undefined, benchmark?.ytdLines ?? undefined),
  };
}
