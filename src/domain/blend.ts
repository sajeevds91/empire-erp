import { allocateFifo, type FifoLot } from "./fifo";
import { round3, round4 } from "./money";

/** A blend recipe line: a share of a standard tea, e.g. 20% of standard "BP1-A". */
export interface BlendComponentInput {
  standardId: number;
  percent: number;
}

export interface RecipeCheck {
  ok: boolean;
  totalPercent: number;
  errors: string[];
}

export function checkRecipe(components: BlendComponentInput[]): RecipeCheck {
  const errors: string[] = [];
  if (components.length === 0) errors.push("A blend needs at least one component.");
  const seen = new Set<number>();
  for (const c of components) {
    if (!(c.percent > 0)) errors.push("Every component needs a share above 0%.");
    if (seen.has(c.standardId)) errors.push("The same standard is listed twice.");
    seen.add(c.standardId);
  }
  const totalPercent = round4(components.reduce((s, c) => s + c.percent, 0));
  if (Math.abs(totalPercent - 100) > 0.01) {
    errors.push(`Shares add up to ${totalPercent}%, they must add up to 100%.`);
  }
  return { ok: errors.length === 0, totalPercent, errors: [...new Set(errors)] };
}

export interface ComponentCost {
  standardId: number;
  percent: number;
  kgNeeded: number;
  /** Cost per kg the FIFO lots would give for this component. */
  costPerKg: number;
  /** Kg that could not be covered from stock. */
  shortfallKg: number;
  /** True when part of the cost came from the estimate, not from stock. */
  estimated: boolean;
  allocations: { lotId: number; kg: number; costPerKg: number }[];
}

export interface BlendCost {
  kg: number;
  costPerKg: number;
  totalCost: number;
  components: ComponentCost[];
  hasShortfall: boolean;
  usesEstimates: boolean;
}

/**
 * Cost of making `kg` of a blend, using the lots FIFO would actually issue.
 * When stock is short, the missing kg are priced at `estimatePerKg[standardId]`
 * (normally the latest auction price for that standard) and flagged.
 */
export function costBlend(
  components: BlendComponentInput[],
  kg: number,
  lotsByStandard: Map<number, FifoLot[]>,
  estimatePerKg: Map<number, number> = new Map(),
): BlendCost {
  const lines: ComponentCost[] = components.map((c) => {
    const kgNeeded = round3((kg * c.percent) / 100);
    const fifo = allocateFifo(lotsByStandard.get(c.standardId) ?? [], kgNeeded);
    const estimate = estimatePerKg.get(c.standardId);
    let total = fifo.totalCost;
    let estimated = false;
    if (fifo.shortfallKg > 0 && estimate !== undefined) {
      total += fifo.shortfallKg * estimate;
      estimated = true;
    }
    const pricedKg = estimated ? kgNeeded : fifo.allocatedKg;
    return {
      standardId: c.standardId,
      percent: c.percent,
      kgNeeded,
      costPerKg: pricedKg > 0 ? round4(total / pricedKg) : 0,
      shortfallKg: fifo.shortfallKg,
      estimated,
      allocations: fifo.allocations,
    };
  });
  const totalCost = round4(lines.reduce((s, l) => s + l.costPerKg * l.kgNeeded, 0));
  return {
    kg,
    costPerKg: kg > 0 ? round4(totalCost / kg) : 0,
    totalCost,
    components: lines,
    hasShortfall: lines.some((l) => l.shortfallKg > 0),
    usesEstimates: lines.some((l) => l.estimated),
  };
}
