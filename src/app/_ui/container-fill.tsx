import { CONTAINER_TYPES, type ContainerCode, type FillResult } from "@/domain/containers";

/*
 * A container seen from the side, filled to the share of its usable volume an
 * order takes. More than one box: full ones drawn solid, the last one part
 * filled. No server-only imports: the customer order planner uses it too.
 */

const LEAF = "#3F6E31";
const LEAF_PALE = "#E2EBDA";
const RULE = "#A89A8E";
const LIQUOR = "#8A6A24";

function Box({ pct, label, over }: { pct: number; label: string; over?: boolean }) {
  const w = 132;
  const h = 58;
  const fillW = Math.max(0, Math.min(1, pct / 100)) * (w - 8);
  return (
    <svg viewBox={`0 0 ${w} ${h + 16}`} width={w} height={h + 16} role="img" aria-label={label}>
      <title>{label}</title>
      <rect x="1" y="1" width={w - 2} height={h - 2} rx="3" fill="#fff" stroke={RULE} strokeWidth="1.5" />
      {/* corrugation */}
      {Array.from({ length: 11 }, (_, i) => (
        <line key={i} x1={8 + i * 11.4} x2={8 + i * 11.4} y1={4} y2={h - 4} stroke={LEAF_PALE} strokeWidth="1" />
      ))}
      <rect x="4" y="4" width={fillW} height={h - 8} rx="2" fill={over ? LIQUOR : LEAF} opacity={0.92} />
      <rect x={w - 9} y="6" width="4" height={h - 12} rx="1" fill={RULE} />
      <text x={w / 2} y={h + 13} textAnchor="middle" fontSize="11" fill="#5A4A40">
        {label}
      </text>
    </svg>
  );
}

export function ContainerFill({ fill, type, compact }: { fill: FillResult; type: ContainerCode; compact?: boolean }) {
  const t = CONTAINER_TYPES[type];
  const n = fill.fullContainers + (fill.lastFillPct > 0 && fill.lastFillPct < 100 ? 1 : 0);
  const shown = Math.min(n, 6);
  const boxes = Array.from({ length: Math.max(1, shown) }, (_, i) => {
    const last = i === n - 1 && fill.lastFillPct > 0 && fill.lastFillPct < 100;
    const pct = n === 0 ? 0 : last ? fill.lastFillPct : 100;
    return { pct, label: n === 0 ? "Empty" : last ? `${Math.round(pct)}% full` : "Full" };
  });
  return (
    <div className="cfill">
      <div className="cfill-boxes">
        {boxes.map((b, i) => (
          <Box key={i} pct={b.pct} label={b.label} />
        ))}
        {n > shown && <span className="muted small">and {n - shown} more</span>}
      </div>
      {!compact && (
        <dl className="cfill-facts">
          <div>
            <dt>Containers</dt>
            <dd>
              {fill.containers.toFixed(2)} × {t.name}
            </dd>
          </div>
          <div>
            <dt>Volume</dt>
            <dd>
              {fill.cbm.toFixed(1)} m³ <span className="muted">({Math.round(fill.cbmPct)}% of one box&apos;s usable space)</span>
            </dd>
          </div>
          <div>
            <dt>Weight</dt>
            <dd>
              {Math.round(fill.kg).toLocaleString("en-US")} kg <span className="muted">({Math.round(fill.kgPct)}% of payload)</span>
            </dd>
          </div>
          <div>
            <dt>Fills up by</dt>
            <dd>{fill.limitedBy === "weight" ? "weight first" : "volume first"}</dd>
          </div>
        </dl>
      )}
    </div>
  );
}
