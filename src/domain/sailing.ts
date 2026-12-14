import { addDays, daysBetween } from "./dates";

/*
 * A vessel's port calls. The sample schedule runs the rotation Empire's
 * containers mostly sail on, Mombasa, Salalah, Jebel Ali and Karachi,
 * timed so the customer's own port falls on the shipment's ETA. A live
 * schedule from the shipping line can replace it behind the same shape.
 */

export interface PortCall {
  port: string;
  /** The date the vessel is in port: sails from the first, arrives at the rest. */
  on: string;
}

export interface Sailing {
  vessel: string | null;
  voyage: string;
  calls: PortCall[];
  /** Which call is the customer's port. */
  destinationIndex: number;
}

/** Days from Mombasa to each call on the usual rotation. */
export const ROTATION: { port: string; day: number }[] = [
  { port: "Mombasa", day: 0 },
  { port: "Salalah", day: 8 },
  { port: "Jebel Ali", day: 12 },
  { port: "Karachi", day: 16 },
];

const DIRECT_DAYS = 18;

/** A sample voyage number from the shipment number and sailing week, e.g. 2647E07. */
function voyageNo(shipmentNo: string, etd: string) {
  const start = Date.UTC(Number(etd.slice(0, 4)), 0, 1);
  const week = Math.floor((Date.parse(`${etd}T00:00:00Z`) - start) / (7 * 86_400_000)) + 1;
  const tail = shipmentNo.replace(/\D/g, "").slice(-2).padStart(2, "0");
  return `${etd.slice(2, 4)}${String(week).padStart(2, "0")}E${tail}`;
}

export function sampleSchedule(s: { shipmentNo: string; vessel: string | null; etd: string | null; eta: string | null; destination: string | null }): Sailing | null {
  if (!s.etd) return null;
  const dest = (s.destination ?? "").toLowerCase();
  const idx = ROTATION.findIndex((r, i) => i > 0 && dest.includes(r.port.toLowerCase()));
  const voyage = voyageNo(s.shipmentNo, s.etd);
  if (idx < 0) {
    const port = (s.destination ?? "Destination").split(",")[0].trim();
    return { vessel: s.vessel, voyage, calls: [{ port: "Mombasa", on: s.etd }, { port, on: s.eta ?? addDays(s.etd, DIRECT_DAYS) }], destinationIndex: 1 };
  }
  const span = s.eta ? Math.max(1, daysBetween(s.etd, s.eta)) : ROTATION[idx].day;
  const rate = span / ROTATION[idx].day;
  const calls = ROTATION.map((r, i) => ({ port: r.port, on: i === idx && s.eta ? s.eta : addDays(s.etd!, Math.round(r.day * rate)) }));
  return { vessel: s.vessel, voyage, calls, destinationIndex: idx };
}

export type Leg = { kind: "before" } | { kind: "in_port"; index: number } | { kind: "sailing"; from: number; to: number; pct: number } | { kind: "after" };

/** Where the vessel is on its calls today: not sailed yet, in a port, between two ports, or past the last. */
export function currentLeg(calls: PortCall[], today: string): Leg {
  if (!calls.length || today < calls[0].on) return { kind: "before" };
  const last = calls.length - 1;
  if (today > calls[last].on) return { kind: "after" };
  const at = calls.findIndex((c) => c.on === today);
  if (at >= 0) return { kind: "in_port", index: at };
  const to = calls.findIndex((c) => c.on > today);
  const from = to - 1;
  const span = daysBetween(calls[from].on, calls[to].on);
  return { kind: "sailing", from, to, pct: span > 0 ? daysBetween(calls[from].on, today) / span : 0 };
}
