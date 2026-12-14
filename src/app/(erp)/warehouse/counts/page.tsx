import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { Empty, PageHead, Panel, pct, Pill, shortDate, Table } from "@/app/_ui/ui";
import { COUNT_STATUS } from "@/app/_ui/count-status";
import { listCounts, listWarehouses, warehouseView } from "@/services/warehouse";
import { startCountAction } from "@/app/actions/warehouse";

export const metadata = { title: "Stock counts" };


export default async function CountsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser("viewWarehouse");
  const db = await getDb();
  const whs = await listWarehouses(db);
  if (!whs.length)
    return (
      <>
        <PageHead title="Stock counts" />
        <Empty>Set out a warehouse first.</Empty>
      </>
    );
  const wh = whs.find((w) => String(w.id) === sp.wh) ?? whs[0];
  const [counts, v] = await Promise.all([listCounts(db, wh.id), warehouseView(db, wh.id)]);
  const done = counts.filter((c) => c.count.status === "approved" && c.count.accuracyPct != null);
  const avg = done.length ? done.reduce((s, c) => s + c.count.accuracyPct!, 0) / done.length : null;

  return (
    <>
      <PageHead
        title="Stock counts"
        lede="Count a whole warehouse, a row or a list of positions. Differences are highlighted on the sheet and on the racks. Nothing changes in stock until a director approves the count."
        actions={
          <Link className="btn secondary" href={`/warehouse?wh=${wh.id}`}>
            Back to the racks
          </Link>
        }
      />
      <Flash sp={sp} />
      <div className="dash">
        {can(u.role, "editWarehouse") && (
          <Panel className="s4" title="Start a count">
            <form action={startCountAction} className="stack">
              <input type="hidden" name="warehouseId" value={wh.id} />
              <label>
                What to count
                <select name="rowId" defaultValue="">
                  <option value="">All of {wh.name}</option>
                  {v.rows.map((r) => (
                    <option key={r.row.id} value={r.row.id}>
                      Row {r.row.label}, {r.total} positions
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Or just these positions
                <input name="positions" placeholder="A-03-2, B-11-1" />
              </label>
              <p className="small muted">A spot check of a few positions is quicker than a full row. Write each as row, bay and level.</p>
              <button>Start the count</button>
            </form>
          </Panel>
        )}
        <Panel className={can(u.role, "editWarehouse") ? "s8" : "s12"} title="Count history" sub={avg != null ? `Average accuracy of approved counts: ${pct(avg, 1)}` : "Accuracy is the share of positions found as the system expected."}>
          {counts.length ? (
            <Table>
              <thead>
                <tr>
                  <th>Count</th>
                  <th>Started</th>
                  <th>What</th>
                  <th>Status</th>
                  <th className="num">Accuracy</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {counts.map(({ count: c, row }) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/warehouse/counts/${c.id}`}>Count {c.id}</Link>
                    </td>
                    <td>{shortDate(new Date(c.createdAt).toISOString().slice(0, 10))}</td>
                    <td>{c.scope === "row" ? `Row ${row?.label}` : c.scope === "positions" ? "Chosen positions" : "Whole warehouse"}</td>
                    <td>
                      <Pill tone={COUNT_STATUS[c.status]?.tone ?? ""}>{COUNT_STATUS[c.status]?.label ?? c.status}</Pill>
                    </td>
                    <td className="num">{c.accuracyPct != null ? pct(c.accuracyPct, 1) : "–"}</td>
                    <td className="small">{c.decidedBy ?? c.submittedBy ?? c.startedBy}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty>No counts yet. Start one for a row to check the racks against the system.</Empty>
          )}
        </Panel>
      </div>
    </>
  );
}
