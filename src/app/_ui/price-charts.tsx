import type { EventKind, MarketEvent, PricePoint } from "@/domain/tea-prices";
import { num, shortDate, usd } from "./ui";

/*
 * The buyer's price charts. Four years in one line with the sample events
 * marked on it, then the same weeks laid over each other by year: older years
 * in warm greys, last year in gold, this year in leaf, each named at its end.
 */

export const YEAR_COLORS = ["#DDD5CA", "#A99886", "#766453", "#C49A52", "#3F6E31"];
export const EVENT_COLORS: Record<EventKind, string> = { weather: "#1C70A8", demand: "#B57A12", shipping: "#9A3A16" };
export const EVENT_LABEL: Record<EventKind, string> = { weather: "Weather", demand: "Demand", shipping: "Shipping" };

const RULE = "#E4DDD2";
const LEAF = "#3F6E31";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function niceStep(raw: number) {
  const r = raw || 1;
  const mag = 10 ** Math.floor(Math.log10(r));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= r) ?? r;
}

function yScale(vals: number[], top: number, bottom: number) {
  const step = niceStep((Math.max(...vals) - Math.min(...vals)) / 4);
  const lo = Math.floor(Math.min(...vals) / step) * step;
  const hi = Math.ceil(Math.max(...vals) / step) * step;
  const ticks: number[] = [];
  for (let t = lo; t <= hi + 1e-9; t += step) ticks.push(Number(t.toFixed(4)));
  return { ticks, y: (v: number) => top + ((hi - v) / (hi - lo || 1)) * (bottom - top) };
}

/** Weekly prices over four years, with numbered sample events. */
export function PriceHistory({ points, events, height = 280 }: { points: PricePoint[]; events: MarketEvent[]; height?: number }) {
  if (!points.length) return null;
  const W = 1000;
  const pad = { l: 48, r: 60, t: 30, b: 26 };
  const t0 = Date.parse(points[0].date);
  const t1 = Date.parse(points.at(-1)!.date);
  const x = (d: string) => pad.l + ((Date.parse(d) - t0) / (t1 - t0 || 1)) * (W - pad.l - pad.r);
  const { ticks, y } = yScale(
    points.map((p) => p.pricePerKg),
    pad.t,
    height - pad.b,
  );
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p.pricePerKg).toFixed(1)}`).join(" ");
  const years = [...new Set(points.map((p) => p.date.slice(0, 4)))].slice(1);
  const last = points.at(-1)!;
  const band = (W - pad.l - pad.r) / points.length;
  return (
    <svg className="chart price-chart" viewBox={`0 0 ${W} ${height}`} role="img" aria-label={`Weekly auction price, ${shortDate(points[0].date)} to ${shortDate(last.date)}, latest ${usd(last.pricePerKg, 2)} a kg`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={RULE} />
          <text x={pad.l - 6} y={y(t) + 4} textAnchor="end">
            ${num(t, 2)}
          </text>
        </g>
      ))}
      {years.map((yr) => (
        <g key={yr}>
          <line x1={x(`${yr}-01-01`)} x2={x(`${yr}-01-01`)} y1={pad.t} y2={height - pad.b} stroke={RULE} />
          <text x={x(`${yr}-01-01`) + 4} y={height - 8}>
            {yr}
          </text>
        </g>
      ))}
      {events.map((e, i) => (
        <g key={e.date} className="ev">
          <line x1={x(e.date)} x2={x(e.date)} y1={pad.t - 6} y2={height - pad.b} stroke={EVENT_COLORS[e.kind]} strokeWidth={1.2} strokeDasharray="3 3" />
          <circle cx={x(e.date)} cy={pad.t - 14} r={9} fill={EVENT_COLORS[e.kind]} />
          <text x={x(e.date)} y={pad.t - 10} textAnchor="middle" className="ev-n">
            {i + 1}
          </text>
          <title>{`${i + 1}. ${shortDate(e.date)}: ${e.title} (sample ${EVENT_LABEL[e.kind].toLowerCase()} event, about ${e.effectPct > 0 ? "+" : ""}${e.effectPct}% on prices)`}</title>
        </g>
      ))}
      <path d={d} fill="none" stroke={LEAF} strokeWidth={2} strokeLinejoin="round" />
      <circle cx={x(last.date)} cy={y(last.pricePerKg)} r={4.5} fill={LEAF} stroke="#fff" strokeWidth={2} />
      <text x={x(last.date) + 8} y={y(last.pricePerKg) + 4} className="val">
        {usd(last.pricePerKg, 2)}
      </text>
      {points.map((p) => (
        <rect key={p.date} x={x(p.date) - band / 2} y={pad.t} width={band} height={height - pad.t - pad.b} fill="transparent">
          <title>{`Sale of ${shortDate(p.date)}: ${usd(p.pricePerKg, 2)} a kg`}</title>
        </rect>
      ))}
    </svg>
  );
}

/** One line per year over the same 52 weeks, so a buyer can see where in the season prices usually sit. */
export function YearOverlay({ years, height = 300 }: { years: { year: number; points: { week: number; date: string; pricePerKg: number }[] }[]; height?: number }) {
  if (!years.length) return null;
  const W = 1000;
  const pad = { l: 48, r: 56, t: 12, b: 26 };
  const x = (w: number) => pad.l + ((w - 1) / 52) * (W - pad.l - pad.r);
  const { ticks, y } = yScale(
    years.flatMap((yr) => yr.points.map((p) => p.pricePerKg)),
    pad.t,
    height - pad.b,
  );
  const colors = YEAR_COLORS.slice(-years.length);
  // Labels at the line ends, nudged apart so they don't overlap.
  const ends = years
    .map((yr, i) => ({ year: yr.year, i, x: x(yr.points.at(-1)!.week), y: y(yr.points.at(-1)!.pricePerKg) }))
    .sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;
  return (
    <figure style={{ margin: 0 }}>
      <svg className="chart price-chart" viewBox={`0 0 ${W} ${height}`} role="img" aria-label={`Weekly price by year, ${years[0].year} to ${years.at(-1)!.year}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={RULE} />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end">
              ${num(t, 2)}
            </text>
          </g>
        ))}
        {MONTHS.map((m, i) => (
          <text key={m} x={x(1 + (i * 52) / 12) + 2} y={height - 8}>
            {m}
          </text>
        ))}
        {years.map((yr, i) => (
          <path
            key={yr.year}
            d={yr.points.map((p, k) => `${k ? "L" : "M"}${x(p.week).toFixed(1)},${y(p.pricePerKg).toFixed(1)}`).join(" ")}
            fill="none"
            stroke={colors[i]}
            strokeWidth={i === years.length - 1 ? 2.5 : 1.75}
            strokeLinejoin="round"
          >
            <title>{`${yr.year}`}</title>
          </path>
        ))}
        {ends.map((e) => (
          <text key={e.year} x={W - pad.r + 6} y={e.y + 4} className={e.i === years.length - 1 ? "val" : "lbl"}>
            {e.year}
          </text>
        ))}
      </svg>
      <figcaption className="legend">
        {years.map((yr, i) => (
          <span key={yr.year}>
            <i style={{ background: colors[i] }} />
            {yr.year}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
