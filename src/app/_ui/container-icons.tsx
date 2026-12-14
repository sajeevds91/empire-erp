/*
 * A purchase order's containers as rows of little 20' boxes: delivered (solid
 * leaf), on the water (leaf outline with a ship stripe) and still to ship
 * (empty outline). Up to 60 are drawn one for one; beyond that one box
 * stands for five.
 */

const PER_ROW = 20;
const BW = 22;
const BH = 13;
const GAP = 4;

type State = "shipped" | "onTheWay" | "pending";

function Box({ x, y, state }: { x: number; y: number; state: State }) {
  return (
    <g transform={`translate(${x},${y})`} className={`cbox ${state}`}>
      <rect width={BW} height={BH} rx={2} />
      {state === "onTheWay" && <rect className="stripe" x={0} y={BH - 4} width={BW} height={4} rx={1.5} />}
    </g>
  );
}

export function ContainerIcons({ shipped, onTheWay, pending, label }: { shipped: number; onTheWay: number; pending: number; label: string }) {
  const total = shipped + onTheWay + pending;
  const per = total > 60 ? 5 : 1;
  // Round each state up to whole boxes, then trim pending so the boxes add up to the total.
  const s = Math.round(shipped / per);
  const o = Math.round(onTheWay / per);
  const p = Math.max(0, Math.ceil(total / per) - s - o);
  const states: State[] = [...Array(s).fill("shipped"), ...Array(o).fill("onTheWay"), ...Array(p).fill("pending")];
  const rows = Math.max(1, Math.ceil(states.length / PER_ROW));
  const w = PER_ROW * (BW + GAP) - GAP;
  const h = rows * (BH + GAP) - GAP;
  return (
    <figure className="cicons">
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" style={{ maxWidth: w }} role="img" aria-label={label}>
        <title>{label}</title>
        {states.map((st, i) => (
          <Box key={i} x={(i % PER_ROW) * (BW + GAP)} y={Math.floor(i / PER_ROW) * (BH + GAP)} state={st} />
        ))}
      </svg>
      <figcaption className="cicons-key">
        <span>
          <i className="cbox-key shipped" /> Delivered {shipped}
        </span>
        <span>
          <i className="cbox-key onTheWay" /> On the water {onTheWay}
        </span>
        <span>
          <i className="cbox-key pending" /> To ship {pending}
        </span>
        {per > 1 && <span className="muted">Each box is {per} containers</span>}
      </figcaption>
    </figure>
  );
}
