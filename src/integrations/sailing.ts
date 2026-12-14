import { currentLeg, sampleSchedule, type Leg, type Sailing } from "@/domain/sailing";
import { legLane, positionOnRoute, type LatLon } from "@/domain/routes";

/*
 * Sailing schedules. The sample provider builds one from the shipment's
 * sailing and arrival dates; the shipping line's own schedule can replace
 * it behind the same interface.
 */

export interface SailingInput {
  shipmentNo: string;
  vessel: string | null;
  etd: string | null;
  eta: string | null;
  destination: string | null;
  status: string;
}

export interface SailingProvider {
  name: string;
  schedule(s: SailingInput): Sailing | null;
}

export const sampleSailing: SailingProvider = {
  name: "Sample schedule (from sailing dates)",
  schedule: (s) => sampleSchedule(s),
};

export interface Voyage extends Sailing {
  leg: Leg;
  /** The lanes between each pair of calls, in order. */
  lanes: LatLon[][];
  /** Where the vessel is today, on its lanes. */
  at: { lat: number; lon: number };
  sample: boolean;
}

/** The schedule with today's leg and position. Before it sails the vessel is at Mombasa; after it has arrived, at the customer's port. */
export function voyageToday(provider: SailingProvider, s: SailingInput, today: string): Voyage | null {
  const sch = provider.schedule(s);
  if (!sch) return null;
  const lanes = sch.calls.slice(1).map((c, i) => legLane(sch.calls[i].port, c.port));
  let leg: Leg = currentLeg(sch.calls, today);
  if (s.status === "booked" || s.status === "loaded" || s.status === "planned") leg = { kind: "before" };
  if (s.status === "arrived") leg = { kind: "in_port", index: sch.destinationIndex };
  const point = (lane: LatLon[], pct: number) => (lane.length ? positionOnRoute(lane, pct) : { lat: 0, lon: 0 });
  const at =
    leg.kind === "sailing"
      ? point(lanes[leg.from], leg.pct)
      : leg.kind === "in_port"
        ? leg.index === 0
          ? point(lanes[0], 0)
          : point(lanes[leg.index - 1], 1)
        : leg.kind === "after"
          ? point(lanes[lanes.length - 1], 1)
          : point(lanes[0], 0);
  return { ...sch, leg, lanes, at, sample: provider === sampleSailing };
}
