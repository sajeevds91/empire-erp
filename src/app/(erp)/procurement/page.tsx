import { getDb } from "@/db/client";
import { packSizes } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { kes, Meter, num, PageHead, Panel, Pill, shortDate, Stat, Table, Tabs } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { availableOn, CLEARANCE_LABEL, type Clearance } from "@/domain/inbound";
import { allBoms, listPackaging, listPos, listSuppliers, PACKAGING_KINDS, SUPPLIER_KINDS } from "@/services/procurement";
import { createPoAction, itemPhotoAction, poShippingAction, poStepAction, receiveLineAction, savePackagingAction, saveSupplierAction, setBomAction } from "@/app/actions/v2";

export const metadata = { title: "Packaging and POs" };

const TABS = [
  { key: "stock", label: "Packaging stock", href: "/procurement" },
  { key: "pos", label: "Purchase orders", href: "/procurement?tab=pos" },
  { key: "bom", label: "Bill of materials", href: "/procurement?tab=bom" },
  { key: "suppliers", label: "Suppliers", href: "/procurement?tab=suppliers" },
];
const ETIMS_TONE: Record<string, "good" | "warn" | "bad"> = { registered: "good", pending: "warn", not_registered: "bad" };
const qty = (n: number) => num(n, n < 10 && n % 1 ? 2 : 0);
const PHOTO_TYPES = "image/jpeg,image/png,image/webp";

/** A small photo that opens full size; a dashed box when there is none. */
function Thumb({ k, alt }: { k: string | null | undefined; alt: string }) {
  if (!k) return <span className="thumb none">No photo</span>;
  return (
    <a href={`/api/files/${k}`} target="_blank" rel="noopener" className="thumb" title={`${alt}: open full size`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/api/files/${k}`} alt={alt} width={64} height={48} loading="lazy" />
    </a>
  );
}

type PoRow = Awaited<ReturnType<typeof listPos>>[number];

/** One PO's lines: the item's reference picture beside the photo of what was delivered. */
function PoLines({ p, edit, today }: { p: PoRow; edit: boolean; today: string }) {
  const got = p.lines.filter((l) => l.line.receivedQty !== null).length;
  return (
    <section className="panel po-lines" id={`po-${p.po.id}`}>
      <div className="panel-head">
        <h3>
          {p.po.poNo} <span className="muted small">{p.supplier.name}</span>
        </h3>
        <span className="more small">
          {p.po.status === "received" ? (
            <Pill tone="good">Received {shortDate(p.po.receivedOn)}</Pill>
          ) : (
            <Pill tone={got ? "warn" : "info"}>
              {got} of {p.lines.length} lines in
            </Pill>
          )}
        </span>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th>Should look like</th>
              <th className="n">Ordered</th>
              <th>Received</th>
              <th>Delivered</th>
            </tr>
          </thead>
          <tbody>
            {p.lines.map(({ line: l, item }) => (
              <tr key={l.id}>
                <td>
                  {item.name}
                  <div className="small muted">{item.code}</div>
                </td>
                <td>
                  <Thumb k={item.photoKey} alt={`Reference photo of ${item.name}`} />
                </td>
                <td className="n nowrap">
                  {qty(l.qty)} {item.unit}
                </td>
                <td>
                  {l.receivedQty !== null ? (
                    <>
                      <b>
                        {qty(l.receivedQty)} {item.unit}
                      </b>
                      {l.receivedQty < l.qty && <span className="warn-ink small"> short {qty(l.qty - l.receivedQty)}</span>}
                      <div className="small muted">
                        {shortDate(l.receivedOn)}
                        {l.receivedBy ? `, ${l.receivedBy}` : ""}
                      </div>
                    </>
                  ) : edit && p.po.status === "ordered" ? (
                    <form action={receiveLineAction} className="receive-form">
                      <input type="hidden" name="poId" value={p.po.id} />
                      <input type="hidden" name="lineId" value={l.id} />
                      <input type="hidden" name="on" value={today} />
                      <label className="small">
                        Qty in
                        <input name="qty" type="number" step="any" min="0" defaultValue={l.qty} required aria-label={`Quantity of ${item.name} received`} />
                      </label>
                      <label className="small">
                        Photo of the goods
                        <input name="photo" type="file" accept={PHOTO_TYPES} capture="environment" required />
                      </label>
                      <button className="small">Receive line</button>
                    </form>
                  ) : (
                    <span className="muted small">Waiting</span>
                  )}
                </td>
                <td>{l.receivedQty !== null ? <Thumb k={l.photoKey} alt={`Delivery photo of ${item.name} on ${p.po.poNo}`} /> : <span className="muted small">–</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Local or import, and an import's shipping. Import fields are ignored for a local order. */
function ShippingFields({ po }: { po?: { sourcing: string; origin: string | null; port: string | null; shipDate: string | null; eta: string | null; clearance: string } }) {
  return (
    <>
      <div className="row">
        <label>
          Bought
          <select name="sourcing" defaultValue={po?.sourcing ?? "local"}>
            <option value="local">Locally</option>
            <option value="import">Imported</option>
          </select>
        </label>
        <label>
          Origin, if imported
          <input name="origin" defaultValue={po?.origin ?? ""} placeholder="Ningbo, China" />
        </label>
        <label>
          Port
          <input name="port" defaultValue={po?.port ?? ""} placeholder="Mombasa" />
        </label>
      </div>
      <div className="row">
        <label>
          Ship date
          <input type="date" name="shipDate" defaultValue={po?.shipDate ?? ""} />
        </label>
        <label>
          ETA at the port
          <input type="date" name="eta" defaultValue={po?.eta ?? ""} />
        </label>
        <label>
          Customs
          <select name="clearance" defaultValue={po?.clearance ?? "pending"}>
            {(Object.keys(CLEARANCE_LABEL) as Clearance[]).map((c) => (
              <option key={c} value={c}>
                {CLEARANCE_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
      </div>
    </>
  );
}

export default async function ProcurementPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const tab = TABS.some((t) => t.key === sp.tab) ? sp.tab! : "stock";
  const edit = can(u.role, "editProcurement");
  const [items, pos, suppliers, boms, packs] = await Promise.all([listPackaging(db), listPos(db), listSuppliers(db), allBoms(db), db.select().from(packSizes)]);
  const today = todayIso();
  const incoming = (itemId: number) => pos.filter((p) => p.po.status === "ordered").flatMap((p) => p.lines).filter((l) => l.item.id === itemId && l.line.receivedQty === null).reduce((s, l) => s + l.line.qty, 0);
  const packagingSuppliers = suppliers.filter((s) => s.kind === "packaging");
  return (
    <>
      <PageHead title="Packaging and purchase orders" lede="Shop orders can't be released until their packaging is in stock. Each line is received with a photo of the goods, checked against the item's reference picture. That adds the stock and unblocks waiting shop orders; the last line in drafts the supplier bill." />
      <Flash sp={sp} />
      <Tabs tabs={TABS} current={tab} />

      {tab === "stock" && (
        <>
          <div className="grid" style={{ marginBottom: 16 }}>
            <div className="panel"><Stat label="Items" value={num(items.length)} /></div>
            <div className="panel"><Stat label="At or below reorder level" value={num(items.filter((i) => i.low).length)} tone={items.some((i) => i.low) ? "warn" : undefined} /></div>
            <div className="panel"><Stat label="Stock value" value={kes(items.reduce((s, i) => s + i.item.onHand * i.item.unitCost, 0))} /></div>
            <div className="panel"><Stat label="Purchase orders on the way" value={num(pos.filter((p) => p.po.status === "ordered").length)} /></div>
          </div>
          <Table>
            <thead>
              <tr>
                <th>Photo</th>
                <th>Item</th>
                <th>Kind</th>
                <th style={{ width: "28%" }}>On hand against reorder level</th>
                <th className="n">On order</th>
                <th className="n">Unit cost</th>
                <th>Supplier</th>
              </tr>
            </thead>
            <tbody>
              {items.map(({ item: i, supplier, low }) => (
                <tr key={i.id}>
                  <td>
                    <Thumb k={i.photoKey} alt={`Reference photo of ${i.name}`} />
                  </td>
                  <td>
                    {i.name}
                    <div className="small muted">{i.code}</div>
                  </td>
                  <td className="small">{i.kind.replace("_", " ")}</td>
                  <td>
                    <Meter name={`${qty(i.onHand)} ${i.unit}`} value={i.onHand} max={Math.max(i.reorderLevel * 3, i.onHand, 1)} label={low ? "Low" : "OK"} sub={`Reorder at ${qty(i.reorderLevel)}`} />
                  </td>
                  <td className="n">{incoming(i.id) ? qty(incoming(i.id)) : "–"}</td>
                  <td className="n">{kes(i.unitCost, i.unitCost < 10 ? 2 : 0)}</td>
                  <td className="small">{supplier?.name ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          {edit && (
            <Panel title="Reference photo for an item">
              <form action={itemPhotoAction} className="inline">
                <label>
                  Item
                  <select name="itemId" required>
                    {items.map((i) => (
                      <option key={i.item.id} value={i.item.id}>
                        {i.item.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Photo, JPG, PNG or WebP up to 8 MB
                  <input name="photo" type="file" accept={PHOTO_TYPES} required />
                </label>
                <button className="secondary">Save photo</button>
              </form>
              <p className="small muted">Deliveries are checked against this picture when each PO line is received.</p>
            </Panel>
          )}
          {edit && (
            <Panel title="Add or change an item">
              <form action={savePackagingAction} className="inline">
                <label>
                  Change
                  <select name="id" defaultValue="">
                    <option value="">New item</option>
                    {items.map((i) => (
                      <option key={i.item.id} value={i.item.id}>
                        {i.item.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Code
                  <input name="code" required style={{ width: 110 }} />
                </label>
                <label>
                  Name
                  <input name="name" required />
                </label>
                <label>
                  Kind
                  <select name="kind">
                    {PACKAGING_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k.replace("_", " ")}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Unit
                  <input name="unit" defaultValue="pcs" style={{ width: 70 }} />
                </label>
                <label>
                  On hand
                  <input name="onHand" type="number" step="0.001" style={{ width: 110 }} />
                </label>
                <label>
                  Reorder level
                  <input name="reorderLevel" type="number" step="0.001" style={{ width: 110 }} />
                </label>
                <label>
                  Unit cost, KES
                  <input name="unitCost" type="number" step="0.0001" style={{ width: 110 }} />
                </label>
                <label>
                  Supplier
                  <select name="supplierId">
                    <option value="">None</option>
                    {packagingSuppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button>Save item</button>
              </form>
            </Panel>
          )}
        </>
      )}

      {tab === "pos" && (
        <>
          <Table>
            <thead>
              <tr>
                <th>PO</th>
                <th>Supplier</th>
                <th>Lines</th>
                <th className="n">Total</th>
                <th>Expected</th>
                <th>Status</th>
                {edit && <th>Next step</th>}
              </tr>
            </thead>
            <tbody>
              {pos.map((p) => (
                <tr key={p.po.id} className={p.po.status === "received" ? "dim" : ""}>
                  <td className="nowrap">
                    {p.po.poNo}
                    {p.po.notes && <div className="small muted">{p.po.notes}</div>}
                  </td>
                  <td>{p.supplier.name}</td>
                  <td className="small">
                    {p.lines.map((l) => (
                      <div key={l.line.id}>
                        {qty(l.line.qty)} {l.item.unit} {l.item.name}
                      </div>
                    ))}
                  </td>
                  <td className="n">{kes(p.total)}</td>
                  <td className={`nowrap ${p.po.status === "ordered" && p.po.expectedOn && p.po.expectedOn < today ? "worse" : ""}`}>
                    {p.po.status === "received" ? `Received ${shortDate(p.po.receivedOn)}` : p.po.sourcing === "import" ? `Usable ${shortDate(availableOn(p.po))}` : shortDate(p.po.expectedOn)}
                    {p.po.sourcing === "import" && (
                      <div className="small muted po-ship">
                        <Pill tone="info">Import</Pill> {p.po.origin} to {p.po.port}
                        {p.po.shipDate ? `, shipped ${shortDate(p.po.shipDate)}` : ""}, ETA {shortDate(p.po.eta)}, {CLEARANCE_LABEL[p.po.clearance as Clearance] ?? p.po.clearance}
                      </div>
                    )}
                  </td>
                  <td>
                    <Pill tone={p.po.status === "received" ? "good" : p.po.status === "ordered" ? "info" : ""}>{p.po.status === "draft" ? "Draft" : p.po.status === "ordered" ? "Ordered" : "Received"}</Pill>
                  </td>
                  {edit && (
                    <td>
                      {p.po.status === "draft" && (
                        <form action={poStepAction}>
                          <input type="hidden" name="id" value={p.po.id} />
                          <input type="hidden" name="step" value="ordered" />
                          <button className="small secondary">Mark sent</button>
                        </form>
                      )}
                      {p.po.status === "ordered" && (
                        <a className="btn small" href={`#po-${p.po.id}`}>
                          Receive lines
                        </a>
                      )}
                      {p.po.status !== "received" && (
                        <details className="more-form">
                          <summary>Shipping</summary>
                          <form action={poShippingAction} className="stack">
                            <input type="hidden" name="id" value={p.po.id} />
                            <ShippingFields po={p.po} />
                            <button className="small">Save shipping</button>
                          </form>
                        </details>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
          {(() => {
            const open = pos.filter((p) => p.po.status === "ordered");
            const done = pos.filter((p) => p.po.status === "received").slice(0, 4);
            return (
              <>
                <h2 className="section-title mt">Receiving, line by line</h2>
                <p className="muted small section-lede">Each line needs a photo of what arrived. Check it against the reference picture before receiving: the quantity goes into stock, and the last line in closes the PO and drafts its bill.</p>
                {open.length ? open.map((p) => <PoLines key={p.po.id} p={p} edit={edit} today={today} />) : <p className="muted">No purchase order is waiting for goods.</p>}
                {done.length > 0 && (
                  <details className="lot-table recent-pos">
                    <summary>Recently received, with their delivery photos</summary>
                    {done.map((p) => (
                      <PoLines key={p.po.id} p={p} edit={false} today={today} />
                    ))}
                  </details>
                )}
              </>
            );
          })()}
          {edit && (
            <Panel title="New purchase order">
              <form action={createPoAction} className="stack">
                <div className="row">
                  <label>
                    Supplier
                    <select name="supplierId" required>
                      {packagingSuppliers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Expected
                    <input type="date" name="expectedOn" />
                  </label>
                  <label style={{ flex: 1 }}>
                    Note
                    <input name="notes" />
                  </label>
                </div>
                <ShippingFields />
                {[0, 1, 2].map((i) => (
                  <div className="row" key={i}>
                    <label style={{ flex: 2 }}>
                      Item {i + 1}
                      <select name={`item${i}`} defaultValue="">
                        <option value="">{i ? "None" : "Choose an item"}</option>
                        {items.map((it) => (
                          <option key={it.item.id} value={it.item.id}>
                            {it.item.name} ({it.item.unit})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ flex: 1 }}>
                      Quantity
                      <input name={`qty${i}`} type="number" step="0.001" />
                    </label>
                    <label style={{ flex: 1 }}>
                      Unit cost, KES
                      <input name={`cost${i}`} type="number" step="0.0001" />
                    </label>
                  </div>
                ))}
                <div>
                  <button>Draft purchase order</button>
                </div>
              </form>
            </Panel>
          )}
        </>
      )}

      {tab === "bom" && (
        <>
          <div className="grid">
            {packs.map((p) => {
              const lines = boms.filter((b) => b.bom.packSizeId === p.id);
              return (
                <Panel key={p.id} title={p.name}>
                  <p className="small muted">
                    {p.code}, {p.netKg} kg of tea a unit
                  </p>
                  {lines.length === 0 ? (
                    <p className="small worse">No bill of materials: shop orders for this pack can&apos;t check packaging.</p>
                  ) : (
                    <ul className="list-plain">
                      {lines.map((l) => (
                        <li key={l.bom.id}>
                          <span className="small">{l.item.name}</span>
                          <span className="when num">
                            {qty(l.bom.qtyPerUnit)} {l.item.unit}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              );
            })}
          </div>
          {edit && (
            <Panel title="Set a line">
              <form action={setBomAction} className="inline">
                <label>
                  Pack
                  <select name="packSizeId">
                    {packs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Item
                  <select name="itemId">
                    {items.map((i) => (
                      <option key={i.item.id} value={i.item.id}>
                        {i.item.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Quantity a unit
                  <input name="qtyPerUnit" type="number" step="0.0001" required />
                </label>
                <button>Save line</button>
                <span className="hint">Enter 0 to remove the line.</span>
              </form>
            </Panel>
          )}
        </>
      )}

      {tab === "suppliers" && (
        <>
          <Table>
            <thead>
              <tr>
                <th>Supplier</th>
                <th>Kind</th>
                <th>KRA PIN</th>
                <th>eTIMS</th>
                <th>Contact</th>
              </tr>
            </thead>
            <tbody>
              {suppliers.map((s) => (
                <tr key={s.id}>
                  <td>
                    {s.name}
                    <div className="small muted">{s.code}</div>
                  </td>
                  <td>{s.kind}</td>
                  <td className="small">{s.kraPin ?? "–"}</td>
                  <td>
                    <Pill tone={ETIMS_TONE[s.etimsStatus]}>{s.etimsStatus.replace("_", " ")}</Pill>
                  </td>
                  <td className="small">{[s.contact, s.phone].filter(Boolean).join(", ") || "–"}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          {edit && (
            <Panel title="Add a supplier">
              <form action={saveSupplierAction} className="inline">
                <label>
                  Code
                  <input name="code" required style={{ width: 110 }} />
                </label>
                <label>
                  Name
                  <input name="name" required />
                </label>
                <label>
                  Kind
                  <select name="kind">
                    {SUPPLIER_KINDS.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                <label>
                  KRA PIN
                  <input name="kraPin" style={{ width: 130 }} />
                </label>
                <label>
                  eTIMS
                  <select name="etimsStatus">
                    <option value="registered">Registered</option>
                    <option value="pending">Pending</option>
                    <option value="not_registered">Not registered</option>
                  </select>
                </label>
                <label>
                  Phone
                  <input name="phone" />
                </label>
                <button>Save supplier</button>
              </form>
            </Panel>
          )}
        </>
      )}
    </>
  );
}
