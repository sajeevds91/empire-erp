import { addDays, monthEnd, shortDate } from "./dates";

/*
 * How long a buyer's tea lasts at their own monthly use, and when they must
 * order so the next container lands before they run dry. Day by day: each
 * receipt lands in the morning, the day's use comes out of what is there,
 * and stock never goes below zero.
 */

export interface RunDownInput {
  receipts: { on: string; kg: number }[];
  monthlyUseKg: number;
  today: string;
  months?: number;
  leadTimeDays: number;
  safetyMonths?: number;
}

export interface RunDownMonth {
  month: string;
  openingKg: number;
  receivedKg: number;
  usedKg: number;
  closingKg: number;
}

export interface RunDown {
  months: RunDownMonth[];
  /** Stock on hand at the end of today. */
  onHandKg: number;
  runOutOn: string | null;
  reorderBy: string | null;
  advice: string;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

function shiftMonth(iso: string, n: number) {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}

export function stockRunDown({ receipts, monthlyUseKg, today, months = 6, leadTimeDays, safetyMonths = 1 }: RunDownInput): RunDown {
  const daily = monthlyUseKg > 0 ? (monthlyUseKg * 12) / 365 : 0;
  const start = shiftMonth(today, -months);
  const end = monthEnd(shiftMonth(today, months));
  const inByDay = new Map<string, number>();
  for (const r of receipts) if (r.kg > 0) inByDay.set(r.on, (inByDay.get(r.on) ?? 0) + r.kg);
  // Tea that arrived before the window is used up day by day from its own
  // arrival, so only what is left of it is carried into the window.
  const first = receipts.reduce((m, r) => (r.kg > 0 && r.on < m ? r.on : m), start);

  const out: RunDownMonth[] = [];
  let stock = 0;
  let onHandKg = 0;
  let runOutOn: string | null = null;
  let cur: RunDownMonth | null = null;
  for (let d = first; d < start; d = addDays(d, 1)) stock = r3(Math.max(0, stock + (inByDay.get(d) ?? 0) - daily));
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const month = d.slice(0, 7);
    if (!cur || cur.month !== month) {
      cur = { month, openingKg: r3(stock), receivedKg: 0, usedKg: 0, closingKg: 0 };
      out.push(cur);
    }
    const received = inByDay.get(d) ?? 0;
    stock += received;
    cur.receivedKg += received;
    const used = Math.min(daily, stock);
    const had = stock > 0.0005;
    stock = r3(stock - used);
    cur.usedKg += used;
    cur.closingKg = stock;
    if (d === today) onHandKg = stock;
    if (d >= today && had && stock <= 0.0005 && !runOutOn) runOutOn = d;
  }
  for (const m of out) {
    m.receivedKg = r3(m.receivedKg);
    m.usedKg = r3(m.usedKg);
  }
  if (!runOutOn && daily > 0 && stock > 0) runOutOn = addDays(end, Math.ceil(stock / daily));
  if (!runOutOn && daily > 0 && onHandKg <= 0.0005) runOutOn = today;

  const reorderBy = runOutOn ? addDays(runOutOn, -leadTimeDays - safetyMonths * 30) : null;
  let advice: string;
  if (!daily) advice = "Tell us how much tea you use a month and we'll show when to order again.";
  else if (!runOutOn) advice = "Your stock looks fine for the next six months.";
  else if (onHandKg <= 0.0005) advice = `Order now: by our reckoning you have no tea in stock, and a new container takes about ${leadTimeDays} days to reach you.`;
  else if (reorderBy! < today)
    advice = `Order now: your tea runs out around ${shortDate(runOutOn, true)}, and a new container takes about ${leadTimeDays} days to reach you.`;
  else
    advice = `Place your next order by ${shortDate(reorderBy, true)}. Your tea runs out around ${shortDate(runOutOn, true)}, and that keeps ${safetyMonths === 1 ? "a month" : `${safetyMonths} months`} in hand while the container is at sea.`;
  return { months: out, onHandKg, runOutOn, reorderBy, advice };
}
