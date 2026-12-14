import Link from "next/link";
import type { CellView } from "@/services/warehouse";
import { DISCREPANCY_LABEL, posLabel, type Discrepancy } from "@/domain/warehouse";
import { num } from "./ui";

/*
 * The racks, drawn two ways. From above: rows of bays with the forklift aisles
 * between them, each bay filled as high as its levels are used. From the front:
 * one row's bays and levels as the racking really stands, a pallet per cell.
 *
 * Tea standards take six fixed hues in code order. Every pallet cell also
 * carries its standard's short code, so colour is never the only cue.
 * Packaging is striped grey, packed goods dark brown, empty cells white.
 */

/** CSS variables, so each theme has its own validated steps of the same six hues (see globals.css). */
export const STD_COLORS = [1, 2, 3, 4, 5, 6].map((i) => `var(--std-${i})`);
/** Gold is light enough to need dark text. */
const DARK_TEXT = new Set([STD_COLORS[1]]);
export const OTHER_STD = "var(--std-other)";
export const PACKAGING = "var(--std-pack)";
export const PACKED = "var(--std-packed)";

export type Palette = Map<number, string>;

/** Standard id to its colour, by code order, so a standard keeps its colour whatever is on the racks. */
export function standardPalette(standards: { id: number; code: string }[]): Palette {
  const sorted = [...standards].sort((a, b) => a.code.localeCompare(b.code));
  return new Map(sorted.map((s, i) => [s.id, STD_COLORS[i] ?? OTHER_STD]));
}

/** "STD-BP1" reads as "BP1" in a cell. */
export const shortCode = (code: string | null) => (code ?? "?").replace(/^STD-/, "").slice(0, 3);

export function cellFill(c: Pick<CellView, "kind" | "standardId">, pal: Palette) {
  if (c.kind === "lot") return c.standardId ? pal.get(c.standardId) ?? OTHER_STD : OTHER_STD;
  if (c.kind === "packaging") return PACKAGING;
  if (c.kind === "packed") return PACKED;
  return null;
}

const textOn = (fill: string | null) => (!fill ? "var(--ink-3)" : fill === PACKAGING || DARK_TEXT.has(fill) ? "#2a1e17" : "#fff");

export function cellTitle(c: CellView, row: string) {
  const at = posLabel(row, c);
  if (!c.palletId) return `${at}: ${c.state === "blocked" ? `blocked${c.detail ? `, ${c.detail}` : ""}` : c.state === "reserved" ? `reserved${c.detail ? `, ${c.detail}` : ""}` : "empty"}`;
  const bits = [c.label, c.detail];
  if (c.kind !== "packaging") bits.push(`${num(c.qty)} kg`);
  else bits.push(`${num(c.qty)} units`);
  if (c.ageDays != null) bits.push(`${c.ageDays} days old`);
  if (c.qc) bits.push(`QC ${c.qc}`);
  return `${at}: ${bits.filter(Boolean).join(", ")}`;
}

function cellText(c: CellView) {
  if (c.kind === "lot") return shortCode(c.standardCode);
  if (c.kind === "packaging") return "Pkg";
  if (c.kind === "packed") return "FG";
  if (c.state === "blocked") return "×";
  if (c.state === "reserved") return "R";
  return "";
}

/** The front of one row: levels up, bays along, a cell per pallet position. */
export function Elevation({
  row,
  cells,
  pal,
  href,
  selected,
  marks,
}: {
  row: { id: number; label: string; bays: number; levels: number };
  cells: CellView[];
  pal: Palette;
  href?: (c: CellView) => string;
  selected?: string;
  marks?: Map<string, Discrepancy | null>;
}) {
  const byLevel = new Map<number, CellView[]>();
  for (const c of cells) byLevel.set(c.level, [...(byLevel.get(c.level) ?? []), c]);
  const levels = [...byLevel.keys()].sort((a, b) => b - a);
  return (
    <div className="rack" role="grid" aria-label={`Row ${row.label}, ${row.bays} bays by ${row.levels} levels`} style={{ ["--bays" as string]: row.bays }}>
      {levels.map((level) => (
        <div className="rack-level" role="row" key={level}>
          <span className="rack-lv" role="rowheader">
            {level}
          </span>
          {byLevel.get(level)!.map((c) => {
            const key = `${c.rowId}.${c.bay}.${c.level}`;
            const fill = cellFill(c, pal);
            const mark = marks?.get(key);
            const cls = ["cell", c.palletId ? "full" : c.state ?? "vacant", c.kind ?? "", c.qc && c.qc !== "passed" ? `qc-${c.qc}` : "", selected === key ? "sel" : "", mark ? "disc" : ""].filter(Boolean).join(" ");
            const title = cellTitle(c, row.label) + (mark ? `. Count: ${DISCREPANCY_LABEL[mark].toLowerCase()}` : "");
            const style = fill ? { background: fill, color: textOn(fill) } : undefined;
            const body = <span className="cell-t">{mark ? "!" : cellText(c)}</span>;
            return href ? (
              <Link key={key} role="gridcell" className={cls} style={style} href={href(c)} title={title} aria-label={title} scroll={false}>
                {body}
              </Link>
            ) : (
              <span key={key} role="gridcell" className={cls} style={style} title={title} aria-label={title}>
                {body}
              </span>
            );
          })}
        </div>
      ))}
      <div className="rack-level rack-bays" aria-hidden>
        <span className="rack-lv" />
        {Array.from({ length: row.bays }, (_, i) => (
          <span key={i} className="rack-bay">
            {(i + 1) % 5 === 0 || i === 0 ? i + 1 : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

/** From above: each row a strip of bays, filled as high as their levels are used, with the forklift aisles between. */
export function FloorPlan({
  rows,
  pal,
  rowHref,
}: {
  rows: { row: { id: number; label: string; bays: number; levels: number }; cells: CellView[]; used: number; total: number; usagePct: number }[];
  pal: Palette;
  rowHref: (label: string) => string;
}) {
  const W = 1000;
  const padL = 64;
  const padR = 78;
  const stripH = 34;
  const aisleH = 30;
  const maxBays = Math.max(1, ...rows.map((r) => r.row.bays));
  const bayW = (W - padL - padR) / maxBays;
  const H = aisleH + rows.length * (stripH + aisleH) + 18;
  const yOf = (i: number) => aisleH + i * (stripH + aisleH);
  return (
    <svg className="floor" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Floor plan from above: ${rows.map((r) => `row ${r.row.label} ${num(r.usagePct, 0)}% full`).join(", ")}`}>
      <rect x={padL - 14} y={4} width={W - padL - padR + 28} height={H - 22} rx={6} className="floor-wall" />
      {Array.from({ length: rows.length + 1 }, (_, i) => {
        const y = i === 0 ? aisleH / 2 + 2 : yOf(i - 1) + stripH + aisleH / 2;
        return (
          <g key={`a${i}`} className="aisle">
            <line x1={padL} x2={W - padR} y1={y} y2={y} />
            <text x={W - padR - 4} y={y - 4} textAnchor="end">
              Forklift aisle
            </text>
          </g>
        );
      })}
      {rows.map((r, i) => {
        const y = yOf(i);
        const byBay = new Map<number, CellView[]>();
        for (const c of r.cells) byBay.set(c.bay, [...(byBay.get(c.bay) ?? []), c]);
        return (
          <a key={r.row.id} href={rowHref(r.row.label)} className="strip">
            <title>{`Row ${r.row.label}: ${r.used} of ${r.total} positions used. Open its rack view.`}</title>
            <text x={padL - 22} y={y + stripH / 2 + 6} textAnchor="end" className="strip-l">
              {r.row.label}
            </text>
            {Array.from({ length: r.row.bays }, (_, b) => {
              const bay = b + 1;
              const cs = byBay.get(bay) ?? [];
              const full = cs.filter((c) => c.palletId);
              const blocked = cs.some((c) => c.state === "blocked");
              const counts = new Map<string, number>();
              for (const c of full) {
                const f = cellFill(c, pal)!;
                counts.set(f, (counts.get(f) ?? 0) + 1);
              }
              const main = [...counts.entries()].sort((a, z) => z[1] - a[1])[0]?.[0];
              const x = padL + b * bayW;
              const h = (full.length / Math.max(1, r.row.levels)) * (stripH - 4);
              return (
                <g key={bay}>
                  <rect x={x + 1} y={y} width={bayW - 2} height={stripH} rx={2} className={`bay ${blocked ? "blocked" : ""}`} />
                  {main && <rect x={x + 3} y={y + stripH - 2 - h} width={bayW - 6} height={h} rx={1.5} style={{ fill: main }} />}
                </g>
              );
            })}
            <text x={W - padR + 10} y={y + stripH / 2 + 5} className="strip-v">
              {num(r.usagePct, 0)}%
            </text>
          </a>
        );
      })}
      <text x={padL} y={H - 4} className="floor-note">
        Bay 1 at the left, by the loading doors. Each bay fills from the bottom as its levels are used.
      </text>
    </svg>
  );
}

export function RackLegend({ standards, pal }: { standards: { id: number; code: string; name: string }[]; pal: Palette }) {
  return (
    <div className="legend rack-legend">
      {[...standards]
        .sort((a, b) => a.code.localeCompare(b.code))
        .map((s) => (
          <span key={s.id}>
            <i style={{ background: pal.get(s.id) }} />
            {s.name.startsWith(shortCode(s.code)) ? s.name : `${shortCode(s.code)} ${s.name}`}
          </span>
        ))}
      <span>
        <i className="lg-pack" />
        Pkg packaging
      </span>
      <span>
        <i style={{ background: PACKED }} />
        FG packed goods
      </span>
      <span>
        <i className="lg-empty" />
        Empty
      </span>
      <span>
        <i className="lg-res" />R reserved
      </span>
      <span>
        <i className="lg-blk" />× blocked
      </span>
      <span>
        <i className="lg-qc" />
        QC not passed
      </span>
    </div>
  );
}
