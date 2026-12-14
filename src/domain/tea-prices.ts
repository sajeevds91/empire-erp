import { addDays } from "./dates";

/*
 * Weekly auction price history per tea standard, for the buyer. Until enough
 * real sales are imported from the OKLO reports, a provider gives sample
 * prices: the standard's estimate, a yearly season (dear in the dry months,
 * cheap in the long-rains flush), the sample events below, and a little noise.
 * Every screen labels these as samples.
 */

export type EventKind = "weather" | "demand" | "shipping";

export interface MarketEvent {
  date: string;
  kind: EventKind;
  title: string;
  /** Rough effect on prices while it lasts, in percent. */
  effectPct: number;
  weeks: number;
  sample: true;
}

export const SAMPLE_EVENTS: MarketEvent[] = [
  { date: "2023-02-07", kind: "weather", title: "Dry spell cuts the crop west of the Rift", effectPct: 12, weeks: 8, sample: true },
  { date: "2023-05-09", kind: "weather", title: "Long rains bring a heavy crop", effectPct: -9, weeks: 10, sample: true },
  { date: "2023-09-05", kind: "demand", title: "Pakistan buyers return as import curbs ease", effectPct: 7, weeks: 8, sample: true },
  { date: "2024-01-16", kind: "shipping", title: "Red Sea diversions: freight up, Gulf buyers hold back", effectPct: -6, weeks: 10, sample: true },
  { date: "2024-06-11", kind: "demand", title: "Dollar shortage in Egypt slows buying", effectPct: -8, weeks: 12, sample: true },
  { date: "2025-03-04", kind: "weather", title: "Late rains: drought in the tea zones", effectPct: 11, weeks: 9, sample: true },
  { date: "2025-10-07", kind: "demand", title: "Strong Middle East buying ahead of winter", effectPct: 6, weeks: 8, sample: true },
  { date: "2026-04-14", kind: "weather", title: "El Niño rains, record crop", effectPct: -10, weeks: 12, sample: true },
  { date: "2026-08-18", kind: "shipping", title: "Congestion at Mombasa port", effectPct: -4, weeks: 6, sample: true },
];

export interface PricePoint {
  date: string;
  pricePerKg: number;
}

export interface PriceHistoryProvider {
  name: string;
  sample: boolean;
  history(standard: { code: string; estimatePerKg: number | null }, to: string, weeks?: number): PricePoint[];
}

const WEEK = 7 * 86_400_000;
/** Mombasa sales run on Tuesdays; the sample is anchored on one. */
const ANCHOR = "2020-01-07";

function seedOf(code: string) {
  let h = 2166136261;
  for (const c of code) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const days = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000;

/** How much of an event's effect applies on a date: ramps in over two weeks, holds, fades over the second half. */
function eventWeight(e: MarketEvent, date: string) {
  const w = days(e.date, date) / 7;
  if (w < 0 || w > e.weeks) return 0;
  if (w < 2) return w / 2;
  if (w < e.weeks / 2) return 1;
  return Math.max(0, 1 - (w - e.weeks / 2) / (e.weeks / 2));
}

/** Week of the year, 1 to 53, from the date's own calendar year. */
export function weekOfYear(date: string) {
  return Math.floor(days(`${date.slice(0, 4)}-01-01`, date) / 7) + 1;
}

/** Sample weekly prices: 208 weeks back from the last sale on or before `to`, plus that sale. */
export function samplePrices(standard: { code: string; estimatePerKg: number | null }, to: string, weeks = 208): PricePoint[] {
  const base = standard.estimatePerKg && standard.estimatePerKg > 0 ? standard.estimatePerKg : 2.8;
  const r = rng(seedOf(standard.code));
  const last = Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${ANCHOR}T00:00:00Z`)) / WEEK);
  const first = last - weeks;
  const out: PricePoint[] = [];
  let walk = 0;
  for (let w = 0; w <= last; w++) {
    walk = walk * 0.85 + (r() - 0.5) * 0.05;
    if (w < first) continue;
    const date = addDays(ANCHOR, w * 7);
    // Dear in the dry first quarter, cheapest in the long-rains flush around May and June.
    const season = 0.07 * Math.cos(((weekOfYear(date) - 8) / 52) * 2 * Math.PI);
    const events = SAMPLE_EVENTS.reduce((s, e) => s + (e.effectPct / 100) * eventWeight(e, date), 0);
    const price = base * (1 + season + events + walk);
    out.push({ date, pricePerKg: Math.max(0.9, Number(price.toFixed(2))) });
  }
  return out;
}

export const samplePriceHistory: PriceHistoryProvider = { name: "Sample auction prices", sample: true, history: (s, to, w) => samplePrices(s, to, w) };

/** The same weeks laid over each other, one line per year, so seasons can be compared. */
export function yearOverlay(points: PricePoint[]) {
  const by = new Map<number, { week: number; date: string; pricePerKg: number }[]>();
  for (const p of points) {
    const y = Number(p.date.slice(0, 4));
    const list = by.get(y) ?? [];
    list.push({ week: weekOfYear(p.date), date: p.date, pricePerKg: p.pricePerKg });
    by.set(y, list);
  }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([year, pts]) => ({ year, points: pts }));
}

/** Events that fall inside the price window, for markers. */
export const eventsBetween = (from: string, to: string) => SAMPLE_EVENTS.filter((e) => e.date >= from && e.date <= to);
