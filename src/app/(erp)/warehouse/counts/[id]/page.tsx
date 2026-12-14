import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { lots, teaStandards } from "@/db/schema";
import { eq, gt } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { COUNT_STATUS } from "@/app/_ui/count-status";
import { Elevation, RackLegend, standardPalette } from "@/app/_ui/racks";
import { Empty, num, PageHead, Panel, pct, Pill, Stat, Tabs } from "@/app/_ui/ui";
import { countAdjustments, DISCREPANCY_LABEL, findDiscrepancies, posLabel, type CountLine, type Discrepancy } from "@/domain/warehouse";
import { countSheet, warehouseView, type CountLineRow } from "@/services/warehouse";
import { countLineAction, decideCountAction, restAsExpectedAction, submitCountAction } from "@/app/actions/warehouse";

export const metadata = { title: "Stock count" };

const toDomain = (l: CountLineRow): CountLine => ({
  id: l.id,
  rowId: l.rowId,
  bay: l.bay,
  level: l.level,
  expectedPalletId: l.expectedPalletId,
  expectedLotId: l.expectedLotId,
  expectedKg: l.expectedKg,
  // Not counted yet: read as the system expects, so it shows no difference.
  countedEmpty: l.counted ? l.countedEmpty : !l.expectedPalletId,
  countedLotId: l.counted ? l.countedLotId : l.expectedLotId,
  countedKg: l.counted ? l.countedKg : l.expectedKg,
});

export default async function CountSheetPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const u = await requireUser("viewWarehouse");
  const db = await getDb();
  const sheet = await countSheet(db, Number(id));
  if (!sheet) notFound();
  const { count, lines, rows } = sheet;
  const [v, standards, stockLots] = await Promise.all([
    warehouseView(db, count.warehouseId),
    db.select().from(teaStandards),
    db.select({ lot: lots, std: teaStandards }).from(lots).leftJoin(teaStandards, eq(lots.standardId, teaStandards.id)).where(gt(lots.remainingKg, 0)),
  ]);
  const pal = standardPalette(standards);
  const open = count.status === "open";
  const editor = open && can(u.role, "editWarehouse");

  const found: Map<number, Discrepancy | null> = open ? findDiscrepancies(lines.map(toDomain)) : new Map(lines.map((l) => [l.id, (l.discrepancy as Discrepancy | null) ?? null]));
  const diffs = lines.filter((l) => found.get(l.id));
  const counted = lines.filter((l) => l.counted).length;
  const rowIds = [...new Set(lines.map((l) => l.rowId))];
  const rowLabel = (rid: number) => rows.get(rid)?.label ?? "?";
  const firstLeft = lines.find((l) => !l.counted)?.rowId;
  const row = rowIds.find((r) => rowLabel(r) === sp.row) ?? firstLeft ?? rowIds[0];
  const show = sp.show === "left" || sp.show === "diff" || sp.show === "all" ? sp.show : open ? "all" : "diff";
  const inRow = lines.filter((l) => l.rowId === row);
  const visible = inRow.filter((l) => (show === "left" ? !l.counted : show === "diff" ? !!found.get(l.id) : true)).sort((a, b) => a.bay - b.bay || a.level - b.level);
  const marks = new Map(lines.filter((l) => found.get(l.id)).map((l) => [`${l.rowId}.${l.bay}.${l.level}`, found.get(l.id)!]));
  const lineAt = new Map(lines.map((l) => [`${l.rowId}.${l.bay}.${l.level}`, l.id]));
  const rowView = v.rows.find((r) => r.row.id === row);
  const lotName = (lotId: number | null) => {
    if (!lotId) return "";
    const x = sheet.lots.get(lotId) ?? stockLots.find((s) => s.lot.id === lotId);
    return x ? `${x.std?.code?.replace(/^STD-/, "") ?? "No standard"} ${[x.lot.garden, x.lot.grade].filter(Boolean).join(" ")}, lot ${x.lot.id}` : `Lot ${lotId}`;
  };
  const expected = (l: CountLineRow) => {
    if (!l.expectedPalletId) return "Empty";
    if (l.expectedLotId) return `${lotName(l.expectedLotId)}, ${num(l.expectedKg)} kg`;
    const p = sheet.pallets.get(l.expectedPalletId);
    return p?.p.kind === "packaging" ? `${p.item?.name ?? "Packaging"}, ${num(p.p.qty)} units` : "Packed goods";
  };
  const countedText = (l: CountLineRow) => {
    if (!l.counted) return null;
    if (l.countedEmpty) return l.expectedPalletId ? "Found empty" : "As expected";
    if (l.countedLotId && (l.countedLotId !== l.expectedLotId || l.countedKg !== l.expectedKg)) return `Found ${lotName(l.countedLotId)}, ${num(l.countedKg)} kg`;
    return "As expected";
  };
  const hidden = (
    <>
      <input type="hidden" name="countId" value={count.id} />
      <input type="hidden" name="row" value={rowLabel(row)} />
      <input type="hidden" name="show" value={show} />
    </>
  );
  const href = (r: number, s = show) => `/warehouse/counts/${count.id}?row=${encodeURIComponent(rowLabel(r))}&show=${s}`;
  const adj = !open ? countAdjustments(lines.map(toDomain), found) : [];
  const byKind = (Object.keys(DISCREPANCY_LABEL) as Discrepancy[]).map((d) => ({ d, n: diffs.filter((l) => found.get(l.id) === d).length })).filter((x) => x.n);

  return (
    <>
      <PageHead
        title={`Stock count ${count.id}`}
        lede={`${count.scope === "row" ? `Row ${rowLabel(count.rowId!)}` : count.scope === "positions" ? "Chosen positions" : "Whole warehouse"}, started by ${count.startedBy}.`}
        actions={
          <>
            <Pill tone={COUNT_STATUS[count.status]?.tone ?? ""}>{COUNT_STATUS[count.status]?.label ?? count.status}</Pill>
            <Link className="btn secondary" href={`/warehouse/counts?wh=${count.warehouseId}`}>
              All counts
            </Link>
          </>
        }
      />
      <Flash sp={sp} />

      <div className="stats wh-stats">
        <Stat label="Counted" value={`${num(counted)} of ${num(lines.length)}`} sub={open ? `${num(lines.length - counted)} positions left` : "Every position counted"} />
        <Stat label="Differences" value={num(diffs.length)} sub={byKind.length ? byKind.map((x) => `${x.n} ${DISCREPANCY_LABEL[x.d].toLowerCase()}`).join(", ") : "None so far"} tone={diffs.length ? "bad" : undefined} />
        <Stat label="Accuracy" value={count.accuracyPct != null ? pct(count.accuracyPct, 1) : pct(lines.length ? ((lines.length - diffs.length) / lines.length) * 100 : 100, 1)} sub={count.accuracyPct != null ? "Positions found as expected" : "So far, counting the rest as expected"} />
      </div>

      {count.status === "submitted" && (
        <Panel title="Approve the adjustments" className="approvals" sub={`${adj.length} change${adj.length === 1 ? "" : "s"} to pallets. Each kg difference posts a stock movement on its lot, so first in, first out stays right.`}>
          {can(u.role, "approveCount") ? (
            <form action={decideCountAction} className="inline">
              <input type="hidden" name="countId" value={count.id} />
              <input name="note" placeholder="Reason, needed to reject" aria-label="Reason" />
              <button name="decision" value="approve">
                Approve and adjust stock
              </button>
              <button name="decision" value="reject" className="secondary">
                Reject
              </button>
            </form>
          ) : (
            <p className="muted">Waiting for a director to approve or reject.</p>
          )}
        </Panel>
      )}
      {count.status === "rejected" && count.decisionNote && <p className="muted">Rejected by {count.decidedBy}: “{count.decisionNote}”</p>}

      {rowIds.length > 1 && (
        <Tabs current={String(row)} tabs={rowIds.map((r) => ({ key: String(r), href: href(r), label: `Row ${rowLabel(r)}${lines.some((l) => l.rowId === r && found.get(l.id)) ? " !" : ""}` }))} />
      )}

      {rowView && (
        <Panel title={`Row ${rowLabel(row)} on the racks`} sub="Positions with a difference are ringed in red. Tap one to jump to its line.">
          <Elevation row={rowView.row} cells={rowView.cells} pal={pal} marks={marks} href={(c) => `${href(row, "all")}#line-${lineAt.get(`${c.rowId}.${c.bay}.${c.level}`) ?? ""}`} />
          <RackLegend standards={standards} pal={pal} />
        </Panel>
      )}

      <Panel
        title="Count sheet"
        className="count-sheet"
        actions={
          <span className="small">
            Show{" "}
            {(["all", "left", "diff"] as const).map((s) => (
              <Link key={s} href={href(row, s)} aria-current={show === s ? "page" : undefined} className={show === s ? "on" : ""} style={{ marginLeft: 8, fontWeight: show === s ? 700 : 400 }}>
                {s === "all" ? "All" : s === "left" ? "Not counted" : "Differences"}
              </Link>
            ))}
          </span>
        }
      >
        {editor && (
          <div className="inline" style={{ marginBottom: 8 }}>
            <form action={restAsExpectedAction}>
              {hidden}
              <input type="hidden" name="rowId" value={row} />
              <button className="secondary">Rest of row {rowLabel(row)} as expected</button>
            </form>
            <form action={submitCountAction}>
              {hidden}
              <button disabled={counted < lines.length}>Submit the count</button>
            </form>
          </div>
        )}
        {visible.length ? (
          visible.map((l) => {
            const d = found.get(l.id);
            const c = countedText(l);
            return (
              <div key={l.id} id={`line-${l.id}`} className={`count-line ${d ? "bad" : ""} ${l.counted ? "done" : ""}`}>
                <span className="pos">{posLabel(rowLabel(l.rowId), l)}</span>
                <span>
                  <span className="small muted">Expected </span>
                  {expected(l)}
                  {c && (
                    <>
                      <br />
                      <b>{c}</b>
                    </>
                  )}
                  {d && (
                    <>
                      {" "}
                      <Pill tone="bad">{DISCREPANCY_LABEL[d]}</Pill>
                    </>
                  )}
                </span>
                {editor ? (
                  <span>
                    <form action={countLineAction}>
                      {hidden}
                      <input type="hidden" name="lineId" value={l.id} />
                      <button name="state" value="as_expected" className={l.counted && c === "As expected" ? "" : "secondary"}>
                        {l.expectedPalletId ? "As expected" : "Empty, as expected"}
                      </button>
                      {l.expectedPalletId && (
                        <button name="state" value="empty" className="secondary">
                          Empty
                        </button>
                      )}
                    </form>
                    <details className="more-form other">
                      <summary>Something else</summary>
                      <form action={countLineAction}>
                        {hidden}
                        <input type="hidden" name="lineId" value={l.id} />
                        <input name="lotId" list="count-lots" inputMode="numeric" placeholder="Lot no." aria-label="Lot found" required />
                        <input name="kg" type="number" min="1" step="0.1" inputMode="decimal" placeholder="Kg" aria-label="Kg found" required />
                        <button name="state" value="other">
                          Save
                        </button>
                      </form>
                    </details>
                  </span>
                ) : (
                  <span />
                )}
              </div>
            );
          })
        ) : (
          <Empty>{show === "diff" ? "No differences in this row." : show === "left" ? "Every position in this row is counted." : "No positions in this row."}</Empty>
        )}
        {editor && (
          <datalist id="count-lots">
            {stockLots.map(({ lot, std }) => (
              <option key={lot.id} value={lot.id}>
                {`${std?.code ?? ""} ${[lot.garden, lot.grade].filter(Boolean).join(" ")}`.trim()}
              </option>
            ))}
          </datalist>
        )}
      </Panel>
    </>
  );
}
