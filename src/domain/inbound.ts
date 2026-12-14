import { addDays, daysBetween } from "./dates";

/*
 * Packaging on order against the production plan. A local order can be used
 * on its promised date. An import can be used once it has landed, cleared
 * customs and come up the road from the port. Each planned job takes stock
 * first, then what is on order, soonest first, most urgent job first, so two
 * jobs never count the same cartons. A job is ready when the last thing it
 * waits for lands; if that is after its planned start, the job and its order
 * move back by the same days.
 */

export type Sourcing = "import" | "local";
export type Clearance = "pending" | "lodged" | "cleared";

export const SOURCING_LABEL: Record<Sourcing, string> = { import: "Import", local: "Local" };
export const CLEARANCE_LABEL: Record<Clearance, string> = { pending: "Not lodged", lodged: "Entry lodged", cleared: "Cleared" };

/** Days from the ship's ETA until the goods can be used at the factory, by customs stage. */
export const CLEARANCE_DAYS: Record<Clearance, number> = { pending: 7, lodged: 4, cleared: 2 };

export function availableOn(po: { sourcing: string; expectedOn: string | null; eta: string | null; clearance: string }): string | null {
  if (po.sourcing !== "import") return po.expectedOn;
  if (!po.eta) return po.expectedOn;
  return addDays(po.eta, CLEARANCE_DAYS[po.clearance as Clearance] ?? CLEARANCE_DAYS.pending);
}

export interface PlanJob {
  id: number;
  orderId: number;
  /** Planned start and finish days. */
  start: string;
  finish: string;
  /** The day the goods must be packed by to make the ship. */
  cutoff: string;
  needs: { itemId: number; need: number }[];
}

export interface InboundLine {
  poNo: string;
  sourcing: Sourcing;
  itemId: number;
  qty: number;
  /** When the goods can be used; null when nobody knows yet. */
  on: string | null;
}

export type MaterialStatus = "in_stock" | "local_in_time" | "import_in_time" | "local_late" | "import_late" | "short";

export const MATERIAL_LABEL: Record<MaterialStatus, string> = {
  in_stock: "In stock",
  local_in_time: "Local, due in time",
  import_in_time: "Import, due in time",
  local_late: "Local, late",
  import_late: "Import, late",
  short: "Not on order",
};

export interface JobInbound {
  id: number;
  orderId: number;
  status: MaterialStatus;
  /** When everything the job needs is in; null when something isn't on order. */
  readyOn: string | null;
  /** What it waits for on order. */
  from: { poNo: string; sourcing: Sourcing; on: string; qty: number }[];
  delayDays: number;
  newStart: string | null;
  newFinish: string | null;
  /** Late for its cargo cut-off, or waiting on something not on order. */
  atRisk: boolean;
}

const EPS = 1e-9;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function inboundPlan(jobs: PlanJob[], stock: Map<number, number>, inbound: InboundLine[], today: string): JobInbound[] {
  const pool = new Map(stock);
  const lines = inbound
    .filter((l): l is InboundLine & { on: string } => !!l.on && l.qty > 0)
    .sort((a, b) => a.on.localeCompare(b.on) || a.poNo.localeCompare(b.poNo))
    .map((l) => ({ ...l, left: l.qty }));
  const order = [...jobs].sort((a, b) => a.cutoff.localeCompare(b.cutoff) || a.start.localeCompare(b.start) || a.id - b.id);

  return order.map((j) => {
    const from = new Map<string, { poNo: string; sourcing: Sourcing; on: string; qty: number }>();
    let short = false;
    for (const n of j.needs) {
      let want = n.need;
      const have = pool.get(n.itemId) ?? 0;
      const take = Math.min(have, want);
      pool.set(n.itemId, r3(have - take));
      want = r3(want - take);
      for (const l of lines) {
        if (want <= EPS) break;
        if (l.itemId !== n.itemId || l.left <= EPS) continue;
        const t = Math.min(l.left, want);
        l.left = r3(l.left - t);
        want = r3(want - t);
        const key = `${l.poNo}|${l.on}`;
        const f = from.get(key) ?? { poNo: l.poNo, sourcing: l.sourcing, on: l.on, qty: 0 };
        f.qty = r3(f.qty + t);
        from.set(key, f);
      }
      if (want > EPS) short = true;
    }
    const used = [...from.values()].sort((a, b) => a.on.localeCompare(b.on));
    if (short) return { id: j.id, orderId: j.orderId, status: "short", readyOn: null, from: used, delayDays: 0, newStart: null, newFinish: null, atRisk: true };

    const last = used[used.length - 1];
    const readyOn = last && last.on > today ? last.on : today;
    // A start already past is replanned from today, so only a wait beyond both counts.
    const delayDays = Math.max(0, daysBetween(j.start > today ? j.start : today, readyOn));
    const late = delayDays > 0;
    const status: MaterialStatus = !last ? "in_stock" : (`${last.sourcing}_${late ? "late" : "in_time"}` as MaterialStatus);
    const newStart = late ? readyOn : j.start;
    const newFinish = addDays(j.finish, delayDays);
    return { id: j.id, orderId: j.orderId, status, readyOn, from: used, delayDays, newStart, newFinish, atRisk: newFinish > j.cutoff };
  });
}
