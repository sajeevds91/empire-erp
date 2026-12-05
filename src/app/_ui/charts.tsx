import Link from "next/link";
import { addDays, daysBetween, shortDate } from "@/domain/dates";
import { num, tonnes, usd } from "./ui";

/* All charts are hand-built SVG. Colours follow design-system.md: leaf for
 * the series, liquor for the one highlight, status colours only for state. */
const C = {
  leaf: "#3F6E31",
  leafSoft: "#A9C79A",
  leafPale: "#E2EBDA",
  liquor: "#8A6A24",
  liquorSoft: "#DCC089",
  rule: "#E4DDD2",
  ink3: "#76675D",
  bad: "#B3261E",
  grey: "#C7BCB0",
};

/* ---------- kilo-flow band ---------- */

export interface FlowStageView {
  key: string;
  label: string;
  kg: number;
  note: string;
  href?: string;
}

/** The dashboard hero: this month's tea moving left to right, with a copper ribbon whose thickness follows the kilos. */
export function KiloFlow({ stages, title, sub }: { stages: FlowStageView[]; title: string; sub?: string }) {
  const max = Math.max(1, ...stages.map((s) => s.kg));
  const w = 1000;
  const step = w / stages.length;
  const thick = (kg: number) => 2 + (kg / max) * 16;
  return (
    <section className="flow" aria-label={title}>
      <div className="flow-head">
        <h2>{title}</h2>
        {sub && <span>{sub}</span>}
      </div>
      <svg className="ribbon" viewBox={`0 0 ${w} 26`} preserveAspectRatio="none" aria-hidden="true">
        {stages.map((s, i) => {
          if (i === stages.length - 1) return null;
          const a = thick(s.kg);
          const b = thick(stages[i + 1].kg);
          const x0 = i * step + 6;
          const x1 = (i + 1) * step - 6;
          return <path key={s.key} d={`M${x0},${13 - a / 2} L${x1},${13 - b / 2} L${x1},${13 + b / 2} L${x0},${13 + a / 2} Z`} fill={C.liquor} opacity={0.35 + 0.65 * (s.kg / max)} />;
        })}
        {stages.map((s, i) => (
          <circle key={s.key} cx={i * step + 3} cy={13} r={5} fill="#EAD7AE" />
        ))}
      </svg>
      <div className="flow-stages">
        {stages.map((s) => (
          <div className="flow-stage" key={s.key}>
            <div className="k">
              {s.kg >= 10_000 ? num(s.kg / 1000, 1) : num(s.kg)}
              <small>{s.kg >= 10_000 ? "t" : "kg"}</small>
            </div>
            <div className="t">{s.href ? <Link href={s.href}>{s.label}</Link> : s.label}</div>
            <div className="note">{s.note}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ---------- 8-week cash flow ---------- */

export interface CashWeekView {
  weekOf: string;
  inflow: number;
  outflow: number;
  net: number;
  closing: number;
}

/** In above the line in leaf, out below in liquor, running balance as a line. One axis, USD. */
export function CashFlowChart({ weeks, height = 220 }: { weeks: CashWeekView[]; height?: number }) {
  const w = 640;
  const pad = { l: 52, r: 8, t: 10, b: 26 };
  const vals = weeks.flatMap((x) => [x.inflow, -x.outflow, x.closing]);
  const hi = Math.max(1, ...vals);
  const lo = Math.min(0, ...vals);
  const y = (v: number) => pad.t + ((hi - v) / (hi - lo)) * (height - pad.t - pad.b);
  const band = (w - pad.l - pad.r) / weeks.length;
  const bw = Math.min(28, band * 0.36);
  const ticks = niceTicks(lo, hi, 4);
  const line = weeks.map((x, i) => `${i ? "L" : "M"}${pad.l + band * i + band / 2},${y(x.closing)}`).join(" ");
  return (
    <figure style={{ margin: 0 }}>
      <svg className="chart" viewBox={`0 0 ${w} ${height}`} role="img" aria-label="Cash in and out by week for the next eight weeks, in US dollars">
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? C.ink3 : C.rule} strokeWidth={t === 0 ? 1 : 1} />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end">
              {compactUsd(t)}
            </text>
          </g>
        ))}
        {weeks.map((x, i) => {
          const cx = pad.l + band * i + band / 2;
          return (
            <g key={x.weekOf}>
              <rect x={cx - bw - 1} y={y(x.inflow)} width={bw} height={Math.max(0, y(0) - y(x.inflow))} rx={3} fill={C.leaf}>
                <title>{`Week of ${shortDate(x.weekOf)}: in ${usd(x.inflow)}`}</title>
              </rect>
              <rect x={cx + 1} y={y(0)} width={bw} height={Math.max(0, y(-x.outflow) - y(0))} rx={3} fill={C.liquor}>
                <title>{`Week of ${shortDate(x.weekOf)}: out ${usd(x.outflow)}`}</title>
              </rect>
              <text x={cx} y={height - 8} textAnchor="middle">
                {shortDate(x.weekOf)}
              </text>
            </g>
          );
        })}
        <path d={line} fill="none" stroke={C.leafSoft} strokeWidth={2} strokeDasharray="5 4" />
        {weeks.map((x, i) => (
          <circle key={x.weekOf} cx={pad.l + band * i + band / 2} cy={y(x.closing)} r={4} fill="#fff" stroke={C.leaf} strokeWidth={2}>
            <title>{`Running balance after week of ${shortDate(x.weekOf)}: ${usd(x.closing)}`}</title>
          </circle>
        ))}
      </svg>
      <figcaption className="legend">
        <span><i style={{ background: C.leaf }} />Money in</span>
        <span><i style={{ background: C.liquor }} />Money out</span>
        <span><i style={{ background: "#fff", border: `2px solid ${C.leaf}`, borderRadius: "50%" }} />Running balance from today</span>
      </figcaption>
    </figure>
  );
}

function compactUsd(v: number) {
  const a = Math.abs(v);
  const s = a >= 1_000_000 ? `${num(a / 1_000_000, 1)}m` : a >= 1000 ? `${num(a / 1000)}k` : num(a);
  return `${v < 0 ? "-" : ""}$${s}`;
}

function niceTicks(lo: number, hi: number, n: number) {
  const span = hi - lo || 1;
  const raw = span / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) out.push(Math.round(t));
  if (!out.includes(0) && lo <= 0 && hi >= 0) out.push(0);
  return out;
}

/* ---------- one stacked bar (ageing, stock age) ---------- */

export function StackBar({ parts, format = usd }: { parts: { label: string; value: number; color: string }[]; format?: (n: number) => string }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (total <= 0) return <p className="muted small">Nothing to show.</p>;
  let x = 0;
  return (
    <div>
      <svg className="chart" viewBox="0 0 600 22" preserveAspectRatio="none" role="img" aria-label={parts.map((p) => `${p.label} ${format(p.value)}`).join(", ")} style={{ height: 22 }}>
        {parts.map((p) => {
          const wd = (p.value / total) * 600;
          const r = (
            <rect key={p.label} x={x} y={0} width={Math.max(0, wd - 2)} height={22} rx={4} fill={p.color}>
              <title>{`${p.label}: ${format(p.value)}`}</title>
            </rect>
          );
          x += wd;
          return r;
        })}
      </svg>
      <div className="legend">
        {parts.map((p) => (
          <span key={p.label}>
            <i style={{ background: p.color }} />
            {p.label} <b className="num">{format(p.value)}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Ageing buckets on a light-to-dark copper ramp; current in leaf. */
export const AGE_COLORS = ["#3F6E31", "#E8D29C", "#C49A52", "#94622A", "#5E3220"];

/* ---------- small vertical bars (pipeline, load by day) ---------- */

export function MiniBars({ data, format = num, height = 120, highlight }: { data: { label: string; value: number; note?: string }[]; format?: (n: number) => string; height?: number; highlight?: string }) {
  const w = 600;
  const max = Math.max(1, ...data.map((d) => d.value));
  const band = w / data.length;
  const bw = Math.min(48, band * 0.62);
  const top = 18;
  const base = height - 22;
  return (
    <svg className="chart" viewBox={`0 0 ${w} ${height}`} role="img" aria-label={data.map((d) => `${d.label} ${format(d.value)}`).join(", ")}>
      <line x1={0} x2={w} y1={base} y2={base} stroke={C.rule} />
      {data.map((d, i) => {
        const h = (d.value / max) * (base - top);
        const cx = band * i + band / 2;
        return (
          <g key={d.label}>
            <rect x={cx - bw / 2} y={base - h} width={bw} height={Math.max(h, d.value > 0 ? 2 : 0)} rx={4} fill={d.label === highlight ? C.liquor : C.leaf}>
              <title>{`${d.label}: ${format(d.value)}${d.note ? ` (${d.note})` : ""}`}</title>
            </rect>
            {d.value > 0 && (
              <text className="val" x={cx} y={base - h - 5} textAnchor="middle">
                {format(d.value)}
              </text>
            )}
            <text x={cx} y={height - 6} textAnchor="middle">
              {d.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/* ---------- production Gantt ---------- */

export interface GanttJob {
  id: number;
  label: string;
  title: string;
  status: string;
  blocked: boolean;
  late: boolean;
  startDay: string | null;
  startHour: number;
  finishDay: string | null;
  finishHour: number;
  cutoffOn: string;
}
export interface GanttRow {
  id: number;
  name: string;
  sub: string;
  hoursPerDay: number;
  downtime: { startsOn: string; endsOn: string; hoursPerDay: number; reason: string; notes?: string | null }[];
  jobs: GanttJob[];
}

const JOB_FILL: Record<string, string> = { planned: C.leafPale, released: C.leafSoft, running: C.liquor, done: C.grey };
const JOB_TEXT: Record<string, string> = { planned: "#432717", released: "#432717", running: "#fff", done: "#432717" };

/** Machines down the side, days across, shop orders as bars. Downtime is hatched; today is a copper line. */
export function Gantt({ rows, from, days }: { rows: GanttRow[]; from: string; days: number }) {
  const left = 170;
  const dayW = 54;
  const rowH = 58;
  const head = 34;
  const w = left + dayW * days + 8;
  const h = head + rowH * rows.length + 4;
  const xOf = (day: string, hour: number, hpd: number) => left + (daysBetween(from, day) + Math.min(1, hour / hpd)) * dayW;
  return (
    <div className="gantt">
      <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} role="img" aria-label={`Production plan for ${rows.length} machines over ${days} days from ${shortDate(from)}`}>
        <defs>
          <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="#EFEBE5" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="#A89A8E" strokeWidth="2" />
          </pattern>
          <pattern id="hatch-bad" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="#F7DEDB" />
            <line x1="0" y1="0" x2="0" y2="6" stroke={C.bad} strokeWidth="2" />
          </pattern>
        </defs>
        {Array.from({ length: days }, (_, i) => {
          const d = addDays(from, i);
          const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
          return (
            <g key={d}>
              {dow === 0 && <rect className="weekend" x={left + i * dayW} y={head - 6} width={dayW} height={h - head + 6} />}
              <line x1={left + i * dayW} x2={left + i * dayW} y1={head - 6} y2={h} stroke={C.rule} />
              <text className="day-lbl" x={left + i * dayW + 4} y={14}>
                {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"][dow]}
              </text>
              <text x={left + i * dayW + 4} y={27} style={{ fontWeight: 600 }}>
                {Number(d.slice(8))}
                {d.slice(8) === "01" || i === 0 ? ` ${shortDate(d).split(" ")[1]}` : ""}
              </text>
            </g>
          );
        })}
        {rows.map((r, ri) => {
          const y = head + ri * rowH;
          return (
            <g key={r.id}>
              <line x1={0} x2={w} y1={y} y2={y} stroke={C.rule} />
              <text className="mname" x={4} y={y + 24}>
                {r.name}
              </text>
              <text className="msub" x={4} y={y + 41}>
                {r.sub}
              </text>
              {r.downtime.map((d, i) => {
                const s = Math.max(0, daysBetween(from, d.startsOn));
                const e = Math.min(days, daysBetween(from, d.endsOn) + 1);
                if (e <= 0 || s >= days) return null;
                const frac = Math.min(1, d.hoursPerDay / r.hoursPerDay);
                const hh = (rowH - 14) * frac;
                return (
                  <rect key={i} x={left + s * dayW + 1} y={y + 7 + (rowH - 14 - hh)} width={(e - s) * dayW - 2} height={hh} fill={d.reason === "breakdown" ? "url(#hatch-bad)" : "url(#hatch)"} rx={3}>
                    <title>{`${d.reason === "breakdown" ? "Breakdown" : d.reason.replace("_", " ")}: ${shortDate(d.startsOn)} to ${shortDate(d.endsOn)}, ${d.hoursPerDay} h a day lost${d.notes ? `. ${d.notes}` : ""}`}</title>
                  </rect>
                );
              })}
              {r.jobs.map((j) => {
                if (!j.startDay || !j.finishDay) return null;
                const x0 = Math.max(left, xOf(j.startDay, j.startHour, r.hoursPerDay));
                const x1 = Math.min(w - 8, xOf(j.finishDay, j.finishHour, r.hoursPerDay));
                if (x1 <= left || x0 >= w - 8) return null;
                const bw = Math.max(6, x1 - x0 - 2);
                const cut = left + (daysBetween(from, j.cutoffOn) + 1) * dayW;
                return (
                  <g key={j.id}>
                    {cut > left && cut < w && <line x1={cut} x2={cut} y1={y + 12} y2={y + rowH - 12} stroke={j.late ? C.bad : C.ink3} strokeWidth={1.5} strokeDasharray="3 3" />}
                    <a href={`/production/${j.id}`}>
                      <rect
                        x={x0 + 1}
                        y={y + 14}
                        width={bw}
                        height={rowH - 28}
                        rx={4}
                        fill={j.blocked ? "url(#hatch-bad)" : JOB_FILL[j.status] ?? C.leafPale}
                        stroke={j.late ? C.bad : j.status === "planned" ? C.leafSoft : "none"}
                        strokeWidth={j.late ? 2 : 1}
                      >
                        <title>{j.title}</title>
                      </rect>
                      {bw > 60 && (
                        <text className="barlbl" x={x0 + 8} y={y + rowH / 2 + 4} fill={j.blocked ? C.bad : JOB_TEXT[j.status] ?? "#432717"}>
                          {j.label.length * 6.4 > bw - 12 ? j.label.slice(0, Math.max(3, Math.floor((bw - 12) / 6.4))) : j.label}
                        </text>
                      )}
                    </a>
                  </g>
                );
              })}
            </g>
          );
        })}
        <line x1={left} x2={left} y1={head - 6} y2={h} stroke={C.liquor} strokeWidth={2.5} />
      </svg>
      <div className="legend">
        <span><i style={{ background: C.leafPale, border: `1px solid ${C.leafSoft}` }} />Planned</span>
        <span><i style={{ background: C.leafSoft }} />Released</span>
        <span><i style={{ background: C.liquor }} />Running</span>
        <span><i style={{ background: "repeating-linear-gradient(45deg,#F7DEDB 0 3px,#B3261E 3px 5px)" }} />Blocked</span>
        <span><i style={{ background: "#fff", border: `2px solid ${C.bad}` }} />Late for its cut-off</span>
        <span><i style={{ background: "repeating-linear-gradient(45deg,#EFEBE5 0 3px,#A89A8E 3px 5px)" }} />Downtime</span>
        <span><i style={{ background: C.liquor, width: 3 }} />Today</span>
        <span>Dashed line: cargo cut-off</span>
      </div>
    </div>
  );
}

export { tonnes };
