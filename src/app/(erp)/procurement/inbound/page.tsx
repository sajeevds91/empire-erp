import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { Empty, kg, num, PageHead, Panel, Pill, shortDate, Stat, Table } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { CLEARANCE_LABEL, MATERIAL_LABEL, type Clearance, type MaterialStatus } from "@/domain/inbound";
import { inboundVsPlan } from "@/services/inbound";

export const metadata = { title: "Inbound vs plan" };

const TONE: Record<MaterialStatus, "good" | "info" | "warn" | "bad"> = {
  in_stock: "good",
  local_in_time: "info",
  import_in_time: "info",
  local_late: "warn",
  import_late: "warn",
  short: "bad",
};

/** Packaging in stock and on order against every planned job, and what a late delivery does to the order. */
export default async function InboundPage() {
  await requireUser();
  const db = await getDb();
  const today = todayIso();
  const v = await inboundVsPlan(db, today);
  const pushed = v.jobs.filter((j) => j.plan.delayDays > 0).length;
  const short = v.jobs.filter((j) => j.plan.status === "short").length;
  const atRisk = v.orders.filter((o) => o.atRisk).length;
  const imports = v.pos.filter((p) => p.po.sourcing === "import");

  return (
    <>
      <PageHead
        title="Inbound vs plan"
        lede="Each planned job takes packaging from stock first, then from what is on order, most urgent job first. A local order counts from its promised date. An import counts from its ETA plus customs and the road from the port. A late delivery moves the job back, and the order with it."
        actions={
          <Link className="btn secondary" href="/procurement?tab=pos">
            Purchase orders
          </Link>
        }
      />
      <div className="stats book-stats">
        <Stat label="Planned jobs" value={num(v.jobs.length)} sub={`${num(v.jobs.filter((j) => j.plan.status === "in_stock").length)} covered by stock`} />
        <Stat label="Pushed back" value={num(pushed)} sub={pushed ? "Waiting on a late delivery" : "Every delivery lands in time"} tone={pushed ? "warn" : undefined} />
        <Stat label="Orders at risk" value={num(atRisk)} sub={short ? `${short} ${short === 1 ? "job needs" : "jobs need"} packaging nobody has ordered` : "Of missing their ship"} tone={atRisk ? "bad" : undefined} />
        <Stat label="Imports on the way" value={num(imports.length)} sub={imports.length ? `Next usable ${shortDate(imports.map((p) => p.availableOn ?? "9999").sort()[0])}` : "None open"} />
      </div>

      <Panel title="Orders" sub="At risk first, then by cargo cut-off">
        {v.orders.length ? (
          <div className="stack-table">
            <Table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Jobs</th>
                  <th>Cargo cut-off</th>
                  <th>Packed by</th>
                  <th>Outlook</th>
                </tr>
              </thead>
              <tbody>
                {v.orders.map((o) => (
                  <tr key={o.order.id}>
                    <td>
                      <Link href={`/orders/${o.order.id}`}>
                        <b>{o.order.orderNo}</b>
                      </Link>
                      <div className="small muted">{o.customer.name}</div>
                    </td>
                    <td data-label="Jobs">
                      {o.jobs}
                      {o.lateJobs > 0 && <span className="small muted">, {o.lateJobs} waiting</span>}
                    </td>
                    <td data-label="Cargo cut-off">{shortDate(o.cutoff, true)}</td>
                    <td data-label="Packed by">{o.finalOn ? shortDate(o.finalOn, true) : <span className="muted">Not until packaging is ordered</span>}</td>
                    <td>{o.atRisk ? <Pill tone="bad">At risk</Pill> : <Pill tone="good">On time</Pill>}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        ) : (
          <Empty>No planned jobs are waiting to start.</Empty>
        )}
      </Panel>

      <Panel title="Jobs" sub="At risk first, then by start">
        {v.jobs.length ? (
          <div className="stack-table">
            <Table>
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Packaging</th>
                  <th>Waits for</th>
                  <th>Start</th>
                  <th>Finish</th>
                </tr>
              </thead>
              <tbody>
                {v.jobs.map(({ job: s, order, customer, blend, pack, plan }) => (
                  <tr key={s.id}>
                    <td>
                      <Link href={`/production/${s.id}`}>
                        <b>{s.shopOrderNo}</b>
                      </Link>
                      <div className="small muted">
                        {customer.name}, {order.orderNo}: {kg(s.kg)} {blend.code}, {pack.name}
                      </div>
                    </td>
                    <td data-label="Packaging">
                      <Pill tone={TONE[plan.status]}>{MATERIAL_LABEL[plan.status]}</Pill>
                      {plan.readyOn && plan.status !== "in_stock" && <div className="small muted">All in {shortDate(plan.readyOn, true)}</div>}
                    </td>
                    <td data-label="Waits for" className="small">
                      {plan.from.length ? (
                        plan.from.map((f) => (
                          <div key={`${f.poNo}${f.on}`}>
                            {f.poNo}, {f.sourcing === "import" ? "import" : "local"}, {shortDate(f.on)}
                          </div>
                        ))
                      ) : plan.status === "short" ? (
                        <span className="worse">Packaging not on order</span>
                      ) : (
                        <span className="muted">Nothing, it&apos;s in stock</span>
                      )}
                    </td>
                    <td data-label="Start">
                      {plan.newStart ? (
                        <>
                          <b>{shortDate(plan.newStart, true)}</b>
                          {plan.delayDays > 0 && (
                            <div className="small worse">
                              {plan.delayDays} {plan.delayDays === 1 ? "day" : "days"} later than planned
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="muted">Can&apos;t start</span>
                      )}
                    </td>
                    <td data-label="Finish">
                      {plan.newFinish ? shortDate(plan.newFinish, true) : "–"}
                      <div className="small muted">Cut-off {shortDate(s.cargoCutoffOn)}</div>
                      {plan.atRisk && <Pill tone="bad">Misses cut-off</Pill>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        ) : (
          <Empty>No planned jobs are waiting to start.</Empty>
        )}
      </Panel>

      <Panel title="Imports on the way" sub="Usable from the ETA plus customs and the road from the port">
        {imports.length ? (
          <div className="stack-table">
            <Table>
              <thead>
                <tr>
                  <th>Purchase order</th>
                  <th>From</th>
                  <th>Shipped</th>
                  <th>ETA</th>
                  <th>Customs</th>
                  <th>Usable</th>
                </tr>
              </thead>
              <tbody>
                {imports.map((p) => (
                  <tr key={p.po.id}>
                    <td>
                      <b>{p.po.poNo}</b>
                      <div className="small muted">{p.supplier.name}</div>
                    </td>
                    <td data-label="From">
                      {p.po.origin} to {p.po.port}
                    </td>
                    <td data-label="Shipped">{shortDate(p.po.shipDate, true)}</td>
                    <td data-label="ETA">{shortDate(p.po.eta, true)}</td>
                    <td data-label="Customs">{CLEARANCE_LABEL[p.po.clearance as Clearance] ?? p.po.clearance}</td>
                    <td data-label="Usable">
                      <b>{shortDate(p.availableOn, true)}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        ) : (
          <Empty>No imports are on order. Mark a purchase order as imported under its Shipping details.</Empty>
        )}
      </Panel>
    </>
  );
}
