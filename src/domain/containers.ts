import { round2, round3 } from "./money";

/** Shipping container sizes Empire books, with inside volume and payload. */
export type ContainerCode = "20" | "40" | "40HC";

export const CONTAINER_TYPES: Record<ContainerCode, { code: ContainerCode; name: string; cbm: number; payloadKg: number }> = {
  "20": { code: "20", name: "20 ft standard", cbm: 33.2, payloadKg: 28200 },
  "40": { code: "40", name: "40 ft standard", cbm: 67.7, payloadKg: 26680 },
  "40HC": { code: "40HC", name: "40 ft high cube", cbm: 76.3, payloadKg: 26580 },
};

export const CONTAINER_CODES = Object.keys(CONTAINER_TYPES) as ContainerCode[];

export const isContainerCode = (s: string | null | undefined): s is ContainerCode => !!s && s in CONTAINER_TYPES;

export interface FillLine {
  units: number;
  cbmPerUnit: number;
  grossKgPerUnit: number;
}

export interface FillResult {
  cbm: number;
  kg: number;
  /** Share of one container's usable volume and of its payload. */
  cbmPct: number;
  kgPct: number;
  limitedBy: "volume" | "weight";
  /** Containers needed, fractional. */
  containers: number;
  fullContainers: number;
  /** How full the last, part-filled container is. */
  lastFillPct: number;
}

/**
 * How much of a container an order takes. Volume counts only the usable part
 * of the box (sacks and cartons never stack to the roof), weight the full
 * payload. Whichever runs out first sets the number of containers.
 */
export function containerFill(lines: FillLine[], type: ContainerCode, usablePct = 90): FillResult {
  const t = CONTAINER_TYPES[type];
  const cbm = round3(lines.reduce((s, l) => s + l.units * l.cbmPerUnit, 0));
  const kg = round3(lines.reduce((s, l) => s + l.units * l.grossKgPerUnit, 0));
  const byVolume = cbm / (t.cbm * (usablePct / 100));
  const byWeight = kg / t.payloadKg;
  const containers = Math.max(byVolume, byWeight);
  const fullContainers = Math.floor(containers + 1e-9);
  const rest = containers - fullContainers;
  return {
    cbm,
    kg,
    cbmPct: round2(byVolume * 100),
    kgPct: round2(byWeight * 100),
    limitedBy: byWeight > byVolume ? "weight" : "volume",
    containers: round3(containers),
    fullContainers,
    lastFillPct: rest < 1e-9 ? (fullContainers ? 100 : 0) : round2(rest * 100),
  };
}
