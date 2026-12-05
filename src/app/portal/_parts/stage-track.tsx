import { STAGES, type Stage } from "@/domain/order-progress";

/** Five steps from planned to loaded; the steps done are filled, the current one is marked. */
export function StageTrack({ stage, label }: { stage: Stage; label: string }) {
  const at = STAGES.findIndex((s) => s.key === stage);
  return (
    <ol className="stage-track" aria-label={`${label}: ${STAGES[at].label}`}>
      {STAGES.map((s, i) => (
        <li key={s.key} className={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
          <i aria-hidden="true" />
          <span>{s.label}</span>
        </li>
      ))}
    </ol>
  );
}
