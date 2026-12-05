import { addDays } from "./dates";
import { round2 } from "./money";

/*
 * Exchange rates. Empire Kenya trades in US dollars; the shilling matters for
 * payroll and local bills. Rates come through a provider so a live feed (the
 * Central Bank of Kenya's daily rates, or the bank's) can replace the sample.
 */

export const PAIRS = [
  { code: "USDKES", label: "USD/KES", note: "Shillings to the dollar: payroll and local bills" },
  { code: "GBPUSD", label: "GBP/USD", note: "Dollars to the pound: UK buyers" },
  { code: "EURUSD", label: "EUR/USD", note: "Dollars to the euro: European buyers" },
  { code: "USDLKR", label: "USD/LKR", note: "Rupees to the dollar: Sri Lankan tea, the main rival origin" },
] as const;

export type PairCode = (typeof PAIRS)[number]["code"];

export interface RatePoint {
  date: string;
  rate: number;
}

export interface RatesProvider {
  name: string;
  /** True when the rates are made up for the demo, so pages can say so. */
  sample: boolean;
  /** Weekly closing rates, oldest first, the last one on or before `to`. */
  history(pair: PairCode, to: string, weeks: number): RatePoint[];
}

/** A small seeded random generator, so the sample series is the same on every load. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const SHAPE: Record<PairCode, { base: number; drift: number; swing: number; noise: number; seed: number; dp: number }> = {
  USDKES: { base: 129.2, drift: -0.012, swing: 1.6, noise: 0.35, seed: 11, dp: 2 },
  GBPUSD: { base: 1.27, drift: 0.0002, swing: 0.02, noise: 0.006, seed: 23, dp: 4 },
  EURUSD: { base: 1.08, drift: 0.0001, swing: 0.015, noise: 0.005, seed: 37, dp: 4 },
  USDLKR: { base: 298, drift: -0.03, swing: 3.5, noise: 1.1, seed: 41, dp: 2 },
};

/** Sample weekly rates: a slow drift, a yearly swing and a little noise. Labelled as samples wherever shown. */
export const sampleRates: RatesProvider = {
  name: "Sample rates",
  sample: true,
  history(pair, to, weeks) {
    const s = SHAPE[pair];
    const r = rng(s.seed);
    // Anchor on a fixed Friday so the series doesn't wobble from one day to the next.
    const anchor = Date.UTC(2020, 0, 3);
    const last = Math.floor((Date.parse(`${to}T00:00:00Z`) - anchor) / (7 * 86_400_000));
    const first = last - weeks + 1;
    let walk = 0;
    const out: RatePoint[] = [];
    for (let w = 0; w <= last; w++) {
      walk = walk * 0.9 + (r() - 0.5) * s.noise;
      if (w < first) continue;
      const v = s.base + s.drift * (w - 300) + s.swing * Math.sin((w / 52) * 2 * Math.PI) + walk;
      out.push({ date: addDays("2020-01-03", w * 7), rate: Number(v.toFixed(s.dp)) });
    }
    return out;
  },
};

export interface SensitivityRow {
  /** Shilling move in percent: positive is a stronger shilling (fewer KES to the dollar). */
  movePct: number;
  kesPerUsd: number;
  payrollUsd: number;
  localUsd: number;
  marginUsd: number;
  /** Margin change against today's rate. */
  changeUsd: number;
}

/** What a stronger or weaker shilling does to the dollar cost of KES payroll and local bills, and so to the dollar margin. */
export function shillingSensitivity(
  input: { kesPerUsd: number; payrollKes: number; localKes: number; marginUsd: number },
  moves: number[] = [-10, -5, 0, 5, 10],
): SensitivityRow[] {
  const kes = input.payrollKes + input.localKes;
  const baseUsd = kes / input.kesPerUsd;
  return moves.map((m) => {
    const rate = input.kesPerUsd / (1 + m / 100);
    const change = baseUsd - kes / rate;
    return {
      movePct: m,
      kesPerUsd: round2(rate),
      payrollUsd: round2(input.payrollKes / rate),
      localUsd: round2(input.localKes / rate),
      marginUsd: round2(input.marginUsd + change),
      changeUsd: round2(change),
    };
  });
}
