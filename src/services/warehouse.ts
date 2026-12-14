import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  lots,
  packagingItems,
  palletMoves,
  pallets,
  positionFlags,
  rackRows,
  shopOrders,
  stockCountLines,
  stockCounts,
  stockMovements,
  teaStandards,
  warehouses,
} from "@/db/schema";
import { daysBetween } from "@/domain/dates";
import { round2 } from "@/domain/money";
import {
  chooseSlot,
  countAccuracy,
  countAdjustments,
  findDiscrepancies,
  posKey,
  type CountLine,
  type Discrepancy,
  type Flag,
  type Placed,
  type Pos,
  type RowLayout,
} from "@/domain/warehouse";

/** A pallet of tea holds up to this many kg: about sixteen 60 kg sacks. */
export const PALLET_KG = 1000;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Conn = Db | Tx;
export type Pallet = typeof pallets.$inferSelect;

/* ---------- layout ---------- */

export async function listWarehouses(db: Db) {
  return db.select().from(warehouses).orderBy(asc(warehouses.id));
}

export async function createWarehouse(db: Db, input: { code: string; name: string }) {
  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();
  if (!code || !name) throw new Error("Give the warehouse a code and a name.");
  if (await db.query.warehouses.findFirst({ where: eq(warehouses.code, code) })) throw new Error(`There is already a warehouse ${code}.`);
  const [w] = await db.insert(warehouses).values({ code, name }).returning();
  return w;
}

function checkSize(bays: number, levels: number) {
  if (!Number.isInteger(bays) || bays < 1 || bays > 60) throw new Error("A row needs 1 to 60 bays.");
  if (!Number.isInteger(levels) || levels < 1 || levels > 20) throw new Error("A row needs 1 to 20 levels.");
}

export async function addRow(db: Db, input: { warehouseId: number; label: string; bays: number; levels: number; zoneStandardId?: number | null }) {
  const label = input.label.trim().toUpperCase();
  if (!label) throw new Error("Give the row a label.");
  checkSize(input.bays, input.levels);
  const existing = await db.select().from(rackRows).where(eq(rackRows.warehouseId, input.warehouseId));
  if (existing.some((r) => r.label === label)) throw new Error(`There is already a row ${label} here.`);
  const [r] = await db
    .insert(rackRows)
    .values({ warehouseId: input.warehouseId, label, bays: input.bays, levels: input.levels, zoneStandardId: input.zoneStandardId ?? null, sort: existing.length + 1 })
    .returning();
  return r;
}

/** Resize or re-zone a row. It can't shrink past a pallet or a flag. */
export async function updateRow(db: Db, id: number, input: { bays: number; levels: number; zoneStandardId: number | null }) {
  checkSize(input.bays, input.levels);
  const ps = await db.select().from(pallets).where(eq(pallets.rowId, id));
  if (ps.some((p) => p.bay > input.bays || p.level > input.levels)) throw new Error("There are pallets beyond that size. Move them first.");
  await db.delete(positionFlags).where(and(eq(positionFlags.rowId, id), sql`(${positionFlags.bay} > ${input.bays} or ${positionFlags.level} > ${input.levels})`));
  await db.update(rackRows).set(input).where(eq(rackRows.id, id));
}

async function rowsOf(db: Conn, warehouseId: number): Promise<RowLayout[]> {
  return db.select().from(rackRows).where(eq(rackRows.warehouseId, warehouseId)).orderBy(asc(rackRows.sort), asc(rackRows.id));
}

async function defaultWarehouseId(db: Conn) {
  const [w] = await db.select().from(warehouses).orderBy(asc(warehouses.id)).limit(1);
  return w?.id ?? null;
}

/** The group a pallet keeps with: its standard for tea, its item for packaging. */
async function groupOf(db: Conn, p: Pick<Pallet, "kind" | "lotId" | "itemId">, cache = new Map<number, number | null>()) {
  if (p.kind === "lot" && p.lotId) {
    if (!cache.has(p.lotId)) cache.set(p.lotId, (await db.query.lots.findFirst({ where: eq(lots.id, p.lotId) }))?.standardId ?? null);
    const s = cache.get(p.lotId);
    return s ? `std:${s}` : "std:none";
  }
  return p.kind === "packaging" ? `pack:${p.itemId}` : "packed";
}

async function occupancy(db: Conn, rows: RowLayout[]) {
  const ids = rows.map((r) => r.id);
  if (!ids.length) return { placed: [] as Placed[], flags: [] as Flag[] };
  const ps = await db.select({ p: pallets, std: lots.standardId }).from(pallets).leftJoin(lots, eq(pallets.lotId, lots.id)).where(inArray(pallets.rowId, ids));
  const placed: Placed[] = ps.map(({ p, std }) => ({ rowId: p.rowId, bay: p.bay, level: p.level, group: p.kind === "lot" ? (std ? `std:${std}` : "std:none") : p.kind === "packaging" ? `pack:${p.itemId}` : "packed" }));
  const flags = (await db.select().from(positionFlags).where(inArray(positionFlags.rowId, ids))).map((f) => ({ rowId: f.rowId, bay: f.bay, level: f.level, state: f.state as Flag["state"] }));
  return { placed, flags };
}

async function logMove(db: Conn, m: { palletId: number; kind: string; from?: Pos | null; to?: Pos | null; reason?: string | null; by: string }) {
  await db.insert(palletMoves).values({
    palletId: m.palletId,
    kind: m.kind,
    fromRowId: m.from?.rowId,
    fromBay: m.from?.bay,
    fromLevel: m.from?.level,
    toRowId: m.to?.rowId,
    toBay: m.to?.bay,
    toLevel: m.to?.level,
    reason: m.reason ?? null,
    by: m.by,
  });
}

/* ---------- put-away and moves ---------- */

/** One pallet to the best free position. Throws when the warehouse is full. */
export async function putAwayPallet(
  db: Conn,
  item: { kind: "lot" | "packaging" | "packed"; lotId?: number | null; itemId?: number | null; shopOrderId?: number | null; qty: number },
  by: string,
  warehouseId?: number | null,
) {
  const wid = warehouseId ?? (await defaultWarehouseId(db));
  if (!wid) throw new Error("Set up a warehouse first.");
  const rows = await rowsOf(db, wid);
  const { placed, flags } = await occupancy(db, rows);
  const group = await groupOf(db, { kind: item.kind, lotId: item.lotId ?? null, itemId: item.itemId ?? null });
  const standardId = group.startsWith("std:") && group !== "std:none" ? Number(group.slice(4)) : null;
  const slot = chooseSlot(rows, placed, flags, { group, heavy: item.kind !== "packaging", standardId });
  if (!slot) throw new Error("There is no free pallet position in this warehouse.");
  const [p] = await db
    .insert(pallets)
    .values({ ...slot, kind: item.kind, lotId: item.lotId ?? null, itemId: item.itemId ?? null, shopOrderId: item.shopOrderId ?? null, qty: round2(item.qty) })
    .returning();
  await logMove(db, { palletId: p.id, kind: "put_away", to: slot, by });
  return p;
}

/** Puts away whatever of a lot isn't on a pallet yet, in pallets of up to a tonne. */
export async function putAwayLot(db: Conn, lotId: number, by: string, warehouseId?: number | null) {
  const lot = await db.query.lots.findFirst({ where: eq(lots.id, lotId) });
  if (!lot) throw new Error("Lot not found.");
  const onPallets = (await db.select().from(pallets).where(eq(pallets.lotId, lotId))).reduce((s, p) => s + p.qty, 0);
  let left = round2(lot.remainingKg - onPallets);
  const out: Pallet[] = [];
  while (left > 0.0005) {
    const qty = Math.min(PALLET_KG, left);
    out.push(await putAwayPallet(db, { kind: "lot", lotId, qty }, by, warehouseId));
    left = round2(left - qty);
  }
  return out;
}

/**
 * Takes tea issued to an order off its lot's pallets, smallest pallet first, so the racks
 * hold what the lot's stock says and a later count doesn't take the same kg off again.
 */
export async function pickFromPallets(db: Conn, lotId: number, by: string, reason: string) {
  const lot = await db.query.lots.findFirst({ where: eq(lots.id, lotId) });
  if (!lot) return;
  const ps = (await db.select().from(pallets).where(eq(pallets.lotId, lotId))).sort((a, b) => a.qty - b.qty || b.id - a.id);
  let over = round2(ps.reduce((t, p) => t + p.qty, 0) - lot.remainingKg);
  for (const p of ps) {
    if (over <= 0.0005) break;
    const take = Math.min(p.qty, over);
    if (take >= p.qty - 0.0005) await db.delete(pallets).where(eq(pallets.id, p.id));
    else await db.update(pallets).set({ qty: round2(p.qty - take) }).where(eq(pallets.id, p.id));
    await logMove(db, { palletId: p.id, kind: "issued", from: p, reason: `${reason}, ${round2(take)} kg`, by });
    over = round2(over - take);
  }
}

/** Best effort after a purchase: a full or missing warehouse leaves the lot in "to put away". */
export async function tryPutAwayLot(db: Conn, lotId: number, by: string) {
  try {
    if (!(await defaultWarehouseId(db))) return [];
    return await putAwayLot(db, lotId, by);
  } catch {
    return [];
  }
}

async function checkFree(db: Conn, to: Pos, ignorePallet?: number) {
  const row = await db.query.rackRows.findFirst({ where: eq(rackRows.id, to.rowId) });
  if (!row || to.bay < 1 || to.level < 1 || to.bay > row.bays || to.level > row.levels) throw new Error("There is no such position.");
  const there = await db.query.pallets.findFirst({ where: and(eq(pallets.rowId, to.rowId), eq(pallets.bay, to.bay), eq(pallets.level, to.level)) });
  if (there && there.id !== ignorePallet) throw new Error("That position is taken.");
  const flag = await db.query.positionFlags.findFirst({ where: and(eq(positionFlags.rowId, to.rowId), eq(positionFlags.bay, to.bay), eq(positionFlags.level, to.level)) });
  if (flag) throw new Error(`That position is ${flag.state}.`);
}

export async function movePallet(db: Db, palletId: number, to: Pos, by: string, reason?: string) {
  const p = await db.query.pallets.findFirst({ where: eq(pallets.id, palletId) });
  if (!p) throw new Error("Pallet not found.");
  await checkFree(db, to, p.id);
  await db.transaction(async (tx) => {
    await tx.update(pallets).set({ rowId: to.rowId, bay: to.bay, level: to.level }).where(eq(pallets.id, p.id));
    await logMove(tx, { palletId: p.id, kind: "move", from: p, to, reason: reason?.trim() || null, by });
  });
}

/** Block a position (a damaged beam) or reserve it (an expected delivery). Null clears it. */
export async function setPositionFlag(db: Db, pos: Pos, state: "blocked" | "reserved" | null, note?: string) {
  await db.delete(positionFlags).where(and(eq(positionFlags.rowId, pos.rowId), eq(positionFlags.bay, pos.bay), eq(positionFlags.level, pos.level)));
  if (!state) return;
  const there = await db.query.pallets.findFirst({ where: and(eq(pallets.rowId, pos.rowId), eq(pallets.bay, pos.bay), eq(pallets.level, pos.level)) });
  if (there) throw new Error("Move the pallet off that position first.");
  await db.insert(positionFlags).values({ ...pos, state, note: note?.trim() || null });
}

/* ---------- the view ---------- */

export interface CellView extends Pos {
  palletId: number | null;
  kind: "lot" | "packaging" | "packed" | null;
  state: "blocked" | "reserved" | null;
  label: string;
  detail: string;
  standardId: number | null;
  standardCode: string | null;
  qty: number;
  ageDays: number | null;
  qc: string | null;
  discrepancy?: Discrepancy | null;
}

export async function warehouseView(db: Db, warehouseId: number, today = new Date().toISOString().slice(0, 10)) {
  const wh = await db.query.warehouses.findFirst({ where: eq(warehouses.id, warehouseId) });
  if (!wh) throw new Error("Warehouse not found.");
  const rows = await rowsOf(db, warehouseId);
  const ids = rows.map((r) => r.id);
  const ps = ids.length
    ? await db
        .select({ p: pallets, lot: lots, std: teaStandards, item: packagingItems, so: shopOrders })
        .from(pallets)
        .leftJoin(lots, eq(pallets.lotId, lots.id))
        .leftJoin(teaStandards, eq(lots.standardId, teaStandards.id))
        .leftJoin(packagingItems, eq(pallets.itemId, packagingItems.id))
        .leftJoin(shopOrders, eq(pallets.shopOrderId, shopOrders.id))
        .where(inArray(pallets.rowId, ids))
    : [];
  const flags = ids.length ? await db.select().from(positionFlags).where(inArray(positionFlags.rowId, ids)) : [];
  const at = new Map(ps.map((x) => [posKey(x.p), x]));
  const flagAt = new Map(flags.map((f) => [posKey(f), f]));

  const cells = new Map<number, CellView[]>();
  for (const r of rows) {
    const list: CellView[] = [];
    for (let level = r.levels; level >= 1; level--)
      for (let bay = 1; bay <= r.bays; bay++) {
        const k = posKey({ rowId: r.id, bay, level });
        const x = at.get(k);
        const f = flagAt.get(k);
        if (!x) {
          list.push({ rowId: r.id, bay, level, palletId: null, kind: null, state: (f?.state as CellView["state"]) ?? null, label: f ? (f.state === "blocked" ? "Blocked" : "Reserved") : "Empty", detail: f?.note ?? "", standardId: null, standardCode: null, qty: 0, ageDays: null, qc: null });
          continue;
        }
        const kind = x.p.kind as CellView["kind"];
        const label =
          kind === "lot"
            ? `${x.std?.code ?? "No standard"}: ${x.lot?.garden ?? "Lot"} ${x.lot?.grade ?? ""}`.trim()
            : kind === "packaging"
              ? x.item?.name ?? "Packaging"
              : `Packed ${x.so?.shopOrderNo ?? ""}`.trim();
        const detail =
          kind === "lot"
            ? `${x.lot?.saleNo ? `Sale ${x.lot.saleNo}` : "Private"}${x.lot?.brokerLot ? `, lot ${x.lot.brokerLot}` : ""}`
            : kind === "packaging"
              ? `${x.item?.code ?? ""}`
              : "Finished goods";
        list.push({
          rowId: r.id,
          bay,
          level,
          palletId: x.p.id,
          kind,
          state: null,
          label,
          detail,
          standardId: x.std?.id ?? null,
          standardCode: x.std?.code ?? null,
          qty: x.p.qty,
          ageDays: x.lot ? daysBetween(x.lot.saleDate, today) : null,
          qc: x.lot?.qcStatus ?? null,
        });
      }
    cells.set(r.id, list);
  }

  const total = rows.reduce((s, r) => s + r.bays * r.levels, 0);
  const used = ps.length;
  const blocked = flags.filter((f) => f.state === "blocked").length;
  const reserved = flags.filter((f) => f.state === "reserved").length;
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
  const maxLevels = Math.max(0, ...rows.map((r) => r.levels));
  const levels = Array.from({ length: maxLevels }, (_, i) => {
    const level = i + 1;
    const slots = rows.filter((r) => r.levels >= level).reduce((s, r) => s + r.bays, 0);
    const n = ps.filter((x) => x.p.level === level).length;
    return { level, slots, used: n, usagePct: pct(n, slots) };
  });

  const stdMap = new Map<string, { code: string; name: string; standardId: number | null; pallets: number; kg: number; rows: Set<string> }>();
  for (const x of ps) {
    const key = x.p.kind === "lot" ? `std:${x.std?.id ?? "none"}` : x.p.kind;
    const name = x.p.kind === "lot" ? x.std?.name ?? "No standard yet" : x.p.kind === "packaging" ? "Packaging" : "Packed goods";
    const code = x.p.kind === "lot" ? x.std?.code ?? "None" : x.p.kind === "packaging" ? "Packaging" : "Packed";
    const g = stdMap.get(key) ?? { code, name, standardId: x.std?.id ?? null, pallets: 0, kg: 0, rows: new Set<string>() };
    g.pallets++;
    if (x.p.kind !== "packaging") g.kg += x.p.qty;
    g.rows.add(rows.find((r) => r.id === x.p.rowId)!.label);
    stdMap.set(key, g);
  }

  return {
    warehouse: wh,
    rows: rows.map((r) => {
      const n = ps.filter((x) => x.p.rowId === r.id).length;
      return { row: r, cells: cells.get(r.id)!, used: n, total: r.bays * r.levels, usagePct: pct(n, r.bays * r.levels) };
    }),
    total,
    used,
    blocked,
    reserved,
    available: total - used - blocked - reserved,
    usagePct: pct(used, total),
    levels,
    byStandard: [...stdMap.values()].map((g) => ({ ...g, rows: [...g.rows].sort() })).sort((a, b) => b.pallets - a.pallets),
  };
}

/** Lots with stock that isn't on a pallet yet. */
export async function awaitingPutAway(db: Db) {
  const ls = await db.select().from(lots).where(gt(lots.remainingKg, 0)).orderBy(asc(lots.saleDate), asc(lots.id));
  const ps = await db.select().from(pallets).where(eq(pallets.kind, "lot"));
  const on = new Map<number, number>();
  for (const p of ps) on.set(p.lotId!, (on.get(p.lotId!) ?? 0) + p.qty);
  return ls.map((l) => ({ lot: l, kg: round2(l.remainingKg - (on.get(l.id) ?? 0)) })).filter((x) => x.kg > 0.5);
}

export async function recentMoves(db: Db, limit = 12) {
  return db.select().from(palletMoves).orderBy(desc(palletMoves.createdAt), desc(palletMoves.id)).limit(limit);
}

/* ---------- stock counts ---------- */

export type CountLineRow = typeof stockCountLines.$inferSelect;

/** Snapshot what the system says is at every position in scope. */
export async function startCount(db: Db, input: { warehouseId: number; rowId?: number | null; positions?: Pos[] }, by: string) {
  const rows = (await rowsOf(db, input.warehouseId)).filter((r) => !input.rowId || r.id === input.rowId);
  if (!rows.length) throw new Error("Choose a row to count.");
  const scope = input.positions?.length ? "positions" : input.rowId ? "row" : "warehouse";
  let positions: Pos[] = [];
  if (input.positions?.length) positions = input.positions;
  else for (const r of rows) for (let level = 1; level <= r.levels; level++) for (let bay = 1; bay <= r.bays; bay++) positions.push({ rowId: r.id, bay, level });
  const ids = [...new Set(positions.map((p) => p.rowId))];
  const ps = await db.select().from(pallets).where(inArray(pallets.rowId, ids));
  const at = new Map(ps.map((p) => [posKey(p), p]));
  return db.transaction(async (tx) => {
    const [count] = await tx.insert(stockCounts).values({ warehouseId: input.warehouseId, scope, rowId: input.rowId ?? null, startedBy: by }).returning();
    const lines = await tx
      .insert(stockCountLines)
      .values(
        positions.map((p) => {
          const x = at.get(posKey(p));
          return { countId: count.id, ...p, expectedPalletId: x?.id ?? null, expectedLotId: x?.lotId ?? null, expectedKg: x ? x.qty : null };
        }),
      )
      .returning();
    return { count, lines };
  });
}

/** One position on the count sheet: as the system says, empty, or something else (a lot and its kg). */
export async function recordCountLine(db: Db, lineId: number, input: { state: "as_expected" | "empty" | "other"; lotId?: number | null; kg?: number | null }, by: string) {
  const l = await db.query.stockCountLines.findFirst({ where: eq(stockCountLines.id, lineId) });
  if (!l) throw new Error("Count line not found.");
  const c = await db.query.stockCounts.findFirst({ where: eq(stockCounts.id, l.countId) });
  if (c?.status !== "open") throw new Error("This count is closed.");
  let set: Partial<CountLineRow>;
  if (input.state === "as_expected") set = { countedEmpty: !l.expectedPalletId, countedLotId: l.expectedLotId, countedKg: l.expectedKg };
  else if (input.state === "empty") set = { countedEmpty: true, countedLotId: null, countedKg: null };
  else {
    if (!input.lotId || !(await db.query.lots.findFirst({ where: eq(lots.id, input.lotId) }))) throw new Error("Choose the lot that is there.");
    if (!(input.kg != null && input.kg > 0)) throw new Error("Enter the kg on the pallet.");
    set = { countedEmpty: false, countedLotId: input.lotId, countedKg: input.kg };
  }
  await db
    .update(stockCountLines)
    .set({ ...set, counted: true, countedBy: by })
    .where(eq(stockCountLines.id, lineId));
}

/** Everything not yet counted in the count (or one row of it) as the system says. */
export async function markRestAsExpected(db: Db, countId: number, by: string, rowId?: number) {
  const ls = await db.select().from(stockCountLines).where(and(eq(stockCountLines.countId, countId), eq(stockCountLines.counted, false)));
  for (const l of ls.filter((x) => !rowId || x.rowId === rowId)) await recordCountLine(db, l.id, { state: "as_expected" }, by);
}

const toDomain = (l: CountLineRow): CountLine => ({
  id: l.id,
  rowId: l.rowId,
  bay: l.bay,
  level: l.level,
  expectedPalletId: l.expectedPalletId,
  expectedLotId: l.expectedLotId,
  expectedKg: l.expectedKg,
  countedEmpty: l.countedEmpty,
  countedLotId: l.countedLotId,
  countedKg: l.countedKg,
});

export async function submitCount(db: Db, countId: number, by: string) {
  const c = await db.query.stockCounts.findFirst({ where: eq(stockCounts.id, countId) });
  if (!c || c.status !== "open") throw new Error("This count is closed.");
  const ls = await db.select().from(stockCountLines).where(eq(stockCountLines.countId, countId));
  const left = ls.filter((l) => !l.counted).length;
  if (left) throw new Error(`Count every position first: ${left} left.`);
  const found = findDiscrepancies(ls.map(toDomain));
  const accuracyPct = countAccuracy(found);
  const [count] = await db.transaction(async (tx) => {
    for (const l of ls) await tx.update(stockCountLines).set({ discrepancy: found.get(l.id) ?? null }).where(eq(stockCountLines.id, l.id));
    return tx.update(stockCounts).set({ status: "submitted", submittedBy: by, submittedAt: new Date(), accuracyPct }).where(eq(stockCounts.id, countId)).returning();
  });
  return { count, found };
}

async function adjustLot(tx: Tx, lotId: number, delta: number, countId: number, by: string) {
  const lot = await tx.query.lots.findFirst({ where: eq(lots.id, lotId) });
  if (!lot || delta === 0) return;
  const next = Math.max(0, round2(lot.remainingKg + delta));
  const real = round2(next - lot.remainingKg);
  if (real === 0) return;
  await tx.update(lots).set({ remainingKg: next }).where(eq(lots.id, lotId));
  await tx.insert(stockMovements).values({ lotId, kind: "adjust", kg: real, by, reason: `Stock count ${countId}` });
}

/** A director approves: pallets are moved, removed, added or re-weighed, and each kg change is a stock movement on its lot. */
export async function approveCount(db: Db, countId: number, by: string) {
  const c = await db.query.stockCounts.findFirst({ where: eq(stockCounts.id, countId) });
  if (!c || c.status !== "submitted") throw new Error("Only a submitted count can be approved or rejected.");
  const ls = await db.select().from(stockCountLines).where(eq(stockCountLines.countId, countId));
  const found = new Map(ls.map((l) => [l.id, (l.discrepancy as Discrepancy | null) ?? null]));
  const adj = countAdjustments(ls.map(toDomain), found);
  return db.transaction(async (tx) => {
    const why = `Stock count ${countId}`;
    // Removals first, so their positions are free for what was found there.
    for (const a of adj.filter((x) => x.kind === "remove")) {
      if (a.kind !== "remove") continue;
      const p = await tx.query.pallets.findFirst({ where: eq(pallets.id, a.palletId) });
      if (!p) continue;
      await tx.delete(pallets).where(eq(pallets.id, p.id));
      await logMove(tx, { palletId: p.id, kind: "removed", from: p, reason: why, by });
      if (a.lotId) await adjustLot(tx, a.lotId, -a.kg, countId, by);
    }
    for (const a of adj) {
      if (a.kind === "move") {
        const p = await tx.query.pallets.findFirst({ where: eq(pallets.id, a.palletId) });
        if (!p) continue;
        await tx.update(pallets).set({ ...a.to, qty: round2(p.qty + a.kgDelta) }).where(eq(pallets.id, p.id));
        await logMove(tx, { palletId: p.id, kind: "count", from: p, to: a.to, reason: why, by });
        if (a.lotId && a.kgDelta) await adjustLot(tx, a.lotId, a.kgDelta, countId, by);
      } else if (a.kind === "add") {
        const [p] = await tx.insert(pallets).values({ ...a.at, kind: "lot", lotId: a.lotId, qty: round2(a.kg) }).returning();
        await logMove(tx, { palletId: p.id, kind: "count", to: a.at, reason: why, by });
        await adjustLot(tx, a.lotId, a.kg, countId, by);
      } else if (a.kind === "kg") {
        const p = await tx.query.pallets.findFirst({ where: eq(pallets.id, a.palletId) });
        if (!p) continue;
        await tx.update(pallets).set({ qty: round2(p.qty + a.kgDelta) }).where(eq(pallets.id, p.id));
        await adjustLot(tx, a.lotId, a.kgDelta, countId, by);
      }
    }
    const [done] = await tx.update(stockCounts).set({ status: "approved", decidedBy: by, decidedAt: new Date() }).where(eq(stockCounts.id, countId)).returning();
    return { count: done, adjustments: adj.length };
  });
}

export async function rejectCount(db: Db, countId: number, by: string, note: string) {
  const c = await db.query.stockCounts.findFirst({ where: eq(stockCounts.id, countId) });
  if (!c || c.status !== "submitted") throw new Error("Only a submitted count can be approved or rejected.");
  if (!note?.trim()) throw new Error("Say why it is rejected.");
  await db.update(stockCounts).set({ status: "rejected", decidedBy: by, decidedAt: new Date(), decisionNote: note.trim() }).where(eq(stockCounts.id, countId));
}

export async function listCounts(db: Db, warehouseId: number) {
  return db.select({ count: stockCounts, row: rackRows }).from(stockCounts).leftJoin(rackRows, eq(stockCounts.rowId, rackRows.id)).where(eq(stockCounts.warehouseId, warehouseId)).orderBy(desc(stockCounts.id));
}

export async function countSheet(db: Db, countId: number) {
  const c = await db.query.stockCounts.findFirst({ where: eq(stockCounts.id, countId) });
  if (!c) return null;
  const ls = await db.select().from(stockCountLines).where(eq(stockCountLines.countId, countId)).orderBy(asc(stockCountLines.rowId), asc(stockCountLines.bay), asc(stockCountLines.level));
  const lotIds = [...new Set(ls.flatMap((l) => [l.expectedLotId, l.countedLotId]).filter((x): x is number => !!x))];
  const ls2 = lotIds.length ? await db.select({ lot: lots, std: teaStandards }).from(lots).leftJoin(teaStandards, eq(lots.standardId, teaStandards.id)).where(inArray(lots.id, lotIds)) : [];
  const palletIds = ls.map((l) => l.expectedPalletId).filter((x): x is number => !!x);
  const ps = palletIds.length ? await db.select({ p: pallets, item: packagingItems }).from(pallets).leftJoin(packagingItems, eq(pallets.itemId, packagingItems.id)).where(inArray(pallets.id, palletIds)) : [];
  const rows = await db.select().from(rackRows).where(eq(rackRows.warehouseId, c.warehouseId));
  return { count: c, lines: ls, lots: new Map(ls2.map((x) => [x.lot.id, x])), pallets: new Map(ps.map((x) => [x.p.id, x])), rows: new Map(rows.map((r) => [r.id, r])) };
}
