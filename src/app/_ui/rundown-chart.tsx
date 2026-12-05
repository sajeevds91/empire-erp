import type { RunDownMonth } from "@/domain/stock-rundown";
import { tonnes } from "./ui";

/*
 * Tea in the buyer's warehouse at the end of each month: six months back from
 * what they received and used, six ahead from what is at sea and their
 * monthly use. Past months solid, the forecast pale, today marked; the order-by
 * month is the one copper mark.
 */

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const label = (m: string) => MON[Number(m.slice(5, 7)) - 1] + (m.endsWith("-01") ? ` ${m.slice(2, 4)}` : "");

export function RunDownChart({ months, today, reorderBy, runOutOn }: { months: RunDownMonth[]; today: string; reorderBy: string | null; runOutOn: string | null }) {
  const w = 640;
  const h = 230;
  const left = 46;
  const top = 26;
  const base = h - 26;
  const max = Math.max(1, ...months.map((m) => Math.max(m.closingKg, m.openingKg + m.receivedKg)));
  const nice = Math.pow(10, Math.floor(Math.log10(max)));
  const yMax = Math.ceil(max / nice) * nice;
  const band = (w - left) / months.length;
  const bw = Math.min(30, band * 0.6);
  const yy = (kg: number) => base - (kg / yMax) * (base - top);
  const nowM = today.slice(0, 7);
  const orderM = reorderBy?.slice(0, 7);
  const outM = runOutOn?.slice(0, 7);
  const ticks = [0, yMax / 2, yMax];
  const nowI = months.findIndex((m) => m.month === nowM);
  return (
    <svg className="chart rundown" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Tea in stock at each month end. ${months.map((m) => `${label(m.month)} ${tonnes(m.closingKg)}`).join(", ")}`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={left} x2={w} y1={yy(t)} y2={yy(t)} className={t === 0 ? "axis" : "grid"} />
          <text x={left - 6} y={yy(t) + 4} textAnchor="end" className="tick">
            {t === 0 ? "0" : t >= 10_000 ? `${Math.round(t / 1000).toLocaleString("en-US")} t` : tonnes(t)}
          </text>
        </g>
      ))}
      {nowI >= 0 && (
        <g className="now">
          <line x1={left + band * nowI + band / 2} x2={left + band * nowI + band / 2} y1={top - 14} y2={base} />
          <text x={left + band * nowI + band / 2} y={top - 17} textAnchor="middle">
            Today
          </text>
        </g>
      )}
      {months.map((m, i) => {
        const cx = left + band * i + band / 2;
        const past = m.month < nowM;
        const isOrder = m.month === orderM;
        const y0 = yy(m.closingKg);
        return (
          <g key={m.month} className={`rd-bar${past ? " past" : m.month === nowM ? " now-bar" : " future"}${isOrder ? " order" : ""}`}>
            <rect x={cx - bw / 2} y={y0} width={bw} height={Math.max(0, base - y0)} rx={4}>
              <title>{`${label(m.month)}: ${tonnes(m.closingKg)} at month end. In ${tonnes(m.receivedKg)}, used ${tonnes(m.usedKg)}.${isOrder ? " Order by this month." : ""}${m.month === outM ? " Runs out this month." : ""}`}</title>
            </rect>
            {(isOrder || m.month === outM) && (
              <text x={cx} y={Math.min(y0, base) - 6} textAnchor="middle" className={isOrder ? "flag order" : "flag"}>
                {isOrder ? "Order by" : "Runs out"}
              </text>
            )}
            <text x={cx} y={h - 8} textAnchor="middle" className="tick">
              {label(m.month)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
