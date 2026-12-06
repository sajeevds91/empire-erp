/*
 * The planner's job board. A job's lane follows from its state, so the board
 * can never disagree with the plan: no machine is "to plan", a hold or a
 * blocker is "blocked", running is "in progress". A move asks the server to
 * change that state, and these rules say which moves are allowed.
 */

export type Lane = "to_plan" | "planned" | "in_progress" | "done" | "blocked";

export const LANES: { key: Lane; label: string; hint: string }[] = [
  { key: "to_plan", label: "To plan", hint: "No machine yet" },
  { key: "planned", label: "Planned", hint: "On a machine, ready to start" },
  { key: "in_progress", label: "In progress", hint: "Running on the floor" },
  { key: "done", label: "Done", hint: "Packed out" },
  { key: "blocked", label: "Blocked", hint: "Held, or missing stock or approval" },
];

export const LANE_LABEL = Object.fromEntries(LANES.map((l) => [l.key, l.label])) as Record<Lane, string>;

export interface BoardJob {
  /** planned | released | running | done */
  status: string;
  machineId: number | null;
  held: boolean;
  /** Why it can't be released, from the server's checks (blend, packaging, machine). */
  blockers: string[];
}

const NO_MACHINE = "No machine assigned.";
const realBlockers = (j: BoardJob) => j.blockers.filter((b) => b !== NO_MACHINE);

export function laneOf(j: BoardJob): Lane {
  if (j.status === "done") return "done";
  if (j.status === "running") return "in_progress";
  if (j.held) return "blocked";
  if (j.status === "planned" && !j.machineId) return "to_plan";
  if (j.status === "planned" && realBlockers(j).length) return "blocked";
  return "planned";
}

/** Why the move can't happen, or null when it can. */
export function checkMove(j: BoardJob, to: Lane, opts: { kgOut?: number; reason?: string; photo?: boolean } = {}): string | null {
  const from = laneOf(j);
  if (j.status === "done") return "That job is done, so it stays in Done.";
  if (from === to) return `It's already in ${LANE_LABEL[to]}.`;
  switch (to) {
    case "to_plan":
      if (j.status !== "planned") return j.status === "running" ? "A running job can't go back to planning." : "Its packaging is already issued to the floor, so it can't go back to planning.";
      return null;
    case "planned":
      if (j.status === "running") return "A running job can't go back to planned. Log its output or finish it.";
      // Putting a job on a machine is fine even before its packaging is in; it then shows as blocked.
      if (j.machineId && realBlockers(j).length) return `Can't plan it yet: ${realBlockers(j).join(" ")}`;
      return null;
    case "in_progress":
      if (j.held) return "It's on hold. Move it to Planned to clear the hold first.";
      if (!j.machineId) return "Put it on a machine before starting it.";
      if (realBlockers(j).length) return `Can't start it: ${realBlockers(j).join(" ")}`;
      return null;
    case "done":
      if (j.status !== "running") return "Only a running job can be finished.";
      if (!(opts.kgOut && opts.kgOut > 0)) return "Enter the kg packed out to finish it.";
      if (!opts.photo) return "Add a photo of the packed job to finish it.";
      return null;
    case "blocked":
      if (j.status === "running") return "A running job can't be held. Log downtime on its machine instead.";
      if (!opts.reason?.trim()) return "Give a reason for holding it.";
      return null;
  }
}
