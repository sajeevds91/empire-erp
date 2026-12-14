import { addDays, daysBetween } from "./dates";

/*
 * When a customer is likely to order again. Their last order lasts as long as
 * it takes them to use it at their monthly use, and they order again when it
 * runs out (the lead time is the same each round, so it cancels out). Without
 * a monthly use, the average gap between their past orders stands in.
 */

export interface NextOrder {
  on: string;
  /** use: from the last order's kg and monthly use. gaps: from the average gap between orders. */
  basis: "use" | "gaps";
  /** Days the last order covers, or the average gap. */
  coverDays: number;
}

/** Sales calls the customer this many days before their next expected order. */
export const FOLLOW_UP_LEAD_DAYS = 14;

export function nextExpectedOrder({ orders, monthlyUseKg }: { orders: { on: string; kg: number }[]; monthlyUseKg: number | null }): NextOrder | null {
  const real = orders.filter((o) => o.kg > 0).sort((a, b) => a.on.localeCompare(b.on));
  if (!real.length) return null;
  const last = real[real.length - 1];
  if (monthlyUseKg && monthlyUseKg > 0) {
    const coverDays = Math.round(last.kg / ((monthlyUseKg * 12) / 365));
    return { on: addDays(last.on, coverDays), basis: "use", coverDays };
  }
  if (real.length < 2) return null;
  const coverDays = Math.round(daysBetween(real[0].on, last.on) / (real.length - 1));
  return { on: addDays(last.on, coverDays), basis: "gaps", coverDays };
}

/** The sooner of an open follow-up and two weeks before the next expected order. */
export function followUpDue({ nextExpectedOn, openFollowUpOn }: { nextExpectedOn: string | null; openFollowUpOn: string | null }): string | null {
  const dates = [openFollowUpOn, nextExpectedOn ? addDays(nextExpectedOn, -FOLLOW_UP_LEAD_DAYS) : null].filter((d): d is string => !!d);
  return dates.length ? dates.sort()[0] : null;
}
