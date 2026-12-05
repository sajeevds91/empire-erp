/*
 * Blend balancers: blended tea kept back from an order so the next run of the
 * same blend can be matched to it. These are the pure sums behind them.
 */

export interface Source {
  lotId: number;
  standardId: number | null;
  kg: number;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Splits kg over the sources in proportion to their kg, to 3 dp, with the
 * rounding remainder on the largest source so the parts sum to exactly kg.
 */
export function splitBySources<T extends Source>(sources: T[], kg: number): T[] {
  const total = sources.reduce((s, x) => s + Math.max(0, x.kg), 0);
  if (!(kg > 0) || !(total > 0)) return [];
  const parts = sources.map((s) => ({ ...s, kg: r3((Math.max(0, s.kg) / total) * kg) }));
  let largest = 0;
  for (let i = 1; i < sources.length; i++) if (sources[i].kg > sources[largest].kg) largest = i;
  const diff = r3(kg - parts.reduce((s, p) => s + p.kg, 0));
  parts[largest].kg = r3(parts[largest].kg + diff);
  return parts.filter((p) => p.kg > 0);
}

/** The kg of each standard a recipe calls for in a given kg of blend. */
export function recipeStandards(components: { standardId: number; percent: number }[], kg: number) {
  return components.map((c) => ({ standardId: c.standardId, kg: r3((c.percent / 100) * kg) }));
}
