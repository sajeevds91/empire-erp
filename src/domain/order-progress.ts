/*
 * The five steps a buyer sees for an order: planned, blending, packing,
 * QC passed and loaded. Worked out from the factory jobs and the shipment,
 * so the customer never sees the internal order statuses.
 */

export type Stage = "planned" | "blending" | "packing" | "qc_passed" | "loaded";

export const STAGES: { key: Stage; label: string }[] = [
  { key: "planned", label: "Planned" },
  { key: "blending", label: "Blending" },
  { key: "packing", label: "Packing" },
  { key: "qc_passed", label: "QC passed" },
  { key: "loaded", label: "Loaded" },
];

export interface StageInput {
  /** Each factory job: its status, kg logged so far, and whether its pre-shipment check clears it to load. */
  jobs: { status: string; kgDone: number; cleared: boolean }[];
  /** The status of the shipment the order is on, if any. */
  shipmentStatus: string | null;
}

export function orderStage({ jobs, shipmentStatus }: StageInput): Stage {
  if (shipmentStatus && ["loaded", "shipped", "arrived"].includes(shipmentStatus)) return "loaded";
  if (!jobs.length || jobs.every((j) => j.status === "planned")) return "planned";
  if (jobs.every((j) => j.status === "done" && j.cleared)) return "qc_passed";
  if (jobs.some((j) => j.status === "done" || j.kgDone > 0)) return "packing";
  return "blending";
}
