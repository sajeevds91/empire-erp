import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { num, PageHead, Panel, Pill, SHIPMENT_TONE, shortDate, Stat, Table } from "@/app/_ui/ui";
import { addDays, daysBetween, todayIso } from "@/domain/dates";
import { EXPORT_DOCS } from "@/domain/finance";
import { listSuppliers } from "@/services/procurement";
import { listShipments, ordersReadyToShip, SHIPMENT_LABELS } from "@/services/shipping";
import { createShipmentAction } from "@/app/actions/v2";
import { IsoCalendar } from "@/app/_ui/iso-calendar";
import { containersPackedByDay } from "@/services/containers";

export const metadata = { title: "Shipments" };

export default async function ShipmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const today = todayIso();
  const [rows, forwarders, ready] = await Promise.all([listShipments(db), listSuppliers(db, "forwarder"), ordersReadyToShip(db)]);
  const packed = await containersPackedByDay(db, addDays(today, -364), today);
  const open = rows.filter((r) => !["shipped", "arrived"].includes(r.shipment.status));
  const atSea = rows.filter((r) => r.shipment.status === "shipped");
  // A year of history is too long a table: show live work and the last 60 days unless asked.
  const showAll = sp.all === "1";
  const recent = addDays(today, -60);
  const shown = showAll ? rows : rows.filter((r) => r.shipment.status !== "arrived" || (r.shipment.eta ?? r.shipment.cutoffOn ?? today) >= recent);
  return (
    <>
      <PageHead title="Shipments" lede="Each container needs the five export documents recorded before it can be marked shipped. Marking it shipped moves the orders on and raises the invoices." />
      <Flash sp={sp} />
      <div className="grid" style={{ marginBottom: 16 }}>
        <div className="panel"><Stat label="Being prepared" value={num(open.length)} sub={`${num(open.reduce((s, r) => s + r.kg, 0))} kg`} /></div>
        <div className="panel"><Stat label="At sea" value={num(atSea.length)} /></div>
        <div className="panel"><Stat label="Documents missing" value={num(open.reduce((s, r) => s + r.missing.length, 0))} tone={open.some((r) => r.missing.length) ? "warn" : undefined} sub="Across open shipments" /></div>
        <div className="panel"><Stat label="Orders not on a shipment" value={num(ready.length)} sub="Allocated or further" /></div>
      </div>
      <Panel title="Containers packed, last 52 weeks">
        <IsoCalendar days={packed.map((p) => ({ day: p.day, value: p.containers, note: p.shipments.slice(0, 3).join(", ") }))} unit="container" unitPlural="containers" today={today} label="Containers packed per day" />
      </Panel>
      <Table>
        <thead>
          <tr>
            <th>Shipment</th>
            <th>Destination</th>
            <th>Container</th>
            <th>Vessel</th>
            <th>Cut-off</th>
            <th>ETD and ETA</th>
            <th className="n">Kg</th>
            <th>Documents</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const s = r.shipment;
            const left = s.cutoffOn ? daysBetween(today, s.cutoffOn) : null;
            const closed = ["shipped", "arrived"].includes(s.status);
            return (
              <tr key={s.id}>
                <td className="nowrap">
                  <Link href={`/shipments/${s.id}`}>{s.shipmentNo}</Link>
                  <div className="small muted">{r.orders.map((o) => o.customer.name).join(", ") || "No orders yet"}</div>
                </td>
                <td>{s.destination ?? "–"}</td>
                <td className="nowrap">
                  {s.containerSize} ft
                  <div className="small muted">{s.containerNo ?? "No number yet"}</div>
                </td>
                <td>
                  {s.vessel ?? "–"}
                  <div className="small muted">{r.forwarder?.name}</div>
                </td>
                <td className={`nowrap ${!closed && left !== null && left <= 3 ? "worse" : ""}`}>
                  {shortDate(s.cutoffOn)}
                  {!closed && left !== null && <div className="small">{left < 0 ? "passed" : left === 0 ? "today" : `in ${left} d`}</div>}
                </td>
                <td className="nowrap small">
                  {shortDate(s.etd)} to {shortDate(s.eta)}
                </td>
                <td className="n">{num(r.kg)}</td>
                <td>{r.missing.length === 0 ? <Pill tone="good">All 5</Pill> : <Pill tone="warn">{EXPORT_DOCS.length - r.missing.length} of 5</Pill>}</td>
                <td>
                  <Pill tone={SHIPMENT_TONE[s.status]}>{SHIPMENT_LABELS[s.status]}</Pill>
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      {rows.length > shown.length && (
        <p className="small muted" style={{ margin: "8px 0 16px" }}>
          Showing {shown.length} of {rows.length} shipments: everything open, and arrivals in the last 60 days. <a href="/shipments?all=1">Show all shipments</a>
        </p>
      )}
      {can(u.role, "editShipping") && (
        <Panel title="New shipment">
          <form action={createShipmentAction} className="inline">
            <label>
              Container
              <select name="containerSize" defaultValue="40">
                <option value="20">20 ft</option>
                <option value="40">40 ft</option>
                <option value="40HC">40 ft high cube</option>
              </select>
            </label>
            <label>
              Forwarder
              <select name="forwarderId">
                <option value="">Choose later</option>
                {forwarders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Destination
              <input name="destination" placeholder="Karachi" />
            </label>
            <label>
              Cargo cut-off
              <input type="date" name="cutoffOn" />
            </label>
            <label>
              ETD
              <input type="date" name="etd" />
            </label>
            <label>
              ETA
              <input type="date" name="eta" />
            </label>
            <button>Create shipment</button>
          </form>
        </Panel>
      )}
    </>
  );
}
