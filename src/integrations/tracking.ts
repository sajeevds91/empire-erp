import { daysBetween } from "@/domain/dates";
import { positionOnRoute, routeFor, MOMBASA } from "@/domain/routes";

/*
 * Where a container is at sea. The sample provider works it out from the
 * sailing and arrival dates; a live provider (a carrier or AIS feed) can
 * replace it behind the same interface without touching the pages.
 */

export interface TrackedShipment {
  destination: string | null;
  etd: string | null;
  eta: string | null;
  status: string;
}

export interface Position {
  lat: number;
  lon: number;
  /** How far along the voyage, 0 at Mombasa to 1 at the port. */
  pct: number;
}

export interface TrackingProvider {
  name: string;
  position(s: TrackedShipment, today: string): Position;
}

export const sampleTracking: TrackingProvider = {
  name: "Sample (from sailing dates)",
  position(s, today) {
    let pct = 0;
    if (s.status === "arrived") pct = 1;
    else if (s.status === "shipped" && s.etd && s.eta) {
      const span = daysBetween(s.etd, s.eta);
      pct = span > 0 ? Math.min(1, Math.max(0, daysBetween(s.etd, today) / span)) : 1;
    }
    const r = routeFor(s.destination);
    if (!r) return { lat: MOMBASA[0], lon: MOMBASA[1], pct };
    return { ...positionOnRoute(r.waypoints, pct), pct };
  },
};
