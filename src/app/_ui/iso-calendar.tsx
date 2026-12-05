import { addDays, daysBetween } from "@/domain/dates";

/*
 * Isometric calendar: one block per day, weeks running back to front, Monday
 * to Sunday left to right. Height and colour both follow the value, so a busy
 * week stands up off the page. Hand-built SVG, like the other charts.
 */

/** Sequential leaf ramp, light to dark; index 0 is "nothing that day". */
const RAMP = ["#E4EAE6", "#C6DDD1", "#8FB8A5", "#56907A", "#2B6A54", "#123A2F"];
const LIQUOR = "#B8651B";

/** Darken a hex colour by a factor, for the block's two side faces. */
function shade(hex: string, f: number) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${c(n >> 16)}, ${c((n >> 8) & 255)}, ${c(n & 255)})`;
}

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });

export interface CalendarDay {
  day: string;
  value: number;
  note?: string;
}

/** Monday-based index: 0 Monday … 6 Sunday. */
const dowOf = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;

export function calendarStats(days: CalendarDay[]) {
  const total = days.reduce((s, d) => s + d.value, 0);
  const busiest = days.reduce<CalendarDay | null>((b, d) => (!b || d.value > b.value ? d : b), null);
  // Working-day streak back from the latest day; Sundays neither break nor extend it.
  let streak = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    if (dowOf(days[i].day) === 6) continue;
    if (days[i].value > 0) streak++;
    else if (i === days.length - 1) continue; // today may not be packed yet
    else break;
  }
  const weeks = Math.max(1, days.length / 7);
  return { total, busiest, streak, perWeek: total / weeks };
}

export function IsoCalendar({ days, unit, unitPlural, today, label }: { days: CalendarDay[]; unit: string; unitPlural: string; today: string; label: string }) {
  if (!days.length) return null;
  const first = days[0].day;
  const start = addDays(first, -dowOf(first)); // back to the Monday
  const weeks = Math.floor(daysBetween(start, days[days.length - 1].day) / 7) + 1;
  const max = Math.max(1, ...days.map((d) => d.value));
  const dx = 15; // half-width of a cell
  const dy = dx * 0.5; // isometric: half-height of a cell
  const maxH = 44;
  const ox = 7 * dx + 4;
  const oy = maxH + 14;
  const width = (weeks + 7) * dx + 8;
  const height = oy + (weeks + 7) * dy + 26;
  const step = (v: number) => (v <= 0 ? 0 : Math.min(RAMP.length - 1, Math.ceil((v / max) * (RAMP.length - 1))));

  const cells = days
    .map((d) => {
      const w = Math.floor(daysBetween(start, d.day) / 7);
      const r = dowOf(d.day);
      // Weeks run down and to the right, weekdays down and to the left.
      const x = ox + (w - r) * dx;
      const y = oy + (w + r) * dy;
      const h = d.value > 0 ? Math.max(4, (d.value / max) * maxH) : 1.5;
      return { ...d, w, r, x, y, h };
    })
    .sort((a, b) => a.w + a.r - (b.w + b.r) || a.r - b.r);

  const k = 0.92; // gap between blocks
  const months: { x: number; y: number; text: string }[] = [];
  let lastMonth = "";
  for (let w = 0; w < weeks; w++) {
    const mon = addDays(start, w * 7);
    const m = mon.slice(0, 7);
    if (m !== lastMonth) {
      lastMonth = m;
      // Along the front-right edge, under the Sunday row.
      months.push({ x: ox + (w - 7) * dx + dx * 0.6, y: oy + (w + 7) * dy + 14, text: fmt(mon, { month: "short" }) });
    }
  }
  const s = calendarStats(days);

  return (
    <figure className="iso-cal">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label}: ${s.total} ${unitPlural} over ${weeks} weeks`} style={{ width: "100%", height: "auto", maxHeight: 360 }}>
        {cells.map((c) => {
          const top = RAMP[step(c.value)];
          const isToday = c.day === today;
          const a = dx * k;
          const b = dy * k;
          const yt = c.y - c.h;
          return (
            <g key={c.day} className="iso-block">
              <title>{`${fmt(c.day, { weekday: "short", day: "numeric", month: "short" })}: ${c.value ? `${c.value} ${c.value === 1 ? unit : unitPlural}` : `no ${unitPlural}`}${c.note ? ` (${c.note})` : ""}`}</title>
              <polygon points={`${c.x - a},${yt} ${c.x},${yt + b} ${c.x},${c.y + b} ${c.x - a},${c.y}`} fill={shade(top, 0.86)} />
              <polygon points={`${c.x},${yt + b} ${c.x + a},${yt} ${c.x + a},${c.y} ${c.x},${c.y + b}`} fill={shade(top, 0.72)} />
              <polygon
                points={`${c.x},${yt - b} ${c.x + a},${yt} ${c.x},${yt + b} ${c.x - a},${yt}`}
                fill={top}
                stroke={isToday ? LIQUOR : "none"}
                strokeWidth={isToday ? 2 : 0}
              />
            </g>
          );
        })}
        {DOW.map((d, r) => (r % 2 === 0 ? (
          <text key={d} x={ox - r * dx - dx - 4} y={oy + r * dy + 3} textAnchor="end" fontSize="10" fill="#6B7770">
            {d}
          </text>
        ) : null))}
        {months.map((m) => (
          <text key={`${m.text}-${m.x}`} x={m.x} y={m.y} fontSize="10.5" fill="#4A5650">
            {m.text}
          </text>
        ))}
      </svg>
      <figcaption className="iso-cal-foot">
        <div className="stats">
          <div className="stat">
            <div className="l">Packed</div>
            <div className="v">{s.total}</div>
            <div className="s">{unitPlural}, {weeks} weeks</div>
          </div>
          <div className="stat">
            <div className="l">A week, on average</div>
            <div className="v">{s.perWeek.toFixed(1)}</div>
          </div>
          <div className="stat">
            <div className="l">Busiest day</div>
            <div className="v">{s.busiest?.value ?? 0}</div>
            <div className="s">{s.busiest && s.busiest.value ? fmt(s.busiest.day, { day: "numeric", month: "short" }) : "None yet"}</div>
          </div>
          <div className="stat">
            <div className="l">Working-day streak</div>
            <div className="v">{s.streak}</div>
            <div className="s">days in a row with a {unit} packed</div>
          </div>
        </div>
        <div className="iso-legend" aria-hidden="true">
          <span>Fewer</span>
          {RAMP.map((c) => (
            <i key={c} style={{ background: c }} />
          ))}
          <span>More</span>
          <span className="today-key">
            <i style={{ background: RAMP[0], outline: `2px solid ${LIQUOR}`, outlineOffset: -2 }} /> Today
          </span>
        </div>
        <details className="small">
          <summary>Show as a table</summary>
          <WeekTable days={days} start={start} weeks={weeks} />
        </details>
      </figcaption>
    </figure>
  );
}

function WeekTable({ days, start, weeks }: { days: CalendarDay[]; start: string; weeks: number }) {
  const rows = [];
  for (let w = weeks - 1; w >= 0; w--) {
    const from = addDays(start, w * 7);
    const inWeek = days.filter((d) => d.day >= from && d.day <= addDays(from, 6));
    rows.push({ from, values: DOW.map((_, r) => inWeek.find((d) => dowOf(d.day) === r)?.value ?? null), total: inWeek.reduce((s, d) => s + d.value, 0) });
  }
  return (
    <div className="table-wrap" style={{ maxHeight: 280, overflow: "auto", marginTop: 8 }}>
      <table>
        <thead>
          <tr>
            <th>Week of</th>
            {DOW.map((d) => (
              <th key={d} className="n">
                {d}
              </th>
            ))}
            <th className="n">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.from}>
              <td className="nowrap">{fmt(r.from, { day: "numeric", month: "short" })}</td>
              {r.values.map((v, i) => (
                <td key={i} className="n muted">
                  {v === null ? "" : v || "·"}
                </td>
              ))}
              <td className="n">
                <b>{r.total}</b>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
