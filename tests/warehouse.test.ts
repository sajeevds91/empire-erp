import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { lots, palletMoves, pallets, stockMovements, teaStandards } from "@/db/schema";
import { seedDemo } from "@/demo/seed";
import { chooseSlot, countAdjustments, findDiscrepancies, type CountLine, type RowLayout } from "@/domain/warehouse";
import {
  addRow,
  approveCount,
  createWarehouse,
  movePallet,
  putAwayLot,
  recordCountLine,
  rejectCount,
  setPositionFlag,
  startCount,
  submitCount,
  warehouseView,
} from "@/services/warehouse";
import { can } from "@/lib/session-token";
import { pathAllowed, roleHome } from "@/lib/role-paths";

const TODAY = "2026-12-05";

describe("put-away rules", () => {
  const rows: RowLayout[] = [
    { id: 1, label: "A", bays: 4, levels: 3, zoneStandardId: null, sort: 1 },
    { id: 2, label: "B", bays: 4, levels: 3, zoneStandardId: 9, sort: 2 },
  ];

  it("heavy tea goes on the floor at the aisle front of an open row", () => {
    expect(chooseSlot(rows, [], [], { group: "std:1", heavy: true, standardId: 1 })).toEqual({ rowId: 1, bay: 1, level: 1 });
  });

  it("a zoned standard goes to its own row", () => {
    expect(chooseSlot(rows, [], [], { group: "std:9", heavy: true, standardId: 9 })).toEqual({ rowId: 2, bay: 1, level: 1 });
  });

  it("keeps a standard together, next to its own pallets", () => {
    const placed = [
      { rowId: 1, bay: 1, level: 1, group: "std:2" },
      { rowId: 1, bay: 3, level: 1, group: "std:1" },
    ];
    expect(chooseSlot(rows, placed, [], { group: "std:1", heavy: true, standardId: 1 })).toEqual({ rowId: 1, bay: 2, level: 1 });
  });

  it("light packaging goes high, and blocked or reserved positions are skipped", () => {
    const flags = [{ rowId: 1, bay: 1, level: 3, state: "blocked" as const }];
    expect(chooseSlot(rows, [], flags, { group: "pack:4", heavy: false })).toEqual({ rowId: 1, bay: 2, level: 3 });
  });

  it("another standard's row is used only when nothing else is free, and a full rack gives nothing", () => {
    const full = [1, 2, 3, 4].flatMap((bay) => [1, 2, 3].map((level) => ({ rowId: 1, bay, level, group: "std:2" })));
    expect(chooseSlot(rows, full, [], { group: "std:1", heavy: true, standardId: 1 })!.rowId).toBe(2);
    const all = [...full, ...full.map((p) => ({ ...p, rowId: 2 }))];
    expect(chooseSlot(rows, all, [], { group: "std:1", heavy: true, standardId: 1 })).toBeNull();
  });
});

describe("count discrepancies", () => {
  const line = (id: number, bay: number, exp: [number | null, number | null], got: "empty" | [number, number]): CountLine => ({
    id,
    rowId: 1,
    bay,
    level: 1,
    expectedPalletId: exp[0] ? 100 + id : null,
    expectedLotId: exp[0],
    expectedKg: exp[1],
    countedEmpty: got === "empty",
    countedLotId: got === "empty" ? null : got[0],
    countedKg: got === "empty" ? null : got[1],
  });

  it("names each kind of difference", () => {
    const lines = [
      line(1, 1, [10, 1000], [10, 1000]), // right
      line(2, 2, [11, 1000], "empty"), // missing
      line(3, 3, [null, null], [12, 500]), // extra
      line(4, 4, [13, 1000], [14, 900]), // wrong lot
      line(5, 5, [15, 1000], "empty"), // moved from here...
      line(6, 6, [null, null], [15, 1000]), // ...to here
      line(7, 7, [16, 1000], [16, 960]), // kg
      line(8, 8, [17, 1000], [17, 1000.4]), // within tolerance
    ];
    const d = findDiscrepancies(lines);
    expect([...d.values()]).toEqual([null, "missing", "extra", "wrong_lot", "wrong_position", "wrong_position", "kg_diff", null]);
  });

  it("turns them into moves, removals, additions and kg changes", () => {
    const lines = [line(2, 2, [11, 1000], "empty"), line(3, 3, [null, null], [12, 500]), line(5, 5, [15, 1000], "empty"), line(6, 6, [null, null], [15, 980]), line(7, 7, [16, 1000], [16, 960])];
    const adj = countAdjustments(lines, findDiscrepancies(lines));
    expect(adj).toContainEqual({ kind: "move", palletId: 105, to: { rowId: 1, bay: 6, level: 1 }, lotId: 15, kgDelta: -20 });
    expect(adj).toContainEqual({ kind: "remove", palletId: 102, lotId: 11, kg: 1000 });
    expect(adj).toContainEqual({ kind: "add", at: { rowId: 1, bay: 3, level: 1 }, lotId: 12, kg: 500 });
    expect(adj).toContainEqual({ kind: "kg", palletId: 107, lotId: 16, kgDelta: -40 });
    expect(adj).toHaveLength(4);
  });
});

describe("warehouse with the demo stock", () => {
  let db: Db;
  let whId: number;
  let rowA: number;
  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, TODAY);
    const wh = await createWarehouse(db, { code: "T1", name: "Test store" });
    whId = wh.id;
    rowA = (await addRow(db, { warehouseId: whId, label: "A", bays: 6, levels: 4 })).id;
    await addRow(db, { warehouseId: whId, label: "B", bays: 6, levels: 4 });
  }, 180_000);

  it("rejects a row with no room or too big", async () => {
    await expect(addRow(db, { warehouseId: whId, label: "Z", bays: 0, levels: 4 })).rejects.toThrow("A row needs 1 to 60 bays.");
    await expect(addRow(db, { warehouseId: whId, label: "Z", bays: 4, levels: 30 })).rejects.toThrow("A row needs 1 to 20 levels.");
    await expect(addRow(db, { warehouseId: whId, label: "A", bays: 4, levels: 4 })).rejects.toThrow("There is already a row A here.");
  });

  it("puts a lot away in pallets of up to a tonne, floor first, logged", async () => {
    const lot = (await db.select().from(lots)).find((l) => l.remainingKg > 2000)!;
    const ps = await putAwayLot(db, lot.id, "w", whId);
    expect(ps.length).toBe(Math.ceil(lot.remainingKg / 1000));
    expect(ps.reduce((s, p) => s + p.qty, 0)).toBeCloseTo(lot.remainingKg, 3);
    expect(ps.every((p) => p.level === 1)).toBe(true);
    expect(ps[0]).toMatchObject({ rowId: rowA, bay: 1, level: 1 });
    const moves = await db.select().from(palletMoves).where(eq(palletMoves.palletId, ps[0].id));
    expect(moves).toMatchObject([{ kind: "put_away", toRowId: rowA, toBay: 1, toLevel: 1 }]);
    // Putting the same lot away again adds nothing.
    expect(await putAwayLot(db, lot.id, "w", whId)).toEqual([]);
  });

  it("moves a pallet only to a free, unblocked position in the racks, and logs it", async () => {
    const [p] = await db.select().from(pallets);
    const [other] = (await db.select().from(pallets)).filter((x) => x.id !== p.id);
    await expect(movePallet(db, p.id, { rowId: other.rowId, bay: other.bay, level: other.level }, "w")).rejects.toThrow("That position is taken.");
    await setPositionFlag(db, { rowId: rowA, bay: 6, level: 4 }, "blocked", "Bent beam");
    await expect(movePallet(db, p.id, { rowId: rowA, bay: 6, level: 4 }, "w")).rejects.toThrow("That position is blocked.");
    await expect(movePallet(db, p.id, { rowId: rowA, bay: 7, level: 1 }, "w")).rejects.toThrow("There is no such position.");
    await movePallet(db, p.id, { rowId: rowA, bay: 5, level: 3 }, "w", "Making room");
    const moved = (await db.query.pallets.findFirst({ where: eq(pallets.id, p.id) }))!;
    expect(moved).toMatchObject({ bay: 5, level: 3 });
    const log = await db.select().from(palletMoves).where(eq(palletMoves.palletId, p.id));
    expect(log.at(-1)).toMatchObject({ kind: "move", fromBay: p.bay, toBay: 5, toLevel: 3, reason: "Making room" });
  });

  it("shows usage by warehouse, row and level, and stock by standard", async () => {
    const v = await warehouseView(db, whId);
    expect(v.total).toBe(48);
    expect(v.used).toBe((await db.select().from(pallets)).length);
    expect(v.blocked).toBe(1);
    expect(v.available).toBe(48 - v.used - 1);
    expect(v.rows[0].usagePct).toBeGreaterThan(0);
    expect(v.levels).toHaveLength(4);
    expect(v.byStandard.length).toBeGreaterThan(0);
  });

  it("a count finds the differences, and approval fixes pallets and stock with movements", async () => {
    // A second lot on the racks, so there is something to miss and something to find.
    const lotsAll = await db.select().from(lots);
    const l2 = lotsAll.find((l) => l.remainingKg > 0 && l.remainingKg <= 1000)!;
    await putAwayLot(db, l2.id, "w", whId);
    const c = await startCount(db, { warehouseId: whId, rowId: rowA }, "counter");
    const lines = c.lines;
    expect(lines).toHaveLength(24);
    const withPallet = lines.filter((l) => l.expectedPalletId);
    const missing = withPallet.find((l) => l.expectedLotId === l2.id)!;
    const kgOff = withPallet.find((l) => l.expectedLotId !== l2.id)!;
    const emptyLine = lines.find((l) => !l.expectedPalletId && !(l.bay === 6 && l.level === 4))!;
    const extraLot = lotsAll.find((l) => l.id !== l2.id && l.id !== kgOff.expectedLotId)!;
    // Can't submit until every position is counted.
    await expect(submitCount(db, c.count.id, "counter")).rejects.toThrow(/Count every position first/);
    for (const l of lines) {
      if (l.id === missing.id) await recordCountLine(db, l.id, { state: "empty" }, "counter");
      else if (l.id === kgOff.id) await recordCountLine(db, l.id, { state: "other", lotId: kgOff.expectedLotId!, kg: kgOff.expectedKg! - 25 }, "counter");
      else if (l.id === emptyLine.id) await recordCountLine(db, l.id, { state: "other", lotId: extraLot.id, kg: 300 }, "counter");
      else await recordCountLine(db, l.id, { state: "as_expected" }, "counter");
    }
    const s = await submitCount(db, c.count.id, "counter");
    expect(s.found.get(missing.id)).toBe("missing");
    expect(s.found.get(kgOff.id)).toBe("kg_diff");
    expect(s.found.get(emptyLine.id)).toBe("extra");
    expect(s.count.accuracyPct).toBeCloseTo((21 / 24) * 100, 1);

    // Rejecting a count changes nothing; approving one fixes the records.
    const before2 = (await db.query.lots.findFirst({ where: eq(lots.id, l2.id) }))!.remainingKg;
    const beforeExtra = (await db.query.lots.findFirst({ where: eq(lots.id, extraLot.id) }))!.remainingKg;
    await expect(approveCount(db, c.count.id, "Director")).resolves.toBeTruthy();
    expect((await db.query.lots.findFirst({ where: eq(lots.id, l2.id) }))!.remainingKg).toBeCloseTo(Math.max(0, before2 - missing.expectedKg!), 3);
    expect((await db.query.lots.findFirst({ where: eq(lots.id, extraLot.id) }))!.remainingKg).toBeCloseTo(beforeExtra + 300, 3);
    const mv = await db.select().from(stockMovements).where(eq(stockMovements.lotId, l2.id));
    expect(mv.at(-1)).toMatchObject({ kind: "adjust", kg: -missing.expectedKg! });
    expect(await db.query.pallets.findFirst({ where: eq(pallets.id, missing.expectedPalletId!) })).toBeUndefined();
    expect((await db.query.pallets.findFirst({ where: eq(pallets.id, kgOff.expectedPalletId!) }))!.qty).toBeCloseTo(kgOff.expectedKg! - 25, 3);
    const added = (await db.select().from(pallets)).find((p) => p.rowId === rowA && p.bay === emptyLine.bay && p.level === emptyLine.level)!;
    expect(added).toMatchObject({ kind: "lot", lotId: extraLot.id, qty: 300 });
    await expect(approveCount(db, c.count.id, "Director")).rejects.toThrow("Only a submitted count can be approved or rejected.");

    const c2 = await startCount(db, { warehouseId: whId, rowId: rowA }, "counter");
    for (const l of c2.lines) await recordCountLine(db, l.id, { state: l.expectedPalletId ? "empty" : "as_expected" }, "counter");
    await submitCount(db, c2.count.id, "counter");
    const palletsBefore = (await db.select().from(pallets)).length;
    await expect(rejectCount(db, c2.count.id, "Director", "")).rejects.toThrow("Say why it is rejected.");
    await rejectCount(db, c2.count.id, "Director", "Recount: wrong row");
    expect((await db.select().from(pallets)).length).toBe(palletsBefore);
  });

  it("only directors approve counts; the warehouse team lands on the warehouse", () => {
    expect(can("warehouse", "editWarehouse")).toBe(true);
    expect(can("warehouse", "approveCount")).toBe(false);
    expect(can("director", "approveCount")).toBe(true);
    expect(can("sales", "editWarehouse")).toBe(false);
    expect(roleHome("warehouse")).toBe("/warehouse");
    for (const r of ["planner", "factory", "quality"] as const) expect(pathAllowed(r, "/warehouse/counts/3")).toBe(true);
    expect(pathAllowed("buyer", "/warehouse")).toBe(false);
  });

  it("a buy for an order goes straight onto the racks", async () => {
    const { buyableOrders, orderNeedKg, requestPurchase } = await import("@/services/buying");
    // A standard an open order still needs at least 1,500 kg of, so the buy posts without approval.
    let pick: { orderId: number; standardId: number } | null = null;
    for (const o of await buyableOrders(db)) {
      for (const std of await db.select().from(teaStandards)) {
        if ((await orderNeedKg(db, o.id, std.id)) >= 1500) pick = { orderId: o.id, standardId: std.id };
        if (pick) break;
      }
      if (pick) break;
    }
    expect(pick).not.toBeNull();
    const r = await requestPurchase(db, { purpose: "order", orderId: pick!.orderId, standardId: pick!.standardId, saleDate: TODAY, kg: 1500, pricePerKg: 3 }, "Buyer");
    expect(r.status).toBe("posted");
    const lotId = r.lotId!;
    const ps = await db.select().from(pallets).where(eq(pallets.lotId, lotId));
    expect(ps.map((p) => p.qty).sort()).toEqual([1000, 500]);
  });

  it("standards exist for the zones", async () => {
    expect((await db.select().from(teaStandards)).length).toBeGreaterThan(0);
  });
});
