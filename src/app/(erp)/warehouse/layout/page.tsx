import Link from "next/link";
import { getDb } from "@/db/client";
import { teaStandards } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { Flash } from "@/app/_ui/flash";
import { Empty, num, PageHead, Panel, Table, Tabs } from "@/app/_ui/ui";
import { listWarehouses, warehouseView } from "@/services/warehouse";
import { addRowAction, addWarehouseAction, updateRowAction } from "@/app/actions/warehouse";

export const metadata = { title: "Rack layout" };

export default async function LayoutPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  await requireUser("editSettings");
  const db = await getDb();
  const [whs, standards] = await Promise.all([listWarehouses(db), db.select().from(teaStandards).orderBy(teaStandards.code)]);
  const wh = whs.find((w) => String(w.id) === sp.wh) ?? whs[0];
  const v = wh ? await warehouseView(db, wh.id) : null;
  const zoneSelect = (name: string, value: number | null, form?: string) => (
    <select name={name} form={form} defaultValue={value ?? ""} aria-label="Zone">
      <option value="">Any standard</option>
      {standards.map((s) => (
        <option key={s.id} value={s.id}>
          {s.code}
        </option>
      ))}
    </select>
  );
  return (
    <>
      <PageHead
        title="Rack layout"
        lede="Warehouses hold rows of racking; each row has bays along it and levels up it. Zone a row for one standard to keep that tea together. A row can't shrink past pallets already on it."
        actions={
          wh && (
            <Link className="btn secondary" href={`/warehouse?wh=${wh.id}`}>
              Back to the racks
            </Link>
          )
        }
      />
      <Flash sp={sp} />
      {whs.length > 1 && <Tabs current={String(wh!.id)} tabs={whs.map((w) => ({ key: String(w.id), href: `/warehouse/layout?wh=${w.id}`, label: w.name }))} />}
      <div className="dash">
        <Panel className="s8" title={wh ? `Rows in ${wh.name}` : "Rows"}>
          {v && v.rows.length ? (
            <Table>
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Bays</th>
                  <th>Levels</th>
                  <th>Zone</th>
                  <th className="num">Pallets on it</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {v.rows.map((r) => (
                  <tr key={r.row.id}>
                    <td>
                      <b>{r.row.label}</b>
                    </td>
                    <td>
                      <form action={updateRowAction} id={`row-${r.row.id}`}>
                        <input type="hidden" name="warehouseId" value={wh!.id} />
                        <input type="hidden" name="rowId" value={r.row.id} />
                      </form>
                      <input form={`row-${r.row.id}`} name="bays" type="number" min="1" max="60" defaultValue={r.row.bays} aria-label={`Row ${r.row.label} bays`} style={{ width: 72 }} />
                    </td>
                    <td>
                      <input form={`row-${r.row.id}`} name="levels" type="number" min="1" max="20" defaultValue={r.row.levels} aria-label={`Row ${r.row.label} levels`} style={{ width: 72 }} />
                    </td>
                    <td>{zoneSelect("zoneStandardId", r.row.zoneStandardId, `row-${r.row.id}`)}</td>
                    <td className="num">{num(r.used)}</td>
                    <td>
                      <button form={`row-${r.row.id}`} className="secondary small">
                        Save
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty>{wh ? "No rows yet. Add the first one." : "Add a warehouse first."}</Empty>
          )}
        </Panel>
        <div className="s4 stack">
          {wh && (
            <Panel title="Add a row">
              <form action={addRowAction} className="stack">
                <input type="hidden" name="warehouseId" value={wh.id} />
                <div className="inline">
                  <label>
                    Label
                    <input name="label" required placeholder="E" style={{ width: 70 }} />
                  </label>
                  <label>
                    Bays
                    <input name="bays" type="number" min="1" max="60" defaultValue={20} required style={{ width: 70 }} />
                  </label>
                  <label>
                    Levels
                    <input name="levels" type="number" min="1" max="20" defaultValue={10} required style={{ width: 70 }} />
                  </label>
                </div>
                <label>Zone {zoneSelect("zoneStandardId", null)}</label>
                <button>Add row</button>
              </form>
            </Panel>
          )}
          <Panel title="Add a warehouse">
            <form action={addWarehouseAction} className="stack">
              <div className="inline">
                <label>
                  Code
                  <input name="code" required placeholder="NBO" style={{ width: 80 }} />
                </label>
                <label>
                  Name
                  <input name="name" required placeholder="Nairobi store" />
                </label>
              </div>
              <button className="secondary">Add warehouse</button>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
