/*
 * Pallet racking: where a pallet goes, and what a stock count found.
 * Pure, so the rules are tested without a database.
 *
 * A row has bays along it (1 at the aisle front) and levels up it (1 is the
 * floor). A position is row + bay + level.
 */

export interface RowLayout {
  id: number;
  label: string;
  bays: number;
  levels: number;
  /** A row kept for one tea standard. */
  zoneStandardId: number | null;
  sort: number;
}

export interface Pos {
  rowId: number;
  bay: number;
  level: number;
}

export interface Placed extends Pos {
  /** What keeps pallets together: "std:3" for a tea standard, "pack:7" for a packaging item, "packed" for finished goods. */
  group: string;
}

export interface Flag extends Pos {
  state: "blocked" | "reserved";
}

export const posKey = (p: Pos) => `${p.rowId}:${p.bay}:${p.level}`;
export const posLabel = (row: string, p: Pick<Pos, "bay" | "level">) => `${row}-${String(p.bay).padStart(2, "0")}-${p.level}`;

export interface PutAwayItem {
  group: string;
  /** Tea is heavy and goes low; packaging is light and goes high. */
  heavy: boolean;
  standardId?: number | null;
}

/** Every position in the rows that nothing occupies and nobody has blocked or reserved. */
export function freePositions(rows: RowLayout[], placed: Pos[], flags: Flag[]): Pos[] {
  const taken = new Set([...placed, ...flags].map(posKey));
  const out: Pos[] = [];
  for (const r of rows) for (let level = 1; level <= r.levels; level++) for (let bay = 1; bay <= r.bays; bay++) if (!taken.has(posKey({ rowId: r.id, bay, level }))) out.push({ rowId: r.id, bay, level });
  return out;
}

/**
 * The best free position for a pallet:
 * 1. a row zoned for its standard, else an open row, and only then another standard's row;
 * 2. a row that already holds the same group, so like stays with like;
 * 3. heavy pallets as low as possible, light ones as high as possible;
 * 4. next to its own group along the row, or as near the aisle front as possible.
 * Older stock is put away first, so it ends up lower and nearer the front.
 */
export function chooseSlot(rows: RowLayout[], placed: Placed[], flags: Flag[], item: PutAwayItem): Pos | null {
  const free = freePositions(rows, placed, flags);
  if (!free.length) return null;
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const mine = placed.filter((p) => p.group === item.group);
  const zoneScore = (r: RowLayout) => (item.standardId && r.zoneStandardId === item.standardId ? 0 : r.zoneStandardId == null ? 1 : 2);
  const score = (p: Pos) => {
    const r = rowById.get(p.rowId)!;
    const inRow = mine.filter((m) => m.rowId === p.rowId);
    const dist = inRow.length ? Math.min(...inRow.map((m) => Math.abs(m.bay - p.bay))) : p.bay - 1;
    const height = item.heavy ? p.level - 1 : r.levels - p.level;
    return [zoneScore(r), inRow.length ? 0 : 1, height, dist, r.sort, p.bay];
  };
  let best = free[0];
  let bestScore = score(best);
  for (const p of free.slice(1)) {
    const s = score(p);
    for (let i = 0; i < s.length; i++) {
      if (s[i] < bestScore[i]) {
        best = p;
        bestScore = s;
        break;
      }
      if (s[i] > bestScore[i]) break;
    }
  }
  return best;
}

/* ---------- stock counts ---------- */

export type Discrepancy = "missing" | "extra" | "wrong_lot" | "wrong_position" | "kg_diff";

export const DISCREPANCY_LABEL: Record<Discrepancy, string> = {
  missing: "Missing",
  extra: "Extra",
  wrong_lot: "Wrong lot",
  wrong_position: "Wrong position",
  kg_diff: "Kg difference",
};

export interface CountLine extends Pos {
  id: number;
  /** What the system says is here: a pallet of a lot, a pallet of something else, or nothing. */
  expectedPalletId: number | null;
  expectedLotId: number | null;
  expectedKg: number | null;
  /** What was found. Null lot with countedEmpty false means a non-lot pallet was found as expected. */
  countedEmpty: boolean;
  countedLotId: number | null;
  countedKg: number | null;
}

/** Kg within this much of the system figure count as right: a sack weighed again rarely matches to the gram. */
export const KG_TOLERANCE = 0.5;

/**
 * What is wrong at each counted position.
 * - Missing: the system has a pallet, the position is empty, and its lot wasn't found elsewhere in the count.
 * - Extra: something is there that the system doesn't expect anywhere in the count.
 * - Wrong position: a lot expected at one position was found at another; both are marked.
 * - Wrong lot: a different lot is in the position, and it isn't one expected elsewhere.
 * - Kg difference: the right lot, but the weight is off by more than the tolerance.
 */
export function findDiscrepancies(lines: CountLine[]): Map<number, Discrepancy | null> {
  const out = new Map<number, Discrepancy | null>();
  const expectedAt = new Map<number, CountLine[]>();
  const foundAt = new Map<number, CountLine[]>();
  for (const l of lines) {
    if (l.expectedLotId) expectedAt.set(l.expectedLotId, [...(expectedAt.get(l.expectedLotId) ?? []), l]);
    if (!l.countedEmpty && l.countedLotId) foundAt.set(l.countedLotId, [...(foundAt.get(l.countedLotId) ?? []), l]);
  }
  // A lot found somewhere it isn't expected, while one of its expected positions doesn't have it: it was moved.
  const movedFrom = new Set<number>();
  const movedTo = new Set<number>();
  for (const [lotId, found] of foundAt) {
    const exp = expectedAt.get(lotId) ?? [];
    const notHere = exp.filter((e) => e.countedEmpty || e.countedLotId !== lotId);
    const stray = found.filter((f) => f.expectedLotId !== lotId);
    for (let i = 0; i < Math.min(notHere.length, stray.length); i++) {
      movedFrom.add(notHere[i].id);
      movedTo.add(stray[i].id);
    }
  }
  for (const l of lines) {
    let d: Discrepancy | null = null;
    if (movedFrom.has(l.id) && (l.countedEmpty || !l.countedLotId)) d = "wrong_position";
    else if (movedTo.has(l.id) && !l.expectedPalletId) d = "wrong_position";
    else if (l.expectedPalletId && l.countedEmpty) d = "missing";
    else if (!l.expectedPalletId && !l.countedEmpty) d = movedTo.has(l.id) ? "wrong_position" : "extra";
    else if (l.expectedPalletId && !l.countedEmpty && l.expectedLotId && l.countedLotId && l.countedLotId !== l.expectedLotId) d = "wrong_lot";
    else if (l.expectedPalletId && !l.countedEmpty && l.countedKg != null && l.expectedKg != null && Math.abs(l.countedKg - l.expectedKg) > KG_TOLERANCE) d = "kg_diff";
    out.set(l.id, d);
  }
  return out;
}

export const countAccuracy = (found: Map<number, Discrepancy | null>) => {
  const n = found.size;
  return n ? Math.round(([...found.values()].filter((d) => d === null).length / n) * 1000) / 10 : 100;
};

export type Adjustment =
  | { kind: "move"; palletId: number; to: Pos; lotId: number | null; kgDelta: number }
  | { kind: "remove"; palletId: number; lotId: number | null; kg: number }
  | { kind: "add"; at: Pos; lotId: number; kg: number }
  | { kind: "kg"; palletId: number; lotId: number; kgDelta: number };

/** What approving a count does to the pallets and the stock, position by position. */
export function countAdjustments(lines: CountLine[], found: Map<number, Discrepancy | null>): Adjustment[] {
  const out: Adjustment[] = [];
  const used = new Set<number>();
  // Moves first: pair each stray find with a position its lot was expected at and isn't.
  for (const to of lines.filter((l) => found.get(l.id) === "wrong_position" && !l.countedEmpty && l.countedLotId)) {
    const from = lines.find((f) => !used.has(f.id) && f.id !== to.id && f.expectedLotId === to.countedLotId && found.get(f.id) === "wrong_position" && (f.countedEmpty || f.countedLotId !== f.expectedLotId));
    if (!from || !from.expectedPalletId) continue;
    used.add(from.id);
    used.add(to.id);
    out.push({ kind: "move", palletId: from.expectedPalletId, to: { rowId: to.rowId, bay: to.bay, level: to.level }, lotId: to.countedLotId, kgDelta: (to.countedKg ?? from.expectedKg ?? 0) - (from.expectedKg ?? 0) });
  }
  for (const l of lines) {
    if (used.has(l.id)) continue;
    const d = found.get(l.id);
    if (!d) continue;
    if (d === "missing" || (d === "wrong_position" && l.expectedPalletId)) out.push({ kind: "remove", palletId: l.expectedPalletId!, lotId: l.expectedLotId, kg: l.expectedKg ?? 0 });
    else if ((d === "extra" || d === "wrong_position") && l.countedLotId) out.push({ kind: "add", at: { rowId: l.rowId, bay: l.bay, level: l.level }, lotId: l.countedLotId, kg: l.countedKg ?? 0 });
    else if (d === "wrong_lot") {
      out.push({ kind: "remove", palletId: l.expectedPalletId!, lotId: l.expectedLotId, kg: l.expectedKg ?? 0 });
      out.push({ kind: "add", at: { rowId: l.rowId, bay: l.bay, level: l.level }, lotId: l.countedLotId!, kg: l.countedKg ?? 0 });
    } else if (d === "kg_diff" && l.expectedLotId) out.push({ kind: "kg", palletId: l.expectedPalletId!, lotId: l.expectedLotId, kgDelta: (l.countedKg ?? 0) - (l.expectedKg ?? 0) });
  }
  return out;
}
