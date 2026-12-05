import { KG_EPSILON, round3, round4 } from "./money";

/**
 * Strict FIFO allocation of tea stock.
 *
 * Why it matters: newer auction tea is often cheaper. If staff issue new lots
 * first, old expensive stock is left behind, recorded costs look better than
 * they are and margins are overstated. The ERP therefore only issues stock
 * through this allocator, oldest lot first.
 */

export interface FifoLot {
  id: number;
  /** The date that decides age: the auction sale date, or purchase date. */
  acquiredOn: string; // ISO date (YYYY-MM-DD)
  remainingKg: number;
  costPerKg: number;
  /** Lots that failed QC or are on hold are never allocated. */
  available: boolean;
}

export interface FifoAllocation {
  lotId: number;
  kg: number;
  costPerKg: number;
}

export interface FifoResult {
  allocations: FifoAllocation[];
  allocatedKg: number;
  shortfallKg: number;
  totalCost: number;
  /** Weighted cost per kg of what was allocated (0 when nothing allocated). */
  averageCostPerKg: number;
}

/** Oldest first; ties broken by lot id so the order is always the same. */
export function fifoOrder<T extends Pick<FifoLot, "acquiredOn" | "id">>(lots: T[]): T[] {
  return [...lots].sort((a, b) =>
    a.acquiredOn === b.acquiredOn ? a.id - b.id : a.acquiredOn < b.acquiredOn ? -1 : 1,
  );
}

export function allocateFifo(lots: FifoLot[], kgNeeded: number): FifoResult {
  if (!(kgNeeded > 0)) {
    return { allocations: [], allocatedKg: 0, shortfallKg: 0, totalCost: 0, averageCostPerKg: 0 };
  }
  const allocations: FifoAllocation[] = [];
  let remaining = kgNeeded;
  for (const lot of fifoOrder(lots)) {
    if (remaining <= KG_EPSILON) break;
    if (!lot.available || lot.remainingKg <= KG_EPSILON) continue;
    const take = round3(Math.min(lot.remainingKg, remaining));
    allocations.push({ lotId: lot.id, kg: take, costPerKg: lot.costPerKg });
    remaining = round3(remaining - take);
  }
  const allocatedKg = round3(allocations.reduce((s, a) => s + a.kg, 0));
  const totalCost = allocations.reduce((s, a) => s + a.kg * a.costPerKg, 0);
  return {
    allocations,
    allocatedKg,
    shortfallKg: round3(Math.max(0, kgNeeded - allocatedKg)),
    totalCost: round4(totalCost),
    averageCostPerKg: allocatedKg > 0 ? round4(totalCost / allocatedKg) : 0,
  };
}

/**
 * Checks a manual pick against FIFO. Returns the lots that are older than the
 * picked lot and still have stock: if any exist, the pick breaks FIFO.
 */
export function olderLotsSkipped(lots: FifoLot[], pickedLotId: number): FifoLot[] {
  const picked = lots.find((l) => l.id === pickedLotId);
  if (!picked) throw new Error(`Lot ${pickedLotId} not found`);
  const ordered = fifoOrder(lots);
  const idx = ordered.findIndex((l) => l.id === pickedLotId);
  return ordered
    .slice(0, idx)
    .filter((l) => l.available && l.remainingKg > KG_EPSILON);
}
