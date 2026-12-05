import { shortDate } from "@/app/_ui/ui";
import type { Voyage } from "@/integrations/sailing";

function where(v: Voyage) {
  const c = v.calls;
  switch (v.leg.kind) {
    case "before":
      return `Waiting to sail from Mombasa on ${shortDate(c[0].on, true)}`;
    case "in_port":
      return v.leg.index === v.destinationIndex ? `In port at ${c[v.leg.index].port}` : `In port at ${c[v.leg.index].port} today`;
    case "sailing":
      return `At sea between ${c[v.leg.from].port} and ${c[v.leg.to].port}`;
    default:
      return `Past ${c[c.length - 1].port}`;
  }
}

/** The vessel, its voyage and its port calls, with the leg it is on now. */
export function VoyageCard({ v, today }: { v: Voyage; today: string }) {
  const nowIdx = v.leg.kind === "sailing" ? v.leg.to : v.leg.kind === "in_port" ? v.leg.index : v.leg.kind === "before" ? 0 : v.calls.length;
  return (
    <div className="voyage">
      <div className="voyage-head">
        <div>
          <b>{v.vessel ?? "Vessel to be named"}</b>
          <span className="small muted"> voyage {v.voyage}</span>
        </div>
        {v.sample && <span className="pill">Sample schedule</span>}
      </div>
      <p className="small" style={{ margin: "4px 0 10px" }}>
        {where(v)}.
      </p>
      <ol className="calls">
        {v.calls.map((c, i) => {
          const past = i < nowIdx || (v.leg.kind === "in_port" && i === nowIdx);
          const cls = [i === v.destinationIndex ? "mine" : "", past ? "past" : "", i === nowIdx && v.leg.kind === "sailing" ? "next" : ""].filter(Boolean).join(" ");
          return (
            <li key={c.port} className={cls}>
              <i aria-hidden="true" />
              <span className="port">
                {c.port}
                {i === v.destinationIndex && <span className="small muted"> your port</span>}
              </span>
              <span className="small">{i === 0 ? (past ? "Sailed" : "Sails") : past ? (c.on > today ? "Due" : "Arrived") : "Due"} {shortDate(c.on, true)}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
