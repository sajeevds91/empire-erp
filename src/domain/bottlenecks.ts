import { addDays, daysBetween } from "./dates";

/*
 * What is holding an order up, worked out from plain facts about it. One rule
 * per bottleneck; the sales dashboard and the order page both read these.
 */

export type BottleneckCode =
  | "no_delivery_date"
  | "no_pi"
  | "not_allocated"
  | "not_planned"
  | "packaging_short"
  | "no_machine"
  | "unattended"
  | "follow_up_overdue"
  | "delivery_at_risk";

export interface Bottleneck {
  code: BottleneckCode;
  text: string;
  severity: "bad" | "warn";
}

export interface ShopOrderFact {
  status: string;
  materialsCompleteOn: string | null;
  machineId: number | null;
  /** ISO timestamp. */
  plannedFinish: string | null;
}

export interface OrderFacts {
  status: string;
  requiredDelivery: string | null;
  hasPi: boolean;
  allocatedKg: number;
  kg: number;
  shopOrders: ShopOrderFact[];
  linesWithoutMachine: number;
  /** ISO timestamp of the last event on the order. */
  lastActionAt: string | null;
  overdueFollowUps: number;
}

const DONE = new Set(["closed", "cancelled", "shipped"]);

export const BOTTLENECK_LABELS: Record<BottleneckCode, string> = {
  no_delivery_date: "No delivery date",
  no_pi: "No PI",
  not_allocated: "Stock not allocated",
  not_planned: "Not planned",
  packaging_short: "Packaging short",
  no_machine: "Machine not set",
  unattended: "Unattended",
  follow_up_overdue: "Follow-up overdue",
  delivery_at_risk: "Delivery at risk",
};

export function orderBottlenecks(f: OrderFacts, today: string, unattendedDays = 5): Bottleneck[] {
  if (DONE.has(f.status)) return [];
  const out: Bottleneck[] = [];
  const add = (code: BottleneckCode, text: string, severity: Bottleneck["severity"] = "warn") => out.push({ code, text, severity });

  if (!f.requiredDelivery) add("no_delivery_date", "Ask the customer when they need it.");
  if (f.status === "confirmed" && !f.hasPi) add("no_pi", "Confirmed, but the PI hasn't gone out.");
  if (f.status === "pi_issued" && f.allocatedKg < f.kg) add("not_allocated", `${Math.round(f.kg - f.allocatedKg).toLocaleString("en-US")} kg still to allocate.`, "bad");
  if (f.status === "allocated" && f.shopOrders.length === 0) add("not_planned", "Stock allocated; no shop order planned yet.");
  if (f.linesWithoutMachine > 0 || f.shopOrders.some((s) => s.status !== "done" && !s.machineId)) {
    add("no_machine", f.linesWithoutMachine > 0 ? `${f.linesWithoutMachine} line${f.linesWithoutMachine === 1 ? "" : "s"} with no machine.` : "A shop order has no machine.");
  }
  if (f.shopOrders.some((s) => s.status === "planned" && !s.materialsCompleteOn)) add("packaging_short", "Packaging for a planned job isn't all in.", "bad");
  if (f.lastActionAt) {
    const idle = daysBetween(f.lastActionAt.slice(0, 10), today);
    if (idle >= unattendedDays) add("unattended", `Nothing done for ${idle} days.`);
  }
  if (f.overdueFollowUps > 0) add("follow_up_overdue", `${f.overdueFollowUps} follow-up${f.overdueFollowUps === 1 ? "" : "s"} overdue.`, "bad");

  const finishes = f.shopOrders.map((s) => s.plannedFinish).filter((x): x is string => !!x).sort();
  const last = finishes.at(-1);
  if (f.requiredDelivery && last && addDays(last.slice(0, 10), 1) > f.requiredDelivery) {
    add("delivery_at_risk", `Production finishes ${last.slice(0, 10)}, after the ${f.requiredDelivery} delivery date.`, "bad");
  }
  return out;
}
