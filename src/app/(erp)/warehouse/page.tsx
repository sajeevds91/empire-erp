import Link from "next/link";
import { getDb } from "@/db/client";
import { teaStandards } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { cellFill, cellTitle, Elevation, FloorPlan, RackLegend, standardPalette } from "@/app/_ui/racks";
import { Empty, kg, num, PageHead, Panel, pct, Pill, shortDate, Stat, Table, Tabs } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { posLabel } from "@/domain/warehouse";
import { awaitingPutAway, listWarehouses, recentMoves, warehouseView } from "@/services/warehouse";
import { flagPositionAction, movePalletAction, putAwayAction } from "@/app/actions/warehouse";

export const metadata = { title: "Warehouse" };

const MOVE_KIND: Record<string, string> = { put_away: "Put away", move: "Moved", count: "Stock count", removed: "Taken off", issued: "Issued to an order" };

export default async function WarehousePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser("viewWarehouse");
  const db = await getDb();
  const whs = await listWarehouses(db);
  const editor = can(u.role, "editWarehouse");
  if (!whs.length)
    return (
      <>
        <PageHead title="Warehouse" />
        <Empty>
          No warehouse is set up yet.{" "}
          {can(u.role, "editSettings") ? <Link href="/warehouse/layout">Set out the racks</Link> : "A director sets out the racks."}
        </Empty>
      </>
    );
  const wh = whs.find((w) => String(w.id) === sp.wh) ?? whs[0];
  const today = todayIso();
  const [v, standards, waiting, moves] = await Promise.all([warehouseView(db, wh.id, today), db.select().from(teaStandards), awaitingPutAway(db), recentMoves(db, 10)]);
  const pal = standardPalette(standards);
  const rowLabel = new Map(v.rows.map((r) => [r.row.id, r.row.label]));
  const sel = sp.cell;
  const selCell = sel ? v.rows.flatMap((r) => r.cells).find((c) => `${c.rowId}.${c.bay}.${c.level}` === sel) : undefined;
  const q = (extra: string) => `/warehouse?wh=${wh.id}${extra}`;
  const free = v.rows.flatMap((r) => r.cells.filter((c) => !c.palletId && !c.state).map((c) => ({ ...c, row: r.row.label })));
  const waitingKg = waiting.reduce((s, x) => s + x.kg, 0);

  return (
    <>
      <PageHead
        title="Warehouse"
        lede="Every pallet in the racks: where it sits, what is on it and how full each row is. New tea is put away automatically, heavier and older stock low and near the aisle front, a standard kept together."
        actions={
          <>
            <Link className="btn secondary" href={`/warehouse/counts?wh=${wh.id}`}>
              Stock counts
            </Link>
            {can(u.role, "editSettings") && (
              <Link className="btn secondary" href={`/warehouse/layout?wh=${wh.id}`}>
                Rack layout
              </Link>
            )}
          </>
        }
      />
      <Flash sp={sp} />
      {whs.length > 1 && <Tabs current={String(wh.id)} tabs={whs.map((w) => ({ key: String(w.id), href: `/warehouse?wh=${w.id}`, label: w.name }))} />}

      <div className="stats wh-stats">
        <Stat label="Space used" value={pct(v.usagePct, 1)} sub={`${num(v.used)} of ${num(v.total)} pallet positions`} tone={v.usagePct > 90 ? "warn" : undefined} />
        <Stat label="Free now" value={num(v.available)} sub="Empty and not held back" />
        <Stat label="Reserved" value={num(v.reserved)} sub="Kept for an expected delivery" />
        <Stat label="Blocked" value={num(v.blocked)} sub="Not usable, such as a damaged beam" tone={v.blocked ? "warn" : undefined} />
        <Stat label="To put away" value={waiting.length ? kg(waitingKg) : "Nothing"} sub={waiting.length ? `${waiting.length} lot${waiting.length === 1 ? "" : "s"} not on the racks` : "All stock is on a pallet"} tone={waiting.length ? "warn" : undefined} />
      </div>

      <Panel title={`${wh.name}, from above`} sub="Rows of racking with the forklift aisles between them. Choose a row to see its rack front.">
        <FloorPlan rows={v.rows} pal={pal} rowHref={(l) => `#row-${l}`} />
        <RackLegend standards={standards} pal={pal} />
      </Panel>

      <div className="dash" style={{ marginTop: 16 }}>
        <Panel className="s4" title="Use by row">
          <div className="usage">
            {v.rows.map((r) => (
              <UsageBar key={r.row.id} name={`Row ${r.row.label}`} used={r.used} total={r.total} href={`#row-${r.row.label}`} />
            ))}
          </div>
        </Panel>
        <Panel className="s4" title="Use by level" sub="Level 1 is the floor.">
          <div className="usage">
            {[...v.levels].reverse().map((l) => (
              <UsageBar key={l.level} name={`Level ${l.level}`} used={l.used} total={l.slots} />
            ))}
          </div>
        </Panel>
        <Panel className="s4" title="What is stored">
          <Table>
            <thead>
              <tr>
                <th>Standard or type</th>
                <th className="num">Pallets</th>
                <th className="num">Kg</th>
                <th>Rows</th>
              </tr>
            </thead>
            <tbody>
              {v.byStandard.map((g) => (
                <tr key={g.code}>
                  <td>
                    <i className="sw" style={{ background: cellFill({ kind: g.code === "Packaging" ? "packaging" : g.code === "Packed" ? "packed" : "lot", standardId: g.standardId }, pal)! }} />
                    {g.name}
                  </td>
                  <td className="num">{num(g.pallets)}</td>
                  <td className="num">{g.code === "Packaging" ? "–" : num(g.kg)}</td>
                  <td>{g.rows.join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Panel>
      </div>

      {selCell && (
        <Panel title={`Position ${posLabel(rowLabel.get(selCell.rowId)!, selCell)}`} className="cell-detail" actions={<Link href={q("")} scroll={false}>Close</Link>}>
          <p>{cellTitle(selCell, rowLabel.get(selCell.rowId)!).replace(/^[^:]+: /, "")}</p>
          {editor && selCell.palletId && (
            <form action={movePalletAction} className="inline">
              <input type="hidden" name="warehouseId" value={wh.id} />
              <input type="hidden" name="palletId" value={selCell.palletId} />
              <input type="hidden" name="cell" value={sel} />
              <label>
                Move to
                <select name="to" required defaultValue="">
                  <option value="" disabled>
                    A free position
                  </option>
                  {free.slice(0, 400).map((c) => (
                    <option key={`${c.rowId}.${c.bay}.${c.level}`} value={`${c.rowId}.${c.bay}.${c.level}`}>
                      {posLabel(c.row, c)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Why
                <input name="reason" placeholder="Making room for a blend" />
              </label>
              <button>Move pallet</button>
            </form>
          )}
          {editor && !selCell.palletId && (
            <form action={flagPositionAction} className="inline">
              <input type="hidden" name="warehouseId" value={wh.id} />
              <input type="hidden" name="rowId" value={selCell.rowId} />
              <input type="hidden" name="bay" value={selCell.bay} />
              <input type="hidden" name="level" value={selCell.level} />
              <label>
                Note
                <input name="note" defaultValue={selCell.detail} placeholder="Bent beam, delivery on Friday" />
              </label>
              {selCell.state !== "reserved" && (
                <button name="state" value="reserved" className="secondary">
                  Reserve
                </button>
              )}
              {selCell.state !== "blocked" && (
                <button name="state" value="blocked" className="secondary">
                  Block
                </button>
              )}
              {selCell.state && (
                <button name="state" value="open" className="secondary">
                  Open it again
                </button>
              )}
            </form>
          )}
        </Panel>
      )}

      <h2>Rack fronts</h2>
      <p className="muted small">Each cell is one pallet position, top level first. Hover or tap a cell for the lot, standard, kg, age and QC.</p>
      {v.rows.map((r) => (
        <Panel
          key={r.row.id}
          title={`Row ${r.row.label}`}
          sub={`${r.row.bays} bays by ${r.row.levels} levels. ${num(r.used)} of ${num(r.total)} used, ${pct(r.usagePct, 0)}.`}
          className="rack-panel"
          actions={r.row.zoneStandardId ? <Pill tone="leaf">Zoned for {standards.find((s) => s.id === r.row.zoneStandardId)?.code}</Pill> : undefined}
        >
          <div id={`row-${r.row.label}`} className="anchor" />
          <Elevation row={r.row} cells={r.cells} pal={pal} selected={sel} href={(c) => `${q(`&cell=${c.rowId}.${c.bay}.${c.level}`)}#row-${r.row.label}`} />
        </Panel>
      ))}

      <div className="dash" style={{ marginTop: 16 }}>
        <Panel className="s6" title="To put away" sub="Stock that isn't on a pallet yet, oldest first.">
          {waiting.length ? (
            <>
              <Table>
                <thead>
                  <tr>
                    <th>Lot</th>
                    <th>Sale date</th>
                    <th className="num">Kg off the racks</th>
                    {editor && <th />}
                  </tr>
                </thead>
                <tbody>
                  {waiting.slice(0, 12).map(({ lot, kg: k }) => (
                    <tr key={lot.id}>
                      <td>
                        <Link href={`/lots/${lot.id}`}>{[lot.garden, lot.grade].filter(Boolean).join(" ") || `Lot ${lot.id}`}</Link>
                        {lot.saleNo && <span className="small muted"> sale {lot.saleNo}</span>}
                      </td>
                      <td>{shortDate(lot.saleDate)}</td>
                      <td className="num">{num(k)}</td>
                      {editor && (
                        <td>
                          <form action={putAwayAction}>
                            <input type="hidden" name="warehouseId" value={wh.id} />
                            <input type="hidden" name="lotId" value={lot.id} />
                            <button className="secondary small">Put away</button>
                          </form>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </Table>
              {editor && (
                <form action={putAwayAction} style={{ marginTop: 10 }}>
                  <input type="hidden" name="warehouseId" value={wh.id} />
                  <button>Put all {waiting.length} away</button>
                </form>
              )}
            </>
          ) : (
            <Empty>Everything in stock is on a pallet.</Empty>
          )}
        </Panel>
        <Panel className="s6" title="Recent moves">
          {moves.length ? (
            <Table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>What</th>
                  <th>From</th>
                  <th>To</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {moves.map((m) => (
                  <tr key={m.id}>
                    <td>{shortDate(new Date(m.createdAt).toISOString().slice(0, 10))}</td>
                    <td>
                      {MOVE_KIND[m.kind] ?? m.kind}
                      {m.reason && <span className="small muted"> {m.reason}</span>}
                    </td>
                    <td>{m.fromRowId ? posLabel(rowLabel.get(m.fromRowId) ?? "?", { bay: m.fromBay!, level: m.fromLevel! }) : "–"}</td>
                    <td>{m.toRowId ? posLabel(rowLabel.get(m.toRowId) ?? "?", { bay: m.toBay!, level: m.toLevel! }) : "–"}</td>
                    <td className="small">{m.by}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty>No moves yet.</Empty>
          )}
        </Panel>
      </div>

      <details className="table-view">
        <summary>Every pallet as a table ({num(v.used)})</summary>
        <Table>
          <thead>
            <tr>
              <th>Position</th>
              <th>On it</th>
              <th>Detail</th>
              <th className="num">Kg or units</th>
              <th className="num">Age, days</th>
              <th>QC</th>
            </tr>
          </thead>
          <tbody>
            {v.rows.flatMap((r) =>
              r.cells
                .filter((c) => c.palletId)
                .sort((a, b) => a.bay - b.bay || a.level - b.level)
                .map((c) => (
                  <tr key={c.palletId!}>
                    <td>{posLabel(r.row.label, c)}</td>
                    <td>{c.label}</td>
                    <td className="small">{c.detail}</td>
                    <td className="num">{num(c.qty)}</td>
                    <td className="num">{c.ageDays ?? "–"}</td>
                    <td>{c.qc ?? "–"}</td>
                  </tr>
                )),
            )}
          </tbody>
        </Table>
      </details>
    </>
  );
}

function UsageBar({ name, used, total, href }: { name: string; used: number; total: number; href?: string }) {
  const p = total ? (used / total) * 100 : 0;
  return (
    <div className="ubar">
      <span className="ubar-n">{href ? <a href={href}>{name}</a> : name}</span>
      <span className="ubar-t" role="meter" aria-valuenow={Math.round(p)} aria-valuemin={0} aria-valuemax={100} aria-label={`${name} used`}>
        <span style={{ width: `${p}%` }} />
      </span>
      <span className="ubar-v">
        {pct(p, 0)} <span className="muted">{num(used)}/{num(total)}</span>
      </span>
    </div>
  );
}
