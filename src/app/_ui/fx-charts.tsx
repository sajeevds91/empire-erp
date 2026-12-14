import { num, shortDate, usd } from "./ui";

/*
 * Charts for the Capital and FX view. Needs are a copper ramp and what we have
 * is a leaf ramp, so the two bars read as two groups; every segment is also
 * named with its value in the legend, and the page carries a table of the same figures.
 */

export const NEED_COLORS = ["#5E3220", "#94622A", "#C49A52", "#E8D29C", "#8A6A24"];
export const HAVE_COLORS = ["#3F6E31", "#7FA86A", "#BCD9AA"];

const RULE = "#E4DDD2";
const INK3 = "#76675D";
const LEAF = "#3F6E31";
const BAD = "#B3261E";

type Part = { label: string; value: number; color: string };

function compactUsd(v: number) {
  const a = Math.abs(v);
  const s = a >= 1_000_000 ? `${num(a / 1_000_000, 1)}m` : a >= 1000 ? `${num(a / 1000)}k` : num(a);
  return `${v < 0 ? "-" : ""}$${s}`;
}

/** Needed against available over the period, on one scale, so the gap (or the shortfall) is the length you see. */
export function CapitalBars({ need, have, days }: { need: Part[]; have: Part[]; days: number }) {
  const W = 1000;
  const label = 100;
  const barH = 32;
  const totalNeed = need.reduce((s, p) => s + p.value, 0);
  const totalHave = have.reduce((s, p) => s + p.value, 0);
  const max = Math.max(1, totalNeed, totalHave);
  const x = (v: number) => label + (v / max) * (W - label - 70);
  const rows = [
    { key: "need", title: "To pay out", parts: need, total: totalNeed, y: 8 },
    { key: "have", title: "Available", parts: have, total: totalHave, y: 8 + barH + 18 },
  ];
  const H = rows[1].y + barH + 8;
  const short = totalNeed > totalHave;
  return (
    <figure style={{ margin: 0 }}>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Next ${days} days: ${usd(totalNeed)} to pay out against ${usd(totalHave)} available`}>
        {rows.map((r) => {
          let at = 0;
          return (
            <g key={r.key}>
              <text x={0} y={r.y + barH / 2 + 4} className="lbl">
                {r.title}
              </text>
              {r.parts.map((p) => {
                const x0 = x(at);
                at += p.value;
                const wd = Math.max(0, x(at) - x0 - 2);
                return (
                  <rect key={p.label} x={x0} y={r.y} width={wd} height={barH} rx={4} fill={p.color}>
                    <title>{`${r.title}, ${p.label}: ${usd(p.value)}`}</title>
                  </rect>
                );
              })}
              <text x={x(r.total) + 6} y={r.y + barH / 2 + 4} className="val">
                {compactUsd(r.total)}
              </text>
            </g>
          );
        })}
        <line x1={x(totalNeed)} x2={x(totalNeed)} y1={4} y2={H - 4} stroke={short ? BAD : INK3} strokeWidth={1.5} strokeDasharray="4 3" />
      </svg>
      <div className="cap-legend">
        <div className="legend">
          {need.map((p) => (
            <span key={p.label}>
              <i style={{ background: p.color }} />
              {p.label} <b className="num">{usd(p.value)}</b>
            </span>
          ))}
        </div>
        <div className="legend">
          {have.map((p) => (
            <span key={p.label}>
              <i style={{ background: p.color }} />
              {p.label} <b className="num">{usd(p.value)}</b>
            </span>
          ))}
        </div>
      </div>
    </figure>
  );
}

export type RatePoint = { date: string; rate: number };

/** Weekly rate line with a light grid, the latest rate called out, and a hover target on every week. */
export function RateLine({ points, label, dp = 2, height = 240 }: { points: RatePoint[]; label: string; dp?: number; height?: number }) {
  if (!points.length) return null;
  const W = 640;
  const pad = { l: 44, r: 64, t: 12, b: 24 };
  const vals = points.map((p) => p.rate);
  const lo0 = Math.min(...vals);
  const hi0 = Math.max(...vals);
  const step = niceStep((hi0 - lo0) / 4);
  const lo = Math.floor(lo0 / step) * step;
  const hi = Math.ceil(hi0 / step) * step;
  const ticks: number[] = [];
  for (let t = lo; t <= hi + 1e-9; t += step) ticks.push(Number(t.toFixed(6)));
  const x = (i: number) => pad.l + (i * (W - pad.l - pad.r)) / Math.max(1, points.length - 1);
  const y = (v: number) => pad.t + ((hi - v) / (hi - lo || 1)) * (height - pad.t - pad.b);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.rate).toFixed(1)}`).join(" ");
  const last = points.at(-1)!;
  const years = points.map((p, i) => ({ i, y: p.date.slice(0, 4) })).filter((p, k, a) => k === 0 || a[k - 1].y !== p.y);
  const band = (W - pad.l - pad.r) / points.length;
  return (
    <svg className="chart rate-line" viewBox={`0 0 ${W} ${height}`} role="img" aria-label={`${label}, weekly, ${shortDate(points[0].date)} to ${shortDate(last.date)}; latest ${num(last.rate, dp)}`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={RULE} />
          <text x={pad.l - 6} y={y(t) + 4} textAnchor="end">
            {num(t, step < 1 ? 2 : 0)}
          </text>
        </g>
      ))}
      {years.slice(1).map((p) => (
        <g key={p.y}>
          <line x1={x(p.i)} x2={x(p.i)} y1={pad.t} y2={height - pad.b} stroke={RULE} />
          <text x={x(p.i) + 4} y={height - 8}>
            {p.y}
          </text>
        </g>
      ))}
      <path d={d} fill="none" stroke={LEAF} strokeWidth={2} strokeLinejoin="round" />
      <circle cx={x(points.length - 1)} cy={y(last.rate)} r={4.5} fill={LEAF} stroke="#fff" strokeWidth={2} />
      <text x={x(points.length - 1) + 8} y={y(last.rate) + 4} className="val">
        {num(last.rate, dp)}
      </text>
      {points.map((p, i) => (
        <rect key={p.date} x={x(i) - band / 2} y={pad.t} width={band} height={height - pad.t - pad.b} fill="transparent">
          <title>{`Week of ${shortDate(p.date)}: ${num(p.rate, dp)}`}</title>
        </rect>
      ))}
    </svg>
  );
}

/** A small trend line for a context tile. */
export function Spark({ points, width = 160, height = 36 }: { points: RatePoint[]; width?: number; height?: number }) {
  const vals = points.map((p) => p.rate);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const x = (i: number) => 2 + (i * (width - 8)) / Math.max(1, points.length - 1);
  const y = (v: number) => 3 + ((hi - v) / (hi - lo || 1)) * (height - 6);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.rate).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true" className="spark">
      <path d={d} fill="none" stroke={LEAF} strokeWidth={1.5} />
      <circle cx={x(points.length - 1)} cy={y(vals.at(-1)!)} r={2.5} fill={LEAF} />
    </svg>
  );
}

function niceStep(raw: number) {
  const r = raw || 1;
  const mag = 10 ** Math.floor(Math.log10(r));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= r) ?? r;
}
