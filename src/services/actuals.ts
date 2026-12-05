import { and, asc, eq, gt, gte, inArray, lte, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { blendComponents, blends, customers, downtime, lots, machines, orders, productionLogs, shopOrders, teaStandards } from "@/db/schema";
import { efficiency, knockOn, makeableKg, type Efficiency, type KnockOn } from "@/domain/actuals";
import { addDays, daysBetween } from "@/domain/dates";
import { round3 } from "@/domain/money";
import { hoursAvailableOn, kgPerHour, scheduleMachine, type MachineSpec } from "@/domain/production";

/*
 * Plan against actual for each machine, the knock-on of running slower than
 * planned, and the free hours left to sell.
 */

type Machine = typeof machines.$inferSelect;
const centreFor = (productType: string) => (productType === "teabag" ? "tea_bagging" : "bulk_blending");
const spec = (m: Machine): MachineSpec => m;

export interface MachineActuals {
  machine: Machine;
  days: { day: string; planKg: number; actualKg: number; hours: number; downtimeMinutes: number }[];
  eff: Efficiency;
}

/**
 * One row per machine. A day's plan is what the planning rate expects from
 * the hours actually logged, so a day's gap is pure speed and stoppages.
 */
export async function machineActuals(db: Db, from: string, to: string): Promise<MachineActuals[]> {
  const ms = await db.select().from(machines).where(eq(machines.active, true)).orderBy(asc(machines.workCentre), asc(machines.code));
  const logs = await db.select().from(productionLogs).where(and(gte(productionLogs.workDate, from), lte(productionLogs.workDate, to)));
  const span = daysBetween(from, to) + 1;
  return ms.map((m) => {
    const mine = logs.filter((l) => l.machineId === m.id);
    const days = Array.from({ length: span }, (_, i) => {
      const day = addDays(from, i);
      const dayLogs = mine.filter((l) => l.workDate === day);
      const e = efficiency(spec(m), dayLogs);
      return { day, planKg: e.planKg, actualKg: e.kg, hours: e.hours, downtimeMinutes: dayLogs.reduce((s, l) => s + l.downtimeMinutes, 0) };
    });
    return { machine: m, days, eff: efficiency(spec(m), mine) };
  });
}

export interface ProjectedJob extends KnockOn {
  shopOrderId: number;
  shopOrderNo: string;
  machine: Machine;
  orderId: number;
  cutoffOn: string;
}

/** Each machine's open jobs re-projected at the efficiency it ran at over the last two weeks. */
export async function projectJobs(db: Db, today: string, lookbackDays = 14): Promise<ProjectedJob[]> {
  const acts = await machineActuals(db, addDays(today, -lookbackDays), today);
  const dts = await db.select().from(downtime);
  const open = await db.select().from(shopOrders).where(ne(shopOrders.status, "done"));
  const done = open.length ? await db.select().from(productionLogs).where(inArray(productionLogs.shopOrderId, open.map((s) => s.id))) : [];
  const out: ProjectedJob[] = [];
  for (const a of acts) {
    const jobs = open.filter((s) => s.machineId === a.machine.id);
    if (!jobs.length) continue;
    const actual = a.eff.efficiencyPct === null ? a.machine.efficiencyPct : (a.eff.efficiencyPct / 100) * a.machine.efficiencyPct;
    const ko = knockOn(
      spec(a.machine),
      dts.filter((d) => d.machineId === a.machine.id),
      jobs.map((s) => ({
        id: s.id,
        kg: s.kg,
        cutoffOn: s.cargoCutoffOn,
        status: s.status,
        remainingKg: round3(s.kg - done.filter((l) => l.shopOrderId === s.id).reduce((t, l) => t + l.kgDone, 0)),
      })),
      today,
      actual,
    );
    for (const k of ko) {
      const s = jobs.find((j) => j.id === k.jobId)!;
      out.push({ ...k, shopOrderId: s.id, shopOrderNo: s.shopOrderNo, machine: a.machine, orderId: s.orderId, cutoffOn: s.cargoCutoffOn });
    }
  }
  return out;
}

export interface AtRisk {
  order: { id: number; orderNo: string; customer: string; requiredDelivery: string | null };
  job: ProjectedJob;
  /** Days past the cut-off or the delivery date, whichever is worse; null when the job can't finish at the current rate. */
  daysOver: number | null;
  reason: "cut_off" | "delivery" | "cant_finish";
}

/** Orders whose projected finish plus a day of inspection lands after the cut-off or the delivery date. */
export async function atRiskOrders(db: Db, today: string): Promise<AtRisk[]> {
  const jobs = await projectJobs(db, today);
  if (!jobs.length) return [];
  const os = await db
    .select({ o: orders, customer: customers.name })
    .from(orders)
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(inArray(orders.id, [...new Set(jobs.map((j) => j.orderId))]));
  const out: AtRisk[] = [];
  for (const j of jobs) {
    const r = os.find((x) => x.o.id === j.orderId)!;
    const order = { id: r.o.id, orderNo: r.o.orderNo, customer: r.customer, requiredDelivery: r.o.requiredDelivery };
    // At the rate the machine has run lately the job never finishes (a stopped
    // machine, or a slow-down past the planning horizon): the worst risk of all.
    if (!j.projectedFinishDay) {
      out.push({ order, job: j, daysOver: null, reason: "cant_finish" });
      continue;
    }
    const ready = addDays(j.projectedFinishDay, 1);
    const overCut = daysBetween(j.cutoffOn, ready);
    const overDel = r.o.requiredDelivery ? daysBetween(r.o.requiredDelivery, ready) : -1;
    if (overCut <= 0 && overDel <= 0) continue;
    out.push({
      order,
      job: j,
      daysOver: Math.max(overCut, overDel),
      reason: overCut >= overDel ? "cut_off" : "delivery",
    });
  }
  return out.sort((a, b) => (b.daysOver ?? Infinity) - (a.daysOver ?? Infinity));
}

export interface FreeCapacity {
  machine: Machine;
  openHours: number;
  openKg: number;
  firstFreeDay: string | null;
  makeable: { blend: { id: number; code: string; name: string }; maxKg: number; limitingStandard: string | null }[];
}

/** Hours not yet planned over the next days on each machine, and what passed stock could fill them with. */
export async function freeCapacity(db: Db, today: string, days = 14): Promise<FreeCapacity[]> {
  const ms = await db.select().from(machines).where(eq(machines.active, true)).orderBy(asc(machines.workCentre), asc(machines.code));
  const dts = await db.select().from(downtime);
  const open = await db.select().from(shopOrders).where(ne(shopOrders.status, "done"));
  const stockRows = await db
    .select({ standardId: lots.standardId, kg: lots.remainingKg })
    .from(lots)
    .where(and(eq(lots.qcStatus, "passed"), gt(lots.remainingKg, 0)));
  const stock = new Map<number, number>();
  for (const r of stockRows) if (r.standardId) stock.set(r.standardId, (stock.get(r.standardId) ?? 0) + r.kg);
  const stds = new Map((await db.select().from(teaStandards)).map((s) => [s.id, s.code]));
  const approved = await db.select().from(blends).where(eq(blends.status, "approved")).orderBy(asc(blends.code));
  const comps = approved.length ? await db.select().from(blendComponents).where(inArray(blendComponents.blendId, approved.map((b) => b.id))) : [];

  return ms.map((m) => {
    const mine = dts.filter((d) => d.machineId === m.id);
    const plan = scheduleMachine(
      spec(m),
      mine,
      open.filter((s) => s.machineId === m.id).map((s) => ({ id: s.id, kg: s.kg, cutoffOn: s.cargoCutoffOn, status: s.status })),
      today,
    );
    let openHours = 0;
    let firstFreeDay: string | null = null;
    for (let i = 0; i < days; i++) {
      const day = addDays(today, i);
      const free = Math.max(0, hoursAvailableOn(spec(m), mine, day) - (plan.loadByDay.get(day) ?? 0));
      openHours += free;
      if (!firstFreeDay && free >= 1) firstFreeDay = day;
    }
    const openKg = Math.floor(openHours * kgPerHour(spec(m)));
    const makeable = approved
      .filter((b) => centreFor(b.productType) === m.workCentre)
      .map((b) => {
        const r = makeableKg(comps.filter((c) => c.blendId === b.id), stock);
        return { blend: { id: b.id, code: b.code, name: b.name }, maxKg: Math.min(r.maxKg, openKg), limitingStandard: r.limitingStandardId ? (stds.get(r.limitingStandardId) ?? null) : null };
      })
      .filter((x) => x.maxKg > 0)
      .sort((a, b) => b.maxKg - a.maxKg);
    return { machine: m, openHours: Math.round(openHours * 10) / 10, openKg, firstFreeDay, makeable };
  });
}

