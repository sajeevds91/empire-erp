"use client";
import { useMemo, useState } from "react";
import { CONTAINER_TYPES, containerFill, type ContainerCode } from "@/domain/containers";
import { portalEnquiryAction } from "@/app/actions/portal";

export interface PlannerPack {
  code: string;
  name: string;
  productType: string;
  netKg: number;
  cbmPerUnit: number;
  grossKg: number;
}

interface Line {
  blend: string;
  pack: string;
  units: number;
}

const USABLE = 90;
const nf = (n: number, d = 0) => n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });

/* ---------- the isometric container ---------- */

const COS = Math.cos(Math.PI / 6);
const SIN = Math.sin(Math.PI / 6);
const iso = (l: number, d: number, h: number): [number, number] => [(l - d) * COS, (l + d) * SIN - h];
const poly = (pts: [number, number, number][], ox: number, oy: number) =>
  pts
    .map((p) => iso(...p))
    .map(([x, y]) => `${(x + ox).toFixed(1)},${(y + oy).toFixed(1)}`)
    .join(" ");

/** One box drawn in isometric view, loaded from the doors end back to pct of its length. */
function IsoBox({ length, pct, ox, oy, label }: { length: number; pct: number; ox: number; oy: number; label: string }) {
  const W = 24;
  const H = 26;
  const L = length;
  const f = Math.max(0, Math.min(1, pct / 100)) * L;
  const top: [number, number, number][] = [
    [0, 0, H],
    [L, 0, H],
    [L, W, H],
    [0, W, H],
  ];
  return (
    <g className="iso-box">
      <title>{label}</title>
      {/* back walls and floor, faint */}
      <polygon className="shell-back" points={poly([[0, 0, 0], [L, 0, 0], [L, 0, H], [0, 0, H]], ox, oy)} />
      <polygon className="shell-back" points={poly([[0, 0, 0], [0, W, 0], [0, W, H], [0, 0, H]], ox, oy)} />
      <polygon className="shell-floor" points={poly([[0, 0, 0], [L, 0, 0], [L, W, 0], [0, W, 0]], ox, oy)} />
      {f > 0 && (
        <g className="cargo">
          <polygon className="c-top" points={poly([[0, 0, H * 0.9], [f, 0, H * 0.9], [f, W, H * 0.9], [0, W, H * 0.9]], ox, oy)} />
          <polygon className="c-front" points={poly([[0, W, 0], [f, W, 0], [f, W, H * 0.9], [0, W, H * 0.9]], ox, oy)} />
          <polygon className="c-end" points={poly([[f, 0, 0], [f, W, 0], [f, W, H * 0.9], [f, 0, H * 0.9]], ox, oy)} />
        </g>
      )}
      {/* front walls as outlines so the load shows through */}
      <polygon className="shell-front" points={poly([[0, W, 0], [L, W, 0], [L, W, H], [0, W, H]], ox, oy)} />
      <polygon className="shell-front" points={poly([[L, 0, 0], [L, W, 0], [L, W, H], [L, 0, H]], ox, oy)} />
      <polygon className="shell-top" points={poly(top, ox, oy)} />
    </g>
  );
}

function Boxes({ type, full, lastPct }: { type: ContainerCode; full: number; lastPct: number }) {
  const L = type === "20" ? 64 : 128;
  const boxes: number[] = [...Array(Math.min(full, 3)).fill(100)];
  if (lastPct > 0 && boxes.length < 4) boxes.push(lastPct);
  if (!boxes.length) boxes.push(0);
  const stepX = 40;
  const stepY = 36;
  const w = (L + 24) * COS + stepX * (boxes.length - 1) + 20;
  const h = (L + 24) * SIN + 26 + stepY * (boxes.length - 1) + 20;
  return (
    <svg className="iso-fill" viewBox={`0 0 ${w.toFixed(0)} ${h.toFixed(0)}`} role="img" aria-label={`${boxes.length} container${boxes.length === 1 ? "" : "s"}`}>
      {boxes.map((pct, i) => (
        <IsoBox key={i} length={L} pct={pct} ox={24 * COS + 10 + stepX * i} oy={26 + 10 + stepY * i} label={`Container ${i + 1}: ${Math.round(pct)}% full`} />
      ))}
    </svg>
  );
}

/* ---------- the planner ---------- */

export function Planner({ blends, packs, port }: { blends: { code: string; name: string; productType: string }[]; packs: PlannerPack[]; port: string | null }) {
  const packsFor = (blend: string) => {
    const t = blends.find((b) => b.code === blend)?.productType;
    return packs.filter((p) => p.productType === t);
  };
  const first = blends[0]?.code ?? "";
  const [type, setType] = useState<ContainerCode>("20");
  const [lines, setLines] = useState<Line[]>([{ blend: first, pack: packsFor(first).find((p) => p.netKg === 50)?.code ?? packsFor(first)[0]?.code ?? "", units: 300 }]);

  const fill = useMemo(
    () =>
      containerFill(
        lines.map((l) => {
          const p = packs.find((x) => x.code === l.pack);
          return { units: l.units || 0, cbmPerUnit: p?.cbmPerUnit ?? 0, grossKgPerUnit: p?.grossKg ?? 0 };
        }),
        type,
        USABLE,
      ),
    [lines, packs, type],
  );
  const netKg = lines.reduce((s, l) => s + (l.units || 0) * (packs.find((p) => p.code === l.pack)?.netKg ?? 0), 0);
  const t = CONTAINER_TYPES[type];
  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  /** Units of line i that bring the whole order to exactly whole containers. */
  const topUp = (i: number) => {
    const p = packs.find((x) => x.code === lines[i].pack);
    if (!p) return;
    const target = Math.max(1, Math.ceil(fill.containers - 1e-6));
    const others = lines.filter((_, j) => j !== i);
    const usedCbm = others.reduce((s, l) => s + (l.units || 0) * (packs.find((x) => x.code === l.pack)?.cbmPerUnit ?? 0), 0);
    const usedKg = others.reduce((s, l) => s + (l.units || 0) * (packs.find((x) => x.code === l.pack)?.grossKg ?? 0), 0);
    const byCbm = (target * t.cbm * (USABLE / 100) - usedCbm) / p.cbmPerUnit;
    const byKg = (target * t.payloadKg - usedKg) / p.grossKg;
    set(i, { units: Math.max(0, Math.floor(Math.min(byCbm, byKg))) });
  };

  const whole = fill.containers > 0 ? `${fill.fullContainers ? `${fill.fullContainers} full` : ""}${fill.fullContainers && fill.lastFillPct < 100 && fill.lastFillPct > 0 ? " and " : ""}${fill.lastFillPct > 0 && fill.lastFillPct < 100 ? `one ${Math.round(fill.lastFillPct)}% full` : ""}` : "Empty";
  const ok = lines.some((l) => l.blend && l.pack && l.units > 0);

  return (
    <form action={portalEnquiryAction} className="planner">
      <div className="planner-lines panel">
        <fieldset className="planner-type">
          <legend>Container</legend>
          {(Object.keys(CONTAINER_TYPES) as ContainerCode[]).map((c) => (
            <label key={c} className={type === c ? "on" : ""}>
              <input type="radio" name="container" value={c} checked={type === c} onChange={() => setType(c)} />
              {CONTAINER_TYPES[c].name}
              <small>
                {nf(CONTAINER_TYPES[c].cbm, 1)} m³, {nf(CONTAINER_TYPES[c].payloadKg / 1000, 1)} t
              </small>
            </label>
          ))}
        </fieldset>
        <table className="planner-table">
          <thead>
            <tr>
              <th>Tea</th>
              <th>Pack</th>
              <th className="n">Units</th>
              <th className="n">Net kg</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const options = packsFor(l.blend);
              const p = packs.find((x) => x.code === l.pack);
              return (
                <tr key={i}>
                  <td>
                    <select
                      name="blend"
                      aria-label={`Tea, line ${i + 1}`}
                      value={l.blend}
                      onChange={(e) => {
                        const ps = packsFor(e.target.value);
                        set(i, { blend: e.target.value, pack: ps.some((x) => x.code === l.pack) ? l.pack : (ps[0]?.code ?? "") });
                      }}
                    >
                      {blends.map((b) => (
                        <option key={b.code} value={b.code}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select name="pack" aria-label={`Pack, line ${i + 1}`} value={l.pack} onChange={(e) => set(i, { pack: e.target.value })}>
                      {options.map((x) => (
                        <option key={x.code} value={x.code}>
                          {x.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="n">
                    <input name="units" aria-label={`Units, line ${i + 1}`} inputMode="numeric" value={l.units || ""} onChange={(e) => set(i, { units: Number(e.target.value.replace(/\D/g, "")) || 0 })} style={{ width: 90, textAlign: "right" }} />
                  </td>
                  <td className="n">{p ? nf(l.units * p.netKg) : "–"}</td>
                  <td className="planner-row-actions">
                    <button type="button" className="small secondary" onClick={() => topUp(i)} title="Set this line so the order fills whole containers">
                      Fill up
                    </button>
                    {lines.length > 1 && (
                      <button type="button" className="small link" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <button type="button" className="secondary small" onClick={() => setLines((ls) => [...ls, { blend: first, pack: packsFor(first)[0]?.code ?? "", units: 0 }])}>
          Add another tea
        </button>
      </div>

      <aside className="planner-fill panel" aria-live="polite">
        <Boxes type={type} full={fill.fullContainers} lastPct={fill.lastFillPct} />
        <div className="planner-count">
          <span className="v">{fill.containers > 0 ? nf(Math.ceil(fill.containers - 1e-6)) : "0"}</span>
          <span className="l">
            {CONTAINER_TYPES[type].name}
            {Math.ceil(fill.containers - 1e-6) === 1 ? "" : "s"}: {whole}
          </span>
        </div>
        <dl className="pairs planner-pairs">
          <dt>Volume</dt>
          <dd>
            {nf(fill.cbm, 1)} m³, {nf(fill.cbmPct)}% of one box{fill.limitedBy === "volume" && fill.containers > 0 ? " (sets the count)" : ""}
          </dd>
          <dt>Weight</dt>
          <dd>
            {nf(fill.kg)} kg gross, {nf(fill.kgPct)}% of the payload{fill.limitedBy === "weight" && fill.containers > 0 ? " (sets the count)" : ""}
          </dd>
          <dt>Tea</dt>
          <dd>{nf(netKg)} kg net</dd>
          <dt>To</dt>
          <dd>{port ?? "Your usual port"}</dd>
        </dl>
        <p className="small muted">We count {USABLE}% of the box as usable: sacks and cartons never stack to the roof.</p>
        <button disabled={!ok}>Send as an enquiry</button>
      </aside>
    </form>
  );
}
