import { addDays, daysBetween } from "./dates";
import { round2, round3 } from "./money";

/**
 * Production planning rules: machine capacity, downtime, and backward
 * scheduling from the cargo cut-off.
 *
 * Time is planned in machine hours per calendar day. A machine runs
 * `hoursPerDay` (20.5 by default) at `efficiencyPct` (80% by default) of its
 * rated speed; downtime takes hours off a day.
 */

export type RateUnit = "kg_h" | "bags_min";

export interface MachineSpec {
  id: number;
  rateUnit: RateUnit | string;
  ratedSpeed: number;
  /** Grams of tea per bag, needed for machines rated in bags per minute. */
  bagGrams?: number | null;
  hoursPerDay: number;
  efficiencyPct: number;
}

export interface DowntimeSpec {
  startsOn: string;
  endsOn: string;
  hoursPerDay: number;
  reason?: string;
}

export const INSPECTION_BUFFER_DAYS = 1;
/** Production days start at 06:00 Nairobi time. */
export const SHIFT_START_HOUR = 6;
const HORIZON_DAYS = 180;

/** Effective kg per running hour, after efficiency. */
export function kgPerHour(m: MachineSpec): number {
  const speed = Math.max(0, m.ratedSpeed);
  const raw = m.rateUnit === "bags_min" ? (speed * 60 * Math.max(0, m.bagGrams ?? 0)) / 1000 : speed;
  return raw * (Math.max(0, m.efficiencyPct) / 100);
}

/** Machine hours lost to downtime on one day (never more than the day has). */
export function downtimeHoursOn(m: MachineSpec, list: DowntimeSpec[], day: string): number {
  const lost = list.filter((d) => d.startsOn <= day && day <= d.endsOn).reduce((s, d) => s + Math.max(0, d.hoursPerDay), 0);
  return Math.min(m.hoursPerDay, lost);
}

export function hoursAvailableOn(m: MachineSpec, list: DowntimeSpec[], day: string): number {
  return Math.max(0, m.hoursPerDay - downtimeHoursOn(m, list, day));
}

/** Kg the machine can make in one day, after downtime. */
export function dailyCapacityKg(m: MachineSpec, list: DowntimeSpec[] = [], day?: string): number {
  const hours = day ? hoursAvailableOn(m, list, day) : m.hoursPerDay;
  return round3(kgPerHour(m) * hours);
}

export function hoursForKg(m: MachineSpec, kg: number): number {
  const rate = kgPerHour(m);
  return rate > 0 ? kg / rate : Number.POSITIVE_INFINITY;
}

/** The latest a job may finish: the cargo cut-off less the Tea Board inspection buffer. */
export const latestFinishDay = (cutoffOn: string) => addDays(cutoffOn, -INSPECTION_BUFFER_DAYS);

export interface PlanJob {
  id: number;
  kg: number;
  cutoffOn: string;
  /** Running jobs are placed first, from today forwards. Done jobs are not planned. */
  status: "planned" | "released" | "running" | "done" | string;
}

export interface PlannedSlot {
  id: number;
  /** Day and hour offset (from the start of the shift) where the job starts and ends. */
  startDay: string | null;
  startHour: number;
  finishDay: string | null;
  finishHour: number;
  hours: number;
  /** Finishes after cut-off minus the inspection buffer. */
  late: boolean;
  /** The machine has no capacity for it within the planning horizon. */
  unschedulable: boolean;
}

export interface MachinePlan {
  slots: PlannedSlot[];
  /** Hours planned per day. */
  loadByDay: Map<string, number>;
}

/**
 * Plans one machine. Jobs are placed backwards from their latest finish day,
 * latest deadline first, so each finishes as close to its cut-off as
 * capacity allows. A job that would have to start before today is planned
 * from today forwards instead, and flagged late if it then misses its
 * deadline.
 */
export function scheduleMachine(m: MachineSpec, list: DowntimeSpec[], jobs: PlanJob[], today: string): MachinePlan {
  const front = new Map<string, number>(); // hours used from the start of a day
  const back = new Map<string, number>(); // hours used from the end of a day
  const cap = (day: string) => hoursAvailableOn(m, list, day);
  const free = (day: string) => Math.max(0, cap(day) - (front.get(day) ?? 0) - (back.get(day) ?? 0));
  const slots = new Map<number, PlannedSlot>();

  const forward = (job: PlanJob, hours: number): PlannedSlot => {
    let left = hours;
    let startDay: string | null = null;
    let startHour = 0;
    let day = today;
    let finishDay: string | null = null;
    let finishHour = 0;
    for (let i = 0; i < HORIZON_DAYS && left > 1e-9; i++, day = addDays(day, 1)) {
      const f = free(day);
      if (f <= 1e-9) continue;
      const used = front.get(day) ?? 0;
      const take = Math.min(f, left);
      if (startDay === null) {
        startDay = day;
        startHour = used;
      }
      front.set(day, used + take);
      left -= take;
      finishDay = day;
      finishHour = used + take;
    }
    const unschedulable = left > 1e-9;
    return {
      id: job.id,
      startDay: unschedulable ? null : startDay,
      startHour: round2(startHour),
      finishDay: unschedulable ? null : finishDay,
      finishHour: round2(finishHour),
      hours: round2(hours),
      late: unschedulable || (finishDay !== null && finishDay > latestFinishDay(job.cutoffOn)),
      unschedulable,
    };
  };

  /** Tries to place backwards; returns null (and changes nothing) if it would start before today. */
  const backward = (job: PlanJob, hours: number): PlannedSlot | null => {
    const end = latestFinishDay(job.cutoffOn);
    if (end < today) return null;
    const taken: { day: string; hours: number; before: number }[] = [];
    let left = hours;
    for (let day = end; day >= today && left > 1e-9; day = addDays(day, -1)) {
      const f = free(day);
      if (f <= 1e-9) continue;
      const take = Math.min(f, left);
      taken.push({ day, hours: take, before: back.get(day) ?? 0 });
      left -= take;
    }
    if (left > 1e-9) return null;
    for (const t of taken) back.set(t.day, t.before + t.hours);
    const first = taken[taken.length - 1];
    const last = taken[0];
    return {
      id: job.id,
      startDay: first.day,
      startHour: round2(cap(first.day) - first.before - first.hours),
      finishDay: last.day,
      finishHour: round2(cap(last.day) - last.before),
      hours: round2(hours),
      late: false,
      unschedulable: false,
    };
  };

  const active = jobs.filter((j) => j.status !== "done");
  const running = active.filter((j) => j.status === "running");
  const rest = active.filter((j) => j.status !== "running");

  for (const j of running) slots.set(j.id, forward(j, hoursForKg(m, j.kg)));

  const late: PlanJob[] = [];
  const byDeadlineDesc = [...rest].sort((a, b) => (a.cutoffOn === b.cutoffOn ? b.id - a.id : a.cutoffOn < b.cutoffOn ? 1 : -1));
  for (const j of byDeadlineDesc) {
    const hours = hoursForKg(m, j.kg);
    if (!Number.isFinite(hours)) {
      slots.set(j.id, { id: j.id, startDay: null, startHour: 0, finishDay: null, finishHour: 0, hours: 0, late: true, unschedulable: true });
      continue;
    }
    const s = backward(j, hours);
    if (s) slots.set(j.id, s);
    else late.push(j);
  }
  // Jobs that can't be made in time go as early as possible, most urgent first.
  late.sort((a, b) => (a.cutoffOn === b.cutoffOn ? a.id - b.id : a.cutoffOn < b.cutoffOn ? -1 : 1));
  for (const j of late) slots.set(j.id, forward(j, hoursForKg(m, j.kg)));

  const loadByDay = new Map<string, number>();
  for (const [d, h] of front) loadByDay.set(d, (loadByDay.get(d) ?? 0) + h);
  for (const [d, h] of back) loadByDay.set(d, (loadByDay.get(d) ?? 0) + h);
  return { slots: jobs.filter((j) => slots.has(j.id)).map((j) => slots.get(j.id)!), loadByDay };
}

/** Planned hours as a share of available hours over `days` days from `from`. */
export function utilisationPct(m: MachineSpec, list: DowntimeSpec[], loadByDay: Map<string, number>, from: string, days: number): number {
  let available = 0;
  let load = 0;
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i);
    available += hoursAvailableOn(m, list, d);
    load += loadByDay.get(d) ?? 0;
  }
  return available > 0 ? round2((load / available) * 100) : load > 0 ? 100 : 0;
}

/** Converts a planned day and hour offset into a timestamp (Nairobi, UTC+3). */
export function slotTime(day: string, hourOffset: number): Date {
  const base = Date.parse(`${day}T00:00:00Z`) + (SHIFT_START_HOUR - 3) * 3_600_000;
  return new Date(base + Math.round(hourOffset * 60) * 60_000);
}

/** Loss % between kg into production and kg packed out. */
export function lossPct(kgIn: number, kgOut: number): number {
  return kgIn > 0 ? round2(((kgIn - kgOut) / kgIn) * 100) : 0;
}

/** Routing steps per product type, in order. */
export const ROUTINGS = {
  bulk: ["Blend approved", "Materials complete", "Blend", "Sack", "Tea Board inspection", "Cargo cut-off"],
  teabag: [
    "Blend approved",
    "Materials complete (filter paper, string, tags, envelopes, cartons)",
    "Blend",
    "Tea bag machine",
    "Inner and master cartons",
    "Tea Board inspection",
    "Cargo cut-off",
  ],
} as const;

export function daysLate(finishDay: string | null, cutoffOn: string) {
  return finishDay ? Math.max(0, daysBetween(latestFinishDay(cutoffOn), finishDay)) : 0;
}
