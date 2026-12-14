import { daysBetween } from "./dates";
import { kgPerHour, scheduleMachine, type DowntimeSpec, type MachineSpec, type PlanJob } from "./production";

/*
 * Production actuals: how a machine really ran against its plan, what that
 * does to the jobs behind it, and what the free hours could make from stock.
 */

export interface RunLog {
  startedAt: Date;
  endedAt: Date;
  downtimeMinutes: number;
  kgDone: number;
}

export interface Efficiency {
  /** Hours between start and end, summed. */
  hours: number;
  /** Hours less downtime. */
  runHours: number;
  kg: number;
  /** What the plan expects in those hours, at the machine's planning efficiency. */
  planKg: number;
  /** kg / planKg: 100% means the machine did what the plan assumed. */
  efficiencyPct: number | null;
  /** Share of the hours the machine was actually running. */
  availabilityPct: number | null;
  /** kg against rated speed over the running hours. */
  performancePct: number | null;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function efficiency(m: MachineSpec, logs: RunLog[]): Efficiency {
  const hours = logs.reduce((s, l) => s + Math.max(0, l.endedAt.getTime() - l.startedAt.getTime()) / 3_600_000, 0);
  const runHours = Math.max(0, hours - logs.reduce((s, l) => s + Math.max(0, l.downtimeMinutes), 0) / 60);
  const kg = logs.reduce((s, l) => s + Math.max(0, l.kgDone), 0);
  const rated = kgPerHour({ ...m, efficiencyPct: 100 });
  const planKg = rated * hours * (m.efficiencyPct / 100);
  return {
    hours: r1(hours),
    runHours: r1(runHours),
    kg: r1(kg),
    planKg: r1(planKg),
    efficiencyPct: planKg > 0 ? r1((kg / planKg) * 100) : null,
    availabilityPct: hours > 0 ? r1((runHours / hours) * 100) : null,
    performancePct: rated > 0 && runHours > 0 ? r1((kg / (rated * runHours)) * 100) : null,
  };
}

export interface KnockOnJob extends PlanJob {
  /** For a running job, the kg still to make. */
  remainingKg?: number;
}

export interface KnockOn {
  jobId: number;
  plannedFinishDay: string | null;
  projectedFinishDay: string | null;
  slipDays: number;
  late: boolean;
}

/**
 * Plans the machine twice: as planned, and at the efficiency it is really
 * running at with only the running jobs' remaining kg. The difference is the
 * knock-on each later job feels.
 */
export function knockOn(m: MachineSpec, downtime: DowntimeSpec[], jobs: KnockOnJob[], today: string, actualEffPct: number): KnockOn[] {
  const open = jobs.filter((j) => j.status !== "done");
  const planned = scheduleMachine(m, downtime, open, today);
  const projected = scheduleMachine(
    { ...m, efficiencyPct: actualEffPct },
    downtime,
    open.map((j) => (j.status === "running" && j.remainingKg !== undefined ? { ...j, kg: Math.max(0, j.remainingKg) } : j)),
    today,
  );
  const was = new Map(planned.slots.map((s) => [s.id, s]));
  return projected.slots.map((p) => {
    const before = was.get(p.id);
    const a = before?.finishDay ?? null;
    const b = p.finishDay;
    return { jobId: p.id, plannedFinishDay: a, projectedFinishDay: b, slipDays: a && b ? Math.max(0, daysBetween(a, b)) : 0, late: p.late || p.unschedulable };
  });
}

/** The most of a recipe the stock on hand can make, and which standard runs out first. */
export function makeableKg(components: { standardId: number; percent: number }[], stockKg: Map<number, number>) {
  let maxKg = Number.POSITIVE_INFINITY;
  let limitingStandardId: number | null = null;
  for (const c of components) {
    if (!(c.percent > 0)) continue;
    const can = (stockKg.get(c.standardId) ?? 0) / (c.percent / 100);
    if (can < maxKg) {
      maxKg = can;
      limitingStandardId = c.standardId;
    }
  }
  return { maxKg: Number.isFinite(maxKg) ? Math.floor(maxKg) : 0, limitingStandardId };
}
