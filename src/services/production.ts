import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { blends, customers, downtime, machines, orderLines, orders, packSizes, productionLogs, shipmentOrders, shipments, shopOrders } from "@/db/schema";
import { addDays, todayIso } from "@/domain/dates";
import { round3 } from "@/domain/money";
import {
  dailyCapacityKg,
  latestFinishDay,
  lossPct,
  scheduleMachine,
  slotTime,
  utilisationPct,
  type DowntimeSpec,
  type MachineSpec,
} from "@/domain/production";
import { orderEvent } from "./orders";
import { consumeMaterials, materialsNeeded } from "./procurement";
import { nextNumber } from "./settings";

/** A job may run up to 2% over its kg (blending gain, a part bag); more is a typing error. */
const MAX_OVER_RUN = 1.02;

export type Machine = typeof machines.$inferSelect;
export type ShopOrder = typeof shopOrders.$inferSelect;

export const WORK_CENTRES = { bulk_blending: "Bulk blending", tea_bagging: "Tea bagging" } as const;
export const DOWNTIME_REASONS = ["service", "changeover", "stock_count", "cleaning", "breakdown"] as const;
export const SHOP_STATUS = { planned: "Planned", released: "Released", running: "Running", done: "Done" } as const;

export const centreFor = (productType: string) => (productType === "teabag" ? "tea_bagging" : "bulk_blending");

const spec = (m: Machine): MachineSpec => m;

/* ---------- machines and downtime ---------- */

export async function listMachines(db: Db) {
  return db.select().from(machines).orderBy(machines.workCentre, machines.code);
}

export async function saveMachine(db: Db, input: Omit<typeof machines.$inferInsert, "id"> & { id?: number }) {
  const { id, ...values } = input;
  if (!values.code || !values.name) throw new Error("Give the machine a code and a name.");
  if (!(values.ratedSpeed > 0)) throw new Error("Rated speed must be above 0.");
  if (values.rateUnit === "bags_min" && !(Number(values.bagGrams) > 0)) throw new Error("A tea bag machine needs the grams per bag.");
  if (id) await db.update(machines).set(values).where(eq(machines.id, id));
  else await db.insert(machines).values(values);
  await replan(db);
}

export async function logDowntime(
  db: Db,
  input: { machineId: number; startsOn: string; endsOn?: string; hoursPerDay?: number; reason: string; notes?: string; by: string },
  today = todayIso(),
) {
  const m = await db.query.machines.findFirst({ where: eq(machines.id, input.machineId) });
  if (!m) throw new Error("Machine not found.");
  if (!DOWNTIME_REASONS.includes(input.reason as (typeof DOWNTIME_REASONS)[number])) throw new Error("Choose a reason.");
  const endsOn = input.endsOn || input.startsOn;
  if (endsOn < input.startsOn) throw new Error("The end date is before the start date.");
  const hours = input.hoursPerDay ?? m.hoursPerDay;
  if (!(hours > 0)) throw new Error("Enter the hours lost per day.");
  await db.insert(downtime).values({
    machineId: m.id,
    startsOn: input.startsOn,
    endsOn,
    hoursPerDay: Math.min(hours, m.hoursPerDay),
    reason: input.reason,
    notes: input.notes ?? null,
    by: input.by,
  });
  // A breakdown (or any new downtime) changes what the machine can do: plan again.
  return replan(db, today);
}

export async function listDowntime(db: Db, fromDay: string) {
  return db
    .select({ d: downtime, machine: machines })
    .from(downtime)
    .innerJoin(machines, eq(downtime.machineId, machines.id))
    .orderBy(asc(downtime.startsOn))
    .then((rows) => rows.filter((r) => r.d.endsOn >= fromDay));
}

/* ---------- shop orders ---------- */

/** The cargo cut-off: the shipment's cut-off when the order is on one, else the order's ship-by date. */
async function cutoffFor(db: Db, orderId: number, fallback: string) {
  const [s] = await db
    .select({ cutoff: shipments.cutoffOn })
    .from(shipmentOrders)
    .innerJoin(shipments, eq(shipmentOrders.shipmentId, shipments.id))
    .where(eq(shipmentOrders.orderId, orderId));
  return s?.cutoff ?? fallback;
}

/** Least-loaded active machine in the right work centre. */
export async function pickMachine(db: Db, productType: string) {
  const ms = (await db.select().from(machines).where(and(eq(machines.workCentre, centreFor(productType)), eq(machines.active, true)))).filter(
    (m) => dailyCapacityKg(spec(m)) > 0,
  );
  if (!ms.length) return null;
  const open = await db.select().from(shopOrders).where(ne(shopOrders.status, "done"));
  const load = (m: Machine) => open.filter((s) => s.machineId === m.id).reduce((t, s) => t + s.kg, 0) / dailyCapacityKg(spec(m));
  return ms.sort((a, b) => load(a) - load(b))[0];
}

/** One shop order per order line, for an order whose stock is allocated. */
export async function createShopOrders(db: Db, orderId: number, by: string, today = todayIso()) {
  const o = await db.query.orders.findFirst({ where: eq(orders.id, orderId) });
  if (!o) throw new Error("Order not found.");
  if (!["allocated", "in_production"].includes(o.status)) throw new Error("Allocate the order's stock before planning production.");
  const lines = await db
    .select({ line: orderLines, blend: blends, pack: packSizes })
    .from(orderLines)
    .innerJoin(blends, eq(orderLines.blendId, blends.id))
    .innerJoin(packSizes, eq(orderLines.packSizeId, packSizes.id))
    .where(eq(orderLines.orderId, orderId));
  const existing = await db.select().from(shopOrders).where(eq(shopOrders.orderId, orderId));
  const cutoff = await cutoffFor(db, orderId, o.shipBy ?? addDays(today, 14));
  const made: ShopOrder[] = [];
  for (const { line, blend, pack } of lines) {
    if (existing.some((s) => s.orderLineId === line.id)) continue;
    // The line's own machine wins; otherwise the least-loaded machine in the right work centre.
    const m = line.machineId ? ((await db.query.machines.findFirst({ where: eq(machines.id, line.machineId) })) ?? null) : await pickMachine(db, blend.productType);
    const shopOrderNo = await nextNumber(db, "shop");
    const [s] = await db
      .insert(shopOrders)
      .values({
        shopOrderNo,
        orderId,
        orderLineId: line.id,
        blendId: blend.id,
        packSizeId: pack.id,
        kg: line.kg,
        units: line.units,
        machineId: m?.id ?? null,
        crewNeeded: m?.crewSize ?? 0,
        cargoCutoffOn: cutoff,
        inspectionOn: latestFinishDay(cutoff),
      })
      .returning();
    made.push(s);
  }
  if (made.length) await orderEvent(db, orderId, "note", `Production planned: ${made.map((s) => s.shopOrderNo).join(", ")}`, by);
  await refreshMaterials(db, today);
  await replan(db, today);
  return made;
}

/**
 * Marks which planned shop orders have their packaging covered by stock,
 * most urgent first, so two orders can't both count the same cartons.
 */
export async function refreshMaterials(db: Db, today = todayIso()) {
  const planned = await db.select().from(shopOrders).where(eq(shopOrders.status, "planned")).orderBy(asc(shopOrders.cargoCutoffOn), asc(shopOrders.id));
  const pool = new Map<number, number>();
  for (const s of planned) {
    const needs = await materialsNeeded(db, s.packSizeId, s.units);
    for (const n of needs) if (!pool.has(n.itemId)) pool.set(n.itemId, n.onHand);
    const ok = needs.every((n) => (pool.get(n.itemId) ?? 0) + 1e-9 >= n.need);
    if (ok) for (const n of needs) pool.set(n.itemId, round3((pool.get(n.itemId) ?? 0) - n.need));
    const want = ok ? (s.materialsCompleteOn && s.materialsCompleteOn <= today ? s.materialsCompleteOn : today) : null;
    if (want !== s.materialsCompleteOn) await db.update(shopOrders).set({ materialsCompleteOn: want }).where(eq(shopOrders.id, s.id));
  }
}

/** A job the planner held on the board can't be released, started or logged until the hold is cleared. */
function refuseIfHeld(s: ShopOrder) {
  if (s.holdReason) throw new Error(`${s.shopOrderNo} is on hold: ${s.holdReason}. Clear the hold on the job board first.`);
}

/** Why a shop order can't be released yet (empty when it can). */
export async function shopOrderBlockers(db: Db, s: ShopOrder, today = todayIso()) {
  const out: string[] = [];
  const blend = await db.query.blends.findFirst({ where: eq(blends.id, s.blendId) });
  if (blend?.status !== "approved") out.push(`Blend ${blend?.code ?? ""} is not approved by the taster.`);
  if (!s.materialsCompleteOn || s.materialsCompleteOn > today) out.push("Packaging materials are not complete.");
  if (!s.machineId) out.push("No machine assigned.");
  return out;
}

export async function releaseShopOrder(db: Db, id: number, by: string, today = todayIso()) {
  const s = await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, id) });
  if (!s) throw new Error("Shop order not found.");
  if (s.status !== "planned") throw new Error("Only a planned shop order can be released.");
  refuseIfHeld(s);
  const blockers = await shopOrderBlockers(db, s, today);
  if (blockers.length) throw new Error(`Can't release ${s.shopOrderNo}: ${blockers.join(" ")}`);
  await consumeMaterials(db, s.packSizeId, s.units);
  await db.update(shopOrders).set({ status: "released" }).where(eq(shopOrders.id, id));
  await orderEvent(db, s.orderId, "note", `${s.shopOrderNo} released to the floor; packaging issued`, by);
  await refreshMaterials(db, today);
}

export async function startShopOrder(db: Db, id: number, by: string, today = todayIso()) {
  const s = await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, id) });
  if (!s) throw new Error("Shop order not found.");
  if (s.status !== "released") throw new Error("Release the shop order before starting it.");
  refuseIfHeld(s);
  await db.update(shopOrders).set({ status: "running", startedAt: new Date() }).where(eq(shopOrders.id, id));
  const o = await db.query.orders.findFirst({ where: eq(orders.id, s.orderId) });
  if (o?.status === "allocated") {
    await db.update(orders).set({ status: "in_production" }).where(eq(orders.id, o.id));
    await orderEvent(db, o.id, "status", "Status: In production", by);
  }
  await replan(db, today);
}

export async function finishShopOrder(db: Db, id: number, kgOut: number, by: string, today = todayIso()) {
  const s = await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, id) });
  if (!s) throw new Error("Shop order not found.");
  if (s.status !== "running") throw new Error("Only a running shop order can be finished.");
  if (!(kgOut > 0) || kgOut > s.kg * MAX_OVER_RUN) throw new Error(`Enter the kg packed out (up to ${s.kg} kg).`);
  await completeShopOrder(db, s, kgOut, by, today);
}

async function completeShopOrder(db: Db, s: ShopOrder, kgOut: number, by: string, today: string, finishedAt = new Date()) {
  const loss = lossPct(s.kg, kgOut);
  await db.update(shopOrders).set({ status: "done", kgOut, lossPct: loss, finishedAt }).where(eq(shopOrders.id, s.id));
  await orderEvent(db, s.orderId, "note", `${s.shopOrderNo} done: ${kgOut} kg packed, loss ${loss}%`, by);
  const left = await db.select().from(shopOrders).where(and(eq(shopOrders.orderId, s.orderId), ne(shopOrders.status, "done")));
  if (!left.length) {
    await db.update(orders).set({ status: "packed" }).where(eq(orders.id, s.orderId));
    await orderEvent(db, s.orderId, "status", "Status: Packed (all shop orders done)", by);
  }
  await replan(db, today);
}

/** Local Nairobi time "YYYY-MM-DDTHH:mm" (or a full ISO string) to a Date. */
function nairobi(t: string) {
  return new Date(/[zZ]|[+-]\d\d:\d\d$/.test(t) ? t : `${t.length === 16 ? `${t}:00` : t}+03:00`);
}

export const SHIFTS = { day: "Day", night: "Night" } as const;

/**
 * Logs a shift's work on a shop order. The first log starts a released job.
 * Once the logs add up to the job's kg it is finished with that kg out, but
 * only if this log carries a photo of the packed job; without one the job
 * stays running until someone finishes it with a photo.
 */
export async function logProduction(
  db: Db,
  input: {
    shopOrderId: number;
    workDate: string;
    shift: keyof typeof SHIFTS;
    startedAt: string;
    endedAt: string;
    kgDone: number;
    downtimeMinutes?: number;
    downtimeReason?: string;
    notes?: string;
    by: string;
    /** Stored photo of the packed job, for the log that finishes it. */
    photoKey?: string | null;
  },
  today = todayIso(),
) {
  const s = await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, input.shopOrderId) });
  if (!s) throw new Error("Shop order not found.");
  const start = nairobi(input.startedAt);
  const end = nairobi(input.endedAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || !(end > start)) throw new Error("The end time must be after the start.");
  const runMinutes = (end.getTime() - start.getTime()) / 60_000;
  const down = Math.max(0, Math.round(input.downtimeMinutes ?? 0));
  if (down >= runMinutes) throw new Error("Downtime can't be longer than the run.");
  if (!(input.kgDone >= 0)) throw new Error("Enter the kg done, 0 or more.");
  if (!["released", "running"].includes(s.status)) throw new Error("Only a released or running shop order can be logged.");
  refuseIfHeld(s);
  const before = (await db.select({ kg: productionLogs.kgDone }).from(productionLogs).where(eq(productionLogs.shopOrderId, s.id))).reduce((t, l) => t + l.kg, 0);
  const left = round3(s.kg - before);
  if (before + input.kgDone > s.kg * MAX_OVER_RUN) throw new Error(`That is more than this shop order has left: ${Math.max(0, left)} of ${s.kg} kg. Check the kg done.`);
  await db.insert(productionLogs).values({
    shopOrderId: s.id,
    machineId: s.machineId,
    workDate: input.workDate,
    shift: input.shift,
    startedAt: start,
    endedAt: end,
    kgDone: input.kgDone,
    downtimeMinutes: down,
    downtimeReason: down ? input.downtimeReason || "other" : null,
    notes: input.notes || null,
    by: input.by,
  });
  if (s.status === "released") {
    await db.update(shopOrders).set({ status: "running", startedAt: start }).where(eq(shopOrders.id, s.id));
    const o = await db.query.orders.findFirst({ where: eq(orders.id, s.orderId) });
    if (o?.status === "allocated") {
      await db.update(orders).set({ status: "in_production" }).where(eq(orders.id, o.id));
      await orderEvent(db, o.id, "status", "Status: In production", input.by);
    }
  }
  const logs = await db.select().from(productionLogs).where(eq(productionLogs.shopOrderId, s.id));
  const total = round3(logs.reduce((t, l) => t + l.kgDone, 0));
  await orderEvent(db, s.orderId, "note", `${s.shopOrderNo}: ${input.kgDone} kg logged (${SHIFTS[input.shift]} shift ${input.workDate}), ${total} of ${s.kg} kg done`, input.by);
  if (total >= s.kg && input.photoKey) {
    await completeShopOrder(db, { ...s, status: "running" }, total, input.by, today, end);
    await db.update(shopOrders).set({ completionPhoto: input.photoKey }).where(eq(shopOrders.id, s.id));
  } else {
    if (total >= s.kg) await orderEvent(db, s.orderId, "note", `${s.shopOrderNo}: all ${s.kg} kg logged; finish it with a photo of the packed job`, input.by);
    await replan(db, today);
  }
  return { total, readyToFinish: total >= s.kg && !input.photoKey };
}

export async function moveShopOrder(db: Db, id: number, machineId: number, today = todayIso()) {
  const s = await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, id) });
  const m = await db.query.machines.findFirst({ where: eq(machines.id, machineId) });
  if (!s || !m) throw new Error("Shop order or machine not found.");
  if (s.status === "done") throw new Error("That shop order is done.");
  const blend = await db.query.blends.findFirst({ where: eq(blends.id, s.blendId) });
  if (m.workCentre !== centreFor(blend?.productType ?? "bulk")) throw new Error(`${m.name} is in the wrong work centre for this blend.`);
  await db.update(shopOrders).set({ machineId, crewNeeded: m.crewSize }).where(eq(shopOrders.id, id));
  await replan(db, today);
}

/** Plans every machine again and saves planned start, finish and the late flag. */
export async function replan(db: Db, today = todayIso()) {
  const ms = await db.select().from(machines);
  const dts = await db.select().from(downtime);
  const open = await db.select().from(shopOrders).where(ne(shopOrders.status, "done"));
  const result = new Map<number, ReturnType<typeof scheduleMachine>>();
  for (const m of ms) {
    const jobs = open.filter((s) => s.machineId === m.id).map((s) => ({ id: s.id, kg: s.kg, cutoffOn: s.cargoCutoffOn, status: s.status }));
    const plan = scheduleMachine(spec(m), dts.filter((d) => d.machineId === m.id), jobs, today);
    result.set(m.id, plan);
    for (const slot of plan.slots) {
      await db
        .update(shopOrders)
        .set({
          plannedStart: slot.startDay ? slotTime(slot.startDay, slot.startHour) : null,
          plannedFinish: slot.finishDay ? slotTime(slot.finishDay, slot.finishHour) : null,
          late: slot.late,
        })
        .where(eq(shopOrders.id, slot.id));
    }
  }
  return result;
}

/* ---------- planning board ---------- */

export async function planningBoard(db: Db, today = todayIso(), days = 21) {
  const ms = await listMachines(db);
  const dts = await db.select().from(downtime);
  const rows = await db
    .select({ s: shopOrders, order: orders, customer: customers, blend: blends, pack: packSizes })
    .from(shopOrders)
    .innerJoin(orders, eq(shopOrders.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .innerJoin(blends, eq(shopOrders.blendId, blends.id))
    .innerJoin(packSizes, eq(shopOrders.packSizeId, packSizes.id))
    .orderBy(asc(shopOrders.plannedStart), asc(shopOrders.id));
  const open = rows.filter((r) => r.s.status !== "done");
  const board = [];
  for (const m of ms) {
    const mine = dts.filter((d) => d.machineId === m.id);
    const plan = scheduleMachine(
      spec(m),
      mine,
      open.filter((r) => r.s.machineId === m.id).map((r) => ({ id: r.s.id, kg: r.s.kg, cutoffOn: r.s.cargoCutoffOn, status: r.s.status })),
      today,
    );
    const slots = new Map(plan.slots.map((s) => [s.id, s]));
    const jobs = [];
    for (const r of rows.filter((x) => x.s.machineId === m.id)) {
      const blockers = r.s.status === "planned" ? await shopOrderBlockers(db, r.s, today) : [];
      jobs.push({ ...r, slot: slots.get(r.s.id) ?? null, blockers });
    }
    board.push({
      machine: m,
      capacityKg: dailyCapacityKg(spec(m)),
      downtime: mine.filter((d) => d.endsOn >= today) as (DowntimeSpec & typeof downtime.$inferSelect)[],
      jobs,
      utilisationWeek: utilisationPct(spec(m), mine, plan.loadByDay, today, 7),
      utilisationWindow: utilisationPct(spec(m), mine, plan.loadByDay, today, 14),
      loadByDay: plan.loadByDay,
    });
  }
  const unassigned = rows.filter((r) => !r.s.machineId && r.s.status !== "done");
  return { today, days, board, unassigned };
}

export async function getShopOrder(db: Db, id: number) {
  const [r] = await db
    .select({ s: shopOrders, order: orders, customer: customers, blend: blends, pack: packSizes, machine: machines })
    .from(shopOrders)
    .innerJoin(orders, eq(shopOrders.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .innerJoin(blends, eq(shopOrders.blendId, blends.id))
    .innerJoin(packSizes, eq(shopOrders.packSizeId, packSizes.id))
    .leftJoin(machines, eq(shopOrders.machineId, machines.id))
    .where(eq(shopOrders.id, id));
  if (!r) return null;
  return { ...r, materials: await materialsNeeded(db, r.s.packSizeId, r.s.units), blockers: r.s.status === "planned" ? await shopOrderBlockers(db, r.s) : [] };
}

export async function shopOrdersForOrders(db: Db, orderIds: number[]) {
  if (!orderIds.length) return [];
  return db.select().from(shopOrders).where(inArray(shopOrders.orderId, orderIds)).orderBy(asc(shopOrders.id));
}
