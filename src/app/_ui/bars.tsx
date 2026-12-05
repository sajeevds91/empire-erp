import { num } from "./ui";

/** Horizontal bars for one measure. Every bar carries its value, so nothing depends on hover or colour. */
export function Bars({ rows, unit = "", empty = "Nothing to show yet.", format = (n: number) => num(n) }: { rows: { label: string; value: number; sub?: string }[]; unit?: string; empty?: string; format?: (n: number) => string }) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  if (max <= 0) return <p className="muted">{empty}</p>;
  return (
    <div className="bars" role="list">
      {rows.map((r) => (
        <div className="row" role="listitem" key={r.label} title={`${r.label}: ${format(r.value)}${unit}`}>
          <span className="name">{r.label}</span>
          <span className="track">
            <span className="fill" style={{ width: `${(Math.max(0, r.value) / max) * 100}%` }} />
          </span>
          <span className="val">
            {format(r.value)}
            {unit}
            {r.sub && <span className="sub">{r.sub}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

export type GapRow = { key: string; label: string; kenya?: number; benchmark?: number; worse: boolean };

/**
 * Kenya against Empire Teas, one row per ratio, on a single percentage axis.
 * Only percentage ratios belong here; other units stay in the table.
 */
export function GapChart({ rows }: { rows: GapRow[] }) {
  const both = rows.filter((r) => r.kenya !== undefined && r.benchmark !== undefined) as (GapRow & { kenya: number; benchmark: number })[];
  if (both.length === 0) return null;
  const vals = both.flatMap((r) => [r.kenya, r.benchmark]);
  const lo = Math.min(0, ...vals);
  const hi = Math.max(0, ...vals);
  const span = hi - lo || 1;
  // Keep dots off the very edge of the plot.
  const x = (v: number) => 3 + ((v - lo) / span) * 94;
  return (
    <>
      <ul className="legend">
        <li>
          <i className="k" />
          Kenya
        </li>
        <li>
          <i className="b" />
          Empire Teas
        </li>
      </ul>
      <div className="dumb" role="list">
        {both.map((r) => {
          const a = x(Math.min(r.kenya, r.benchmark));
          const b = x(Math.max(r.kenya, r.benchmark));
          return (
            <div className="row" role="listitem" key={r.key}>
              <span className="name">{r.label}</span>
              <span className="plot" title={`${r.label}: Kenya ${num(r.kenya, 1)}%, Empire Teas ${num(r.benchmark, 1)}%`}>
                <span className="zero" style={{ left: `${x(0)}%` }} />
                <span className={`link ${r.worse ? "behind" : ""}`} style={{ left: `${a}%`, width: `${b - a}%` }} />
                <span className="dot b" style={{ left: `${x(r.benchmark)}%` }} />
                <span className="dot k" style={{ left: `${x(r.kenya)}%` }} />
              </span>
              <span className="nums">
                {num(r.kenya, 1)}% against {num(r.benchmark, 1)}% {r.worse && <span className="badge bad">Behind</span>}
              </span>
            </div>
          );
        })}
        <div className="axis" aria-hidden>
          {lo < 0 && <span style={{ left: `${x(lo)}%` }}>{num(lo, 0)}%</span>}
          <span style={{ left: `${x(0)}%` }}>0%</span>
          {hi > 0 && <span style={{ left: `${x(hi)}%` }}>{num(hi, 0)}%</span>}
        </div>
      </div>
    </>
  );
}
