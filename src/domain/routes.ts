/*
 * Sea lanes from Mombasa to the ports Empire ships to, as hand-made waypoints
 * ([lat, lon]) that keep to open water. Good enough to draw a ship on a map;
 * not a navigation chart.
 */

export type LatLon = [number, number];

export const MOMBASA: LatLon = [-4.05, 39.67];

const ARABIAN_SEA: LatLon[] = [MOMBASA, [-1.5, 44], [4, 50.5], [11.8, 53.5]];
const ADEN_TO_SUEZ: LatLon[] = [MOMBASA, [-1.5, 44], [4, 50.5], [11.8, 52.5], [12.3, 46], [12.6, 43.4], [15, 41.8], [20, 38.6], [25, 35.6], [27.6, 33.9], [29.9, 32.55], [31.3, 32.3]];

export interface Route {
  port: string;
  country: string;
  coords: LatLon;
  waypoints: LatLon[];
}

function route(port: string, country: string, waypoints: LatLon[]): Route {
  return { port, country, coords: waypoints[waypoints.length - 1], waypoints };
}

export const ROUTES: Record<string, Route> = {
  Karachi: route("Karachi", "Pakistan", [...ARABIAN_SEA, [19, 61.5], [24.6, 66.8], [24.8, 66.97]]),
  "Jebel Ali": route("Jebel Ali", "United Arab Emirates", [...ARABIAN_SEA, [18, 58.5], [22.6, 60.2], [25.6, 57.2], [26.4, 56.4], [25.0, 55.06]]),
  "Port Sudan": route("Port Sudan", "Sudan", [...ADEN_TO_SUEZ.slice(0, 8), [19.6, 37.25]]),
  Alexandria: route("Alexandria", "Egypt", [...ADEN_TO_SUEZ, [31.6, 31], [31.2, 29.9]]),
  Mersin: route("Mersin", "Türkiye", [...ADEN_TO_SUEZ, [33.5, 33.2], [36.4, 34.4], [36.8, 34.64]]),
  Felixstowe: route("Felixstowe", "United Kingdom", [
    ...ADEN_TO_SUEZ,
    [33.5, 26],
    [36.3, 15],
    [37.5, 10.5],
    [37.3, 2],
    [36, -5.6],
    [36.8, -9.6],
    [43.5, -10],
    [48.5, -6],
    [50.2, -1],
    [51, 1.6],
    [51.95, 1.35],
  ]),
  Durban: route("Durban", "South Africa", [MOMBASA, [-8, 41], [-12, 42], [-16, 41.5], [-21, 37], [-25.5, 35.5], [-29.87, 31.03]]),
};

function dist(a: LatLon, b: LatLon) {
  const k = Math.cos((((a[0] + b[0]) / 2) * Math.PI) / 180);
  return Math.hypot(b[0] - a[0], (b[1] - a[1]) * k);
}

/** The point a fraction pct (0..1) of the way along the route, by distance. */
export function positionOnRoute(waypoints: LatLon[], pct: number): { lat: number; lon: number } {
  if (!waypoints.length) return { lat: 0, lon: 0 };
  const p = Math.min(1, Math.max(0, pct));
  const legs = waypoints.slice(1).map((w, i) => dist(waypoints[i], w));
  const total = legs.reduce((s, l) => s + l, 0);
  let left = p * total;
  for (let i = 0; i < legs.length; i++) {
    if (left <= legs[i] || i === legs.length - 1) {
      const f = legs[i] ? Math.min(1, left / legs[i]) : 1;
      const [a, b] = [waypoints[i], waypoints[i + 1]];
      return { lat: a[0] + (b[0] - a[0]) * f, lon: a[1] + (b[1] - a[1]) * f };
    }
    left -= legs[i];
  }
  const [lat, lon] = waypoints[0];
  return { lat, lon };
}

/** The route to a destination, matched loosely ("Karachi, Pakistan" finds Karachi). */
export function routeFor(destination: string | null | undefined): Route | null {
  if (!destination) return null;
  const d = destination.toLowerCase();
  return Object.values(ROUTES).find((r) => d.includes(r.port.toLowerCase())) ?? null;
}

/** Ports on the usual rotation that aren't destinations of their own. */
export const CALL_PORTS: Record<string, LatLon> = { Mombasa: MOMBASA, Salalah: [16.94, 54.0] };

/** Sea lanes between consecutive calls on the rotation, keyed "From>To". */
export const ROTATION_LEGS: Record<string, LatLon[]> = {
  "Mombasa>Salalah": [MOMBASA, [-1.5, 44], [4, 50.5], [11.8, 53.5], [16.94, 54.0]],
  "Salalah>Jebel Ali": [[16.94, 54.0], [18, 58.5], [22.6, 60.2], [25.6, 57.2], [26.4, 56.4], [25.0, 55.06]],
  "Jebel Ali>Karachi": [[25.0, 55.06], [26.4, 56.4], [25.4, 57.6], [24.6, 62], [24.6, 66.8], [24.8, 66.97]],
};

/** Where a port is, for the rotation calls and the destinations alike. */
export function portCoords(port: string): LatLon | null {
  return CALL_PORTS[port] ?? routeFor(port)?.coords ?? null;
}

/** The lane from one call to the next: the rotation's own, or the direct route out of Mombasa. */
export function legLane(from: string, to: string): LatLon[] {
  const own = ROTATION_LEGS[`${from}>${to}`];
  if (own) return own;
  if (from === "Mombasa") return routeFor(to)?.waypoints ?? [];
  const a = portCoords(from);
  const b = portCoords(to);
  return a && b ? [a, b] : [];
}
