import { ChevronRight, Clock, Factory, Package, ShieldCheck, Ship, Anchor, CheckCircle2, AlertTriangle } from "lucide-react";
import { shortDate } from "@/app/_ui/ui";
import { daysBetween } from "@/domain/dates";
import { STAGES, type Stage } from "@/domain/order-progress";

export const SHIP_STATUS: Record<string, string> = { booked: "Booked", loaded: "Loaded at Mombasa", shipped: "On the water", arrived: "Arrived" };

export function etaLabel(eta: string | null, today: string, status: string) {
  if (!eta) return "Arrival date to follow";
  const d = daysBetween(today, eta);
  if (status === "arrived") return `Arrived ${shortDate(eta, true)}`;
  if (d < 0) return `Due ${shortDate(eta, true)}, running late`;
  if (d === 0) return "Due today";
  return `Due ${shortDate(eta, true)}, in ${d} day${d === 1 ? "" : "s"}`;
}

const STAGE_ICON = { planned: Clock, blending: Factory, packing: Package, qc_passed: ShieldCheck, loaded: Ship } as const;
const STAGE_TONE: Record<Stage, string> = { planned: "neu", blending: "brand", packing: "brand", qc_passed: "pos", loaded: "info" };
const STAGE_TEXT: Record<Stage, string> = { planned: "Planned", blending: "Blending", packing: "Packing", qc_passed: "QC passed", loaded: "Loaded" };

/** The stage an order has reached, as a coloured pill with its icon. */
export function StagePill({ stage }: { stage: Stage }) {
  const I = STAGE_ICON[stage];
  return (
    <span className={`pt-pill ${STAGE_TONE[stage]}`}>
      <I size={13} aria-hidden="true" />
      {STAGE_TEXT[stage]}
    </span>
  );
}

/** A shipment's status as a pill. */
export function ShipPill({ status, late = false }: { status: string; late?: boolean }) {
  const I = status === "arrived" ? CheckCircle2 : late ? AlertTriangle : status === "shipped" ? Ship : status === "loaded" ? Package : Anchor;
  const tone = status === "arrived" ? "pos" : late ? "crit" : status === "shipped" ? "info" : "neu";
  return (
    <span className={`pt-pill ${tone}`}>
      <I size={13} aria-hidden="true" />
      {SHIP_STATUS[status] ?? status}
    </span>
  );
}

/** Five short bars, one per step, filled up to the step reached. */
export function MiniTrack({ stage }: { stage: Stage }) {
  const at = STAGES.findIndex((s) => s.key === stage);
  return (
    <span className="pt-mini" aria-hidden="true">
      {STAGES.map((s, i) => (
        <i key={s.key} className={i <= at ? "on" : ""} />
      ))}
    </span>
  );
}

/** A thin bar for how far along the voyage a ship is. */
export function MiniVoyage({ pct }: { pct: number }) {
  return (
    <span className="pt-mini ship" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <i key={i} className={pct * 3 > i ? "on" : ""} />
      ))}
    </span>
  );
}

export function Chev() {
  return <ChevronRight size={16} className="pt-chev" aria-hidden="true" />;
}

export function greeting(now = new Date()) {
  // Most buyers are in East Africa, the Gulf and South Asia: greet by Nairobi time.
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Africa/Nairobi" }).format(now));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
