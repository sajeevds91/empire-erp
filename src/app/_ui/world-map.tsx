import { MOMBASA, ROUTES, type LatLon } from "@/domain/routes";

/*
 * Mombasa and the ports Empire ships to, on a plain equirectangular map
 * clipped to 30°W–80°E and 40°S–60°N. Coastlines are hand-simplified
 * polygons ([lon, lat]): enough to read a voyage, not a chart.
 */

type P = [number, number];

const AFRICA: P[] = [
  [-17.4, 14.7], [-16.9, 21.3], [-13.2, 27.7], [-9.8, 29.9], [-6.8, 34], [-5.9, 35.8], [-2, 35.1], [3, 36.8], [10.2, 37.2], [11.1, 35.2], [10.1, 33.8], [15.2, 32.3], [19.9, 30.6], [20.1, 32.1], [23.1, 32.6], [25.2, 31.6], [29.9, 31.2], [32.3, 31.3], [32.5, 29.9], [33.6, 27.4], [35.6, 23.9], [37.2, 19.6], [38.6, 17.6], [39.7, 15.6], [41.7, 13.6], [43.3, 11.9], [44.8, 10.4], [51.2, 11.8], [50.8, 9.5], [49.2, 6.2], [47.5, 4.2], [45.3, 2], [42.2, -0.6], [40.2, -2.8], [39.67, -4.05], [39.2, -6.8], [39.5, -8.8], [40.5, -10.5], [40.7, -14.6], [39.9, -16.4], [36.9, -17.9], [35.3, -22.1], [35.5, -24.1], [32.9, -25.9], [32.6, -28.5], [31.03, -29.87], [29.7, -31.2], [27.9, -33], [25.6, -34], [22.1, -34.1], [20, -34.8], [18.4, -34.2], [18.1, -32.6], [16.5, -28.6], [15.2, -27], [14.5, -22.9], [13.3, -20.2], [11.8, -17.3], [12.3, -13.7], [13.2, -8.9], [12.2, -6], [11.8, -4.4], [9.3, -1], [9.5, 3.9], [8.5, 4.6], [6, 4.3], [3.4, 6.4], [1.2, 6.1], [-1, 5.1], [-4, 5.2], [-7.5, 4.4], [-9.5, 5.4], [-11.4, 6.9], [-13.2, 8.5], [-15, 10.8], [-16.7, 12.5],
];

const MADAGASCAR: P[] = [
  [49.3, -12], [50.4, -15.5], [49.6, -17.3], [48.5, -20.5], [47.2, -24.9], [45.2, -25.6], [43.7, -23.4], [43.3, -21.7], [44.3, -20], [44.1, -17], [46.3, -15.8], [48, -13.6],
];

const EURASIA: P[] = [
  [32.6, 29.9], [34.2, 27.8], [35, 29.5], [36.5, 26], [39.1, 21.5], [41.2, 18], [42.6, 15.6], [43.4, 12.7], [45, 12.8], [48.5, 14], [52.2, 15.6], [55.2, 17.4], [57.8, 19.4], [59.8, 22.5], [58.5, 23.6], [56.4, 24.9], [56.3, 26.4], [55.3, 25.3], [54.4, 24.2], [51.6, 24.4], [51.6, 25.9], [50.2, 25.6], [49.5, 27.2], [48.5, 28.5], [48.8, 30], [50.3, 29.6], [51.4, 27.9], [54, 26.6], [56.3, 27.2], [57.4, 25.7], [61.6, 25.2], [64.5, 25.2], [66.97, 24.8], [68.5, 23.5], [69.1, 22.4], [70.4, 20.9], [72.6, 21.1], [72.8, 19], [73.7, 15.5], [74.9, 12.9], [76.3, 9.9], [77.5, 8.1], [78.2, 8.9], [79.8, 10.3], [80.3, 13.1], [82.3, 16.6], [86.9, 20.5], [92, 22], [100, 22],
  [100, 64], [21.3, 64], [21.4, 60.6], [22.9, 60], [25, 60.2], [29.8, 60.2], [28, 59.5], [24.7, 59.4], [23.4, 58.3], [24.3, 57.5], [24.1, 57], [21.6, 57.4], [21, 55.7], [19.5, 54.4], [14.5, 54], [11, 54], [10.8, 56], [10.6, 57.7], [8.2, 57], [8.1, 55.5], [8.6, 54], [7, 53.5], [4.8, 52.9], [4, 51.4], [2.5, 51.1], [1.6, 50.9], [0, 49.5], [-1.4, 49.7], [-1.6, 48.7], [-4.6, 48.4], [-2.3, 47.2], [-1.2, 46.2], [-1.4, 44.4], [-1.8, 43.4], [-4, 43.4], [-8, 43.7], [-9.3, 43], [-8.9, 41.2], [-9.5, 38.7], [-8.9, 37], [-7.4, 37.2], [-6.3, 36.5], [-5.6, 36], [-4.4, 36.7], [-2, 36.8], [-0.5, 38.3], [-0.3, 39.5], [0.9, 41], [3.2, 41.9], [3.1, 43.1], [4.8, 43.4], [7.5, 43.8], [8.9, 44.4], [10.3, 43.5], [12.4, 41.7], [14.3, 40.8], [15.7, 40], [15.6, 38], [16.6, 38.4], [17.1, 39], [16.6, 40.5], [18.5, 40.1], [17, 41], [16, 41.9], [13.6, 43.5], [12.3, 45.2], [13.7, 45.6], [15, 44.6], [17.4, 43], [19.4, 41.8], [19.4, 40.4], [20.2, 39.5], [21.1, 37.8], [22.4, 36.5], [23.2, 37.4], [24, 38], [23, 39.6], [22.9, 40.6], [24.4, 40.9], [26, 40.8], [26.4, 40.1], [26.2, 39.4], [27, 38.4], [27.3, 37], [28.3, 36.7], [30.6, 36.8], [32.8, 36.1], [34.64, 36.8], [36.2, 36.6], [35.9, 35.5], [35.5, 34], [34.9, 32.8], [34.4, 31.5], [33.2, 31.1],
];

const ISLANDS: P[][] = [
  // Great Britain
  [[-5.7, 50.1], [-3.5, 50.4], [1.4, 51.2], [1.75, 52.6], [0.3, 53.5], [-0.1, 54.5], [-1.6, 55.6], [-2.1, 57.1], [-1.8, 57.6], [-4, 57.6], [-3.1, 58.6], [-5, 58.6], [-6.2, 57.5], [-5.5, 56], [-4.9, 55.3], [-5, 54.7], [-3, 54.9], [-3.4, 54.3], [-3, 53.4], [-4.6, 53.3], [-4.2, 52.3], [-5.2, 51.8], [-3.2, 51.5], [-4.2, 51.2]],
  // Ireland
  [[-6, 52.2], [-6.2, 53.3], [-6, 54], [-5.8, 54.6], [-6.5, 55.2], [-8.2, 55.2], [-8.6, 54.3], [-10, 54.2], [-9.9, 53.4], [-9.3, 52.6], [-10.4, 51.9], [-9.6, 51.5], [-8, 51.8], [-6.4, 52.1]],
  // Scandinavia
  [[5, 64], [5, 61], [5.3, 59.3], [5.6, 58.9], [7, 58], [8.5, 58.3], [10.5, 59.2], [11.1, 59], [11.9, 57.7], [12.7, 56.1], [12.9, 55.4], [14.3, 55.5], [16.4, 56.6], [16.6, 57.8], [18.5, 59.3], [17.6, 61], [17.3, 62.5], [20, 64]],
  // Sicily, Sardinia, Corsica, Crete, Cyprus, Sri Lanka
  [[12.4, 38.1], [15.6, 38.3], [15.1, 36.7], [12.4, 37.7]],
  [[8.4, 41], [9.8, 41], [9.6, 39.1], [8.4, 39]],
  [[8.6, 42.9], [9.5, 43], [9.4, 41.4], [8.8, 41.6]],
  [[23.5, 35.6], [26.3, 35.3], [24.8, 34.9], [23.6, 35.2]],
  [[32.3, 35.1], [34.6, 35.7], [33.9, 34.6], [32.5, 34.7]],
  [[79.8, 9.8], [81.8, 7.5], [80.6, 5.9], [79.8, 6.9]],
];

const WATER: P[][] = [
  // Black Sea
  [[28, 41.6], [29.1, 41.2], [31.5, 41.1], [33.5, 42], [36, 41.7], [38.5, 40.9], [41.6, 41.6], [40, 43.4], [38, 44.5], [36.6, 45.3], [35, 45], [33.5, 44.5], [32.5, 45.4], [31.5, 46.6], [30.2, 45.8], [29.6, 45.2], [28.6, 44], [27.9, 42.7]],
  // Caspian Sea
  [[47, 44.5], [49, 46.4], [51.5, 47], [53, 46.6], [53.1, 45.1], [51.3, 44.6], [52.8, 42], [53, 40], [53.9, 37.3], [51, 36.7], [49, 37.6], [49.5, 40.4], [48.6, 41.8], [47.5, 43]],
];

const W = 110;
const H = 100;
const K = 6;
const x = (lon: number) => (lon + 30) * K;
const y = (lat: number) => (60 - lat) * K;
const path = (pts: P[]) => `M${pts.map(([lon, lat]) => `${x(lon).toFixed(1)},${y(lat).toFixed(1)}`).join("L")}Z`;
const line = (pts: LatLon[]) => `M${pts.map(([lat, lon]) => `${x(lon).toFixed(1)},${y(lat).toFixed(1)}`).join("L")}`;

export interface MapShip {
  shipmentNo: string;
  eta: string | null;
  etaLabel: string;
  to: string | null;
  lat: number;
  lon: number;
  status: string;
}

export interface MapVoyage {
  /** Lanes between each pair of calls, in order. */
  lanes: LatLon[][];
  /** The lane the vessel is on now, if it is between ports. */
  current: number | null;
  calls: { port: string; coords: LatLon; mine: boolean }[];
}

/** Ports, sea lanes and each container at sea. The selected one is the copper marker; with a voyage, its calls and the leg it is on now. */
export function WorldMap({ ships, ports, selected, label, voyage }: { ships: MapShip[]; ports: string[]; selected?: string | null; label: string; voyage?: MapVoyage | null }) {
  const callPorts = new Set(voyage?.calls.map((c) => c.port) ?? []);
  const shown = [...new Set(ports)].map((p) => ROUTES[p]).filter((r) => r && !callPorts.has(r.port));
  const order = [...ships].sort((a, b) => (a.shipmentNo === selected ? 1 : 0) - (b.shipmentNo === selected ? 1 : 0));
  return (
    <svg className="world-map" viewBox={`0 0 ${W * K} ${H * K}`} role="img" aria-label={label}>
      <title>{label}</title>
      <defs>
        <clipPath id="map-clip">
          <rect width={W * K} height={H * K} rx="10" />
        </clipPath>
      </defs>
      <g clipPath="url(#map-clip)">
        <rect width={W * K} height={H * K} className="sea" />
        {[-30, -20, -10, 0, 10, 20, 30, 40, 50].map((lat) => (
          <line key={`lat${lat}`} x1={0} x2={W * K} y1={y(lat)} y2={y(lat)} className={lat === 0 ? "equator" : "grat"} />
        ))}
        {[-20, 0, 20, 40, 60].map((lon) => (
          <line key={`lon${lon}`} y1={0} y2={H * K} x1={x(lon)} x2={x(lon)} className="grat" />
        ))}
        {[AFRICA, MADAGASCAR, EURASIA, ...ISLANDS].map((p, i) => (
          <path key={i} d={path(p)} className="land" />
        ))}
        {WATER.map((p, i) => (
          <path key={`w${i}`} d={path(p)} className="inland-sea" />
        ))}
        {shown.map((r) => (
          <path key={r.port} d={line(r.waypoints)} className="lane" />
        ))}
        {voyage?.lanes.map((l, i) => (
          <path key={`v${i}`} d={line(l)} className={i === voyage.current ? "vlane now" : i < (voyage.current ?? -1) ? "vlane done" : "vlane"} />
        ))}
        <g className="port home">
          <circle cx={x(MOMBASA[1])} cy={y(MOMBASA[0])} r="5" />
          <text x={x(MOMBASA[1]) - 10} y={y(MOMBASA[0]) + 4} textAnchor="end">
            Mombasa
          </text>
        </g>
        {shown.map((r) => {
          const left = r.coords[1] < 0 || r.port === "Felixstowe";
          return (
            <g key={r.port} className="port">
              <circle cx={x(r.coords[1])} cy={y(r.coords[0])} r="3.5" />
              <text x={x(r.coords[1]) + (left ? -8 : 8)} y={y(r.coords[0]) + 4} textAnchor={left ? "end" : "start"}>
                {r.port}
              </text>
            </g>
          );
        })}
        {voyage?.calls
          .filter((c) => c.port !== "Mombasa")
          .map((c) => (
            <g key={`c${c.port}`} className={`port call${c.mine ? " mine" : ""}`}>
              <circle cx={x(c.coords[1])} cy={y(c.coords[0])} r={c.mine ? 5 : 3.5} />
              <text x={x(c.coords[1]) + 8} y={y(c.coords[0]) + (c.port === "Jebel Ali" ? -6 : 4)} textAnchor="start">
                {c.port}
              </text>
            </g>
          ))}
        {order.map((s) => {
          const sel = s.shipmentNo === selected;
          const cx = x(s.lon);
          const cy = y(s.lat);
          return (
            <g key={s.shipmentNo} className={`ship${sel ? " sel" : ""}`} transform={`translate(${cx.toFixed(1)},${cy.toFixed(1)})`}>
              <title>{`${s.shipmentNo} to ${s.to ?? "port"}: ${s.etaLabel}`}</title>
              <rect x={-9} y={-6} width={18} height={12} rx={2.5} />
              <line x1={-3} x2={-3} y1={-3.5} y2={3.5} />
              <line x1={3} x2={3} y1={-3.5} y2={3.5} />
            </g>
          );
        })}
      </g>
    </svg>
  );
}
