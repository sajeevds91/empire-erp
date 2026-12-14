"use server";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import {
  addRow,
  approveCount,
  awaitingPutAway,
  createWarehouse,
  markRestAsExpected,
  movePallet,
  putAwayLot,
  recordCountLine,
  rejectCount,
  setPositionFlag,
  startCount,
  submitCount,
  updateRow,
} from "@/services/warehouse";
import { attempt, num, optStr, str } from "./util";

const who = (u: { name?: string | null; email: string }) => u.name || u.email;
const whBack = (fd: FormData, extra = "") => `/warehouse?wh=${num(fd, "warehouseId") ?? ""}${extra}`;

export async function putAwayAction(fd: FormData) {
  const u = await requireUser("editWarehouse");
  const lotId = num(fd, "lotId");
  let n = 0;
  await attempt(whBack(fd), async () => {
    const db = await getDb();
    const ids = lotId ? [lotId] : (await awaitingPutAway(db)).map((x) => x.lot.id);
    for (const id of ids) n += (await putAwayLot(db, id, who(u), num(fd, "warehouseId"))).length;
    return `${whBack(fd)}&ok=${encodeURIComponent(n ? `Put away on ${n} pallet${n === 1 ? "" : "s"}.` : "Nothing left to put away.")}`;
  });
}

export async function movePalletAction(fd: FormData) {
  const u = await requireUser("editWarehouse");
  const [rowId, bay, level] = str(fd, "to").split(".").map(Number);
  const to = { rowId: rowId || 0, bay: bay || 0, level: level || 0 };
  await attempt(
    whBack(fd, `&cell=${str(fd, "cell")}`),
    async () => {
      await movePallet(await getDb(), num(fd, "palletId") ?? 0, to, who(u), optStr(fd, "reason"));
      return whBack(fd, `&cell=${to.rowId}.${to.bay}.${to.level}`);
    },
    "Pallet moved and logged.",
  );
}

export async function flagPositionAction(fd: FormData) {
  await requireUser("editWarehouse");
  const pos = { rowId: num(fd, "rowId") ?? 0, bay: num(fd, "bay") ?? 0, level: num(fd, "level") ?? 0 };
  const state = str(fd, "state");
  await attempt(
    whBack(fd, `&cell=${pos.rowId}.${pos.bay}.${pos.level}`),
    async () => {
      await setPositionFlag(await getDb(), pos, state === "blocked" || state === "reserved" ? state : null, optStr(fd, "note"));
    },
    state === "blocked" ? "Position blocked." : state === "reserved" ? "Position reserved." : "Position open again.",
  );
}

/* ---------- layout, directors only ---------- */

export async function addWarehouseAction(fd: FormData) {
  await requireUser("editSettings");
  await attempt(
    "/warehouse/layout",
    async () => {
      const w = await createWarehouse(await getDb(), { code: str(fd, "code"), name: str(fd, "name") });
      return `/warehouse/layout?wh=${w.id}`;
    },
    "Warehouse added. Add its rows next.",
  );
}

export async function addRowAction(fd: FormData) {
  await requireUser("editSettings");
  const back = `/warehouse/layout?wh=${num(fd, "warehouseId") ?? ""}`;
  await attempt(
    back,
    async () => {
      await addRow(await getDb(), { warehouseId: num(fd, "warehouseId") ?? 0, label: str(fd, "label"), bays: num(fd, "bays") ?? 0, levels: num(fd, "levels") ?? 0, zoneStandardId: num(fd, "zoneStandardId") ?? null });
    },
    "Row added.",
  );
}

export async function updateRowAction(fd: FormData) {
  await requireUser("editSettings");
  const back = `/warehouse/layout?wh=${num(fd, "warehouseId") ?? ""}`;
  await attempt(
    back,
    async () => {
      await updateRow(await getDb(), num(fd, "rowId") ?? 0, { bays: num(fd, "bays") ?? 0, levels: num(fd, "levels") ?? 0, zoneStandardId: num(fd, "zoneStandardId") ?? null });
    },
    "Row saved.",
  );
}

/* ---------- stock counts ---------- */

export async function startCountAction(fd: FormData) {
  const u = await requireUser("editWarehouse");
  const warehouseId = num(fd, "warehouseId") ?? 0;
  await attempt(`/warehouse/counts?wh=${warehouseId}`, async () => {
    const positions = str(fd, "positions")
      .split(/[\s,;]+/)
      .filter(Boolean);
    let list: { rowId: number; bay: number; level: number }[] | undefined;
    if (positions.length) {
      const db = await getDb();
      const rows = await db.query.rackRows.findMany({ where: (r, { eq }) => eq(r.warehouseId, warehouseId) });
      list = positions.map((p) => {
        const m = /^([A-Za-z0-9]+)-(\d+)-(\d+)$/.exec(p);
        const row = m && rows.find((r) => r.label.toLowerCase() === m[1].toLowerCase());
        if (!m || !row) throw new Error(`"${p}" isn't a position here. Write them like A-03-2.`);
        return { rowId: row.id, bay: Number(m[2]), level: Number(m[3]) };
      });
    }
    const { count } = await startCount(await getDb(), { warehouseId, rowId: num(fd, "rowId") ?? null, positions: list }, who(u));
    return `/warehouse/counts/${count.id}?ok=${encodeURIComponent("Count started. Work through the sheet row by row.")}`;
  });
}

const sheetBack = (fd: FormData) => `/warehouse/counts/${num(fd, "countId") ?? ""}?row=${encodeURIComponent(str(fd, "row"))}&show=${encodeURIComponent(str(fd, "show"))}`;

export async function countLineAction(fd: FormData) {
  const u = await requireUser("editWarehouse");
  const state = str(fd, "state") as "as_expected" | "empty" | "other";
  await attempt(sheetBack(fd), async () => {
    await recordCountLine(await getDb(), num(fd, "lineId") ?? 0, { state, lotId: num(fd, "lotId") ?? null, kg: num(fd, "kg") ?? null }, who(u));
  });
}

export async function restAsExpectedAction(fd: FormData) {
  const u = await requireUser("editWarehouse");
  await attempt(
    sheetBack(fd),
    async () => {
      await markRestAsExpected(await getDb(), num(fd, "countId") ?? 0, who(u), num(fd, "rowId"));
    },
    "The rest of the row is marked as expected.",
  );
}

export async function submitCountAction(fd: FormData) {
  const u = await requireUser("editWarehouse");
  await attempt(
    sheetBack(fd),
    async () => {
      await submitCount(await getDb(), num(fd, "countId") ?? 0, who(u));
      return `/warehouse/counts/${num(fd, "countId")}`;
    },
    "Count submitted. A director reviews the differences next.",
  );
}

export async function decideCountAction(fd: FormData) {
  const u = await requireUser("approveCount");
  const approve = str(fd, "decision") === "approve";
  const id = num(fd, "countId") ?? 0;
  await attempt(
    `/warehouse/counts/${id}`,
    async () => {
      const db = await getDb();
      if (approve) await approveCount(db, id, who(u));
      else await rejectCount(db, id, who(u), str(fd, "note"));
    },
    approve ? "Approved. Pallets and stock now match the count." : "Rejected. Nothing was changed.",
  );
}
