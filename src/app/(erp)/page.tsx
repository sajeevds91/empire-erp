import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { roleHome } from "@/lib/role-paths";
import { currentView } from "@/lib/view-server";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { AGE_COLORS, CashFlowChart, KiloFlow, MiniBars, StackBar } from "@/app/_ui/charts";
import { kg, Meter, money, num, Panel, Pill, shortDate, Stat, tonnes, usd } from "@/app/_ui/ui";
import { addDays, daysBetween } from "@/domain/dates";
import { AGEING_BUCKETS } from "@/domain/finance";
import { companyDashboard } from "@/services/dashboard";
import { listFollowUps } from "@/services/follow-ups";
import { STATUS_LABELS, type OrderStatus } from "@/services/orders";
import { SHIPMENT_LABELS } from "@/services/shipping";
import { IsoCalendar } from "@/app/_ui/iso-calendar";
import { Bars } from "@/app/_ui/bars";
import { stockByStandard } from "@/services/stock";
import { containersPackedByDay } from "@/services/containers";

import { pendingPurchases } from "@/services/buying";

export const metadata = { title: "Dashboard" };

const FLOW_LINKS: Record<string, string> = { bought: "/lots", stock: "/lots", allocated: "/orders", production: "/production", packed: "/shipments", shipped: "/shipments" };

/** The whole company on one page: where the kilos are, what is late or blocked, and what is owed. */
export default async function Dashboard({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  // Previewing another team: their home is the dashboard.
  const view = await currentView(u);
  if (view?.kind === "customer") redirect("/portal");
  if (view?.preview && roleHome(view.role) !== "/") redirect(roleHome(view.role));
  const db = await getDb();
  const finance = can(u.role, "viewFinance");
  const directors = can(u.role, "viewDirectors");
  const [d, due, buys] = await Promise.all([
    companyDashboard(db, { withPnl: directors }),
    listFollowUps(db, { dueBefore: new Date() }),
    can(u.role, "approvePurchase") ? pendingPurchases(db) : Promise.resolve([]),
  ]);
  const today = d.today;
  const [packed, byStd] = await Promise.all([containersPackedByDay(db, addDays(today, -181), today), stockByStandard(db, today)]);

  const blocked = d.production.load.reduce((s, m) => s + m.blocked, 0);
  const lateJobs = d.production.load.reduce((s, m) => s + m.late, 0);
  const breakdowns = d.production.load.filter((m) => m.breakdown);
  const overdueCompliance = d.compliance.filter((c) => c.dueOn < today);
  const attention: { text: string; href: string; tone: "bad" | "warn" }[] = [
    ...(buys.length ? [{ text: `${buys.length} tea purchase${buys.length > 1 ? "s" : ""} for stock waiting for your approval`, href: "/buying", tone: "warn" as const }] : []),
    ...breakdowns.map((m) => ({ text: `${m.machine.name} is down until ${shortDate(m.breakdown!.endsOn)}`, href: "/production/machines", tone: "bad" as const })),
    ...(lateJobs ? [{ text: `${lateJobs} shop order${lateJobs > 1 ? "s" : ""} will miss the cut-off`, href: "/production", tone: "bad" as const }] : []),
    ...(blocked ? [{ text: `${blocked} shop order${blocked > 1 ? "s" : ""} blocked`, href: "/production", tone: "warn" as const }] : []),
    ...(d.orders.late.length ? [{ text: `${d.orders.late.length} order${d.orders.late.length > 1 ? "s" : ""} past ship-by`, href: "/orders", tone: "bad" as const }] : []),
    ...(overdueCompliance.length ? [{ text: `${overdueCompliance.length} compliance item${overdueCompliance.length > 1 ? "s" : ""} overdue`, href: "/compliance", tone: "bad" as const }] : []),
    ...(finance && d.cash.noEtims ? [{ text: `${d.cash.noEtims} supplier bill${d.cash.noEtims > 1 ? "s" : ""} missing eTIMS`, href: "/finance?tab=bills", tone: "warn" as const }] : []),
    ...(d.stock.lowPackaging.length ? [{ text: `${d.stock.lowPackaging.length} packaging item${d.stock.lowPackaging.length > 1 ? "s" : ""} below reorder level`, href: "/procurement", tone: "warn" as const }] : []),
    ...(due.length ? [{ text: `${due.length} follow-up${due.length > 1 ? "s" : ""} due`, href: "/follow-ups", tone: "warn" as const }] : []),
  ];

  const statusOrder: OrderStatus[] = ["enquiry", "confirmed", "pi_issued", "allocated", "in_production", "packed"];
  const recv = d.cash.receivables;
  const pipe = d.leads.pipeline.filter((p) => !["won", "lost"].includes(p.stage));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Empire Kenya today</h1>
          <p className="lede">
            {new Date(`${today}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}
          </p>
        </div>
        {directors && (
          <div className="actions">
            <Link className="btn secondary" href="/directors">
              Directors&apos; P&amp;L
            </Link>
          </div>
        )}
      </div>
      <Flash sp={sp} />

      <KiloFlow
        title="Where the tea is"
        sub="Bought and shipped over the last 30 days; the rest is where it stands today"
        stages={d.flow.map((f) => ({ ...f, href: FLOW_LINKS[f.key] }))}
      />

      {attention.length > 0 && (
        <section className="panel" aria-label="Needs attention" style={{ padding: "12px 16px" }}>
          <div className="row">
            <b style={{ marginRight: 4 }}>Needs attention</b>
            {attention.map((a) => (
              <Link key={a.text} href={a.href} style={{ textDecoration: "none" }}>
                <Pill tone={a.tone}>{a.text}</Pill>
              </Link>
            ))}
          </div>
        </section>
      )}

      <div className="dash">
        <Panel className="s12" title="Containers packed, last 26 weeks" more={{ href: "/shipments", label: "Shipments" }}>
          <IsoCalendar days={packed.map((p) => ({ day: p.day, value: p.containers, note: p.shipments.slice(0, 3).join(", ") }))} unit="container" unitPlural="containers" today={today} label="Containers packed per day" />
        </Panel>

        <Panel className="s4" title="Stock" more={{ href: "/lots", label: "Auction and stock" }}>
          <div className="stats" style={{ marginBottom: 14 }}>
            <Stat label="Value at FIFO cost" value={usd(d.stock.value)} />
            <Stat label="On hand" value={tonnes(d.stock.kg)} sub={d.stock.pendingQc ? `${d.stock.pendingQc} lots waiting for QC` : "All lots tasted"} />
          </div>
          <p className="small muted" style={{ marginBottom: 6 }}>Age since the auction sale</p>
          <StackBar format={tonnes} parts={d.stock.buckets.map((b, i) => ({ label: b.label, value: b.kg, color: ["#3F6E31", "#BCD9AA", "#C49A52", "#7A4A22"][i] }))} />
          <p className="small muted" style={{ margin: "14px 0 6px" }}>Tea in stock by standard</p>
          <Bars
            format={tonnes}
            rows={byStd
              .filter((g) => g.kg > 0)
              .sort((a, b) => b.kg - a.kg)
              .map((g) => ({ label: g.standard?.code.replace(/^STD-/, "") ?? "No standard", value: g.kg, sub: `${g.lots.length} ${g.lots.length === 1 ? "lot" : "lots"}` }))}
            empty="No tea in stock yet."
          />
          {d.stock.lowPackaging.length > 0 && (
            <p className="small" style={{ marginTop: 12, marginBottom: 0 }}>
              Low packaging:{" "}
              {d.stock.lowPackaging.slice(0, 3).map((p, i) => (
                <span key={p.id}>
                  {i ? ", " : ""}
                  {p.name}
                </span>
              ))}
              {d.stock.lowPackaging.length > 3 ? ` and ${d.stock.lowPackaging.length - 3} more` : ""}
            </p>
          )}
        </Panel>

        <Panel className="s4" title="Order book" more={{ href: "/orders", label: "Orders" }}>
          <div className="stats" style={{ marginBottom: 10 }}>
            <Stat label="Open orders" value={num(d.orders.open)} sub={tonnes(d.orders.kg)} />
            <Stat label="Open value" value={usd(d.orders.value)} />
          </div>
          <MiniBars
            height={130}
            highlight={STATUS_LABELS.in_production}
            data={statusOrder.map((s) => ({ label: STATUS_LABELS[s].replace("Stock ", ""), value: d.orders.byStatus.get(s)?.count ?? 0, note: tonnes(d.orders.byStatus.get(s)?.kg ?? 0) }))}
          />
        </Panel>

        <Panel className="s4" title="Production load this week" more={{ href: "/production", label: "Production plan" }}>
          {d.production.load.map((m) => (
            <Meter
              key={m.machine.id}
              name={m.machine.name}
              value={m.utilisation}
              href="/production"
              sub={
                m.breakdown ? (
                  <span className="worse">Breakdown until {shortDate(m.breakdown.endsOn)}</span>
                ) : m.late || m.blocked ? (
                  <span>
                    {m.late ? <span className="worse">{m.late} late</span> : null}
                    {m.late && m.blocked ? ", " : ""}
                    {m.blocked ? `${m.blocked} blocked` : ""}
                  </span>
                ) : undefined
              }
            />
          ))}
          {d.production.unassigned > 0 && <p className="small worse">{d.production.unassigned} shop orders have no machine.</p>}
          <p className="hint" style={{ marginTop: 8, marginBottom: 0 }}>Planned hours against hours available after downtime, next 7 days.</p>
        </Panel>

        {finance && (
          <Panel className="s8" title="Cash" more={{ href: "/finance", label: "Finance" }}>
            <div className="stats" style={{ marginBottom: 12 }}>
              <Stat label="Receivables" value={usd(recv.outstanding)} />
              <Stat label="Overdue" value={usd(recv.overdue)} tone={recv.overdue > 0 ? "bad" : undefined} sub={recv.total["90+"] > 0 ? `${usd(recv.total["90+"])} over 90 days` : undefined} />
              <Stat label="Payables due in 14 days" value={usd(d.cash.payablesDue)} sub={`${d.cash.billsDue} bills`} />
              <Stat label="Net, next 8 weeks" value={usd(d.cash.weeks.at(-1)?.closing ?? 0)} tone={(d.cash.weeks.at(-1)?.closing ?? 0) < 0 ? "bad" : undefined} />
            </div>
            <CashFlowChart weeks={d.cash.weeks} height={210} />
            <div style={{ marginTop: 12 }}>
              <StackBar parts={AGEING_BUCKETS.map((b, i) => ({ label: b === "current" ? "Not yet due" : `${b} days late`, value: recv.total[b], color: AGE_COLORS[i] }))} />
            </div>
          </Panel>
        )}

        <Panel className={finance ? "s4" : "s8"} title="Shipments" more={{ href: "/shipments", label: "Shipments" }}>
          <p className="small muted" style={{ marginBottom: 4 }}>On the water</p>
          {d.shipping.inTransit.length === 0 && <p className="muted small">Nothing at sea.</p>}
          <ul className="list-plain">
            {d.shipping.inTransit.map((s) => (
              <li key={s.id}>
                <Link href={`/shipments/${s.id}`}>{s.shipmentNo}</Link>
                <span className="small">{s.destination}</span>
                <span className="when">ETA {shortDate(s.eta)}</span>
              </li>
            ))}
          </ul>
          <p className="small muted" style={{ margin: "14px 0 4px" }}>Next out</p>
          <ul className="list-plain">
            {d.shipping.nextOut.slice(0, 4).map((s) => {
              const left = s.cutoffOn ? daysBetween(today, s.cutoffOn) : null;
              return (
                <li key={s.id}>
                  <Link href={`/shipments/${s.id}`}>{s.shipmentNo}</Link>
                  <Pill tone={s.status === "loaded" ? "leaf" : "info"}>{SHIPMENT_LABELS[s.status]}</Pill>
                  <span className={`when ${left !== null && left <= 3 ? "worse" : ""}`}>{left === null ? "No cut-off" : left < 0 ? `Cut-off passed` : left === 0 ? "Cut-off today" : `Cut-off in ${left} d`}</span>
                </li>
              );
            })}
          </ul>
        </Panel>

        <Panel className="s3" title="People today" more={can(u.role, "viewPeople") ? { href: "/people", label: "Staff" } : undefined}>
          <div className="stats">
            <Stat label="Staff" value={num(d.people.headcount)} sub="Permanent and contract" />
            <Stat label="Casuals at work" value={`${num(d.people.casualsToday)} of ${num(d.people.casuals)}`} sub="From today's muster" />
          </div>
        </Panel>

        <Panel className="s3" title="Leads pipeline" more={{ href: "/leads", label: "Leads" }}>
          <MiniBars height={110} format={(n) => num(n)} data={pipe.map((p) => ({ label: p.label, value: p.count, note: usd(p.value) }))} />
          <p className="small" style={{ margin: "6px 0 0" }}>
            {usd(pipe.reduce((s, p) => s + p.value, 0))} a month in play{d.leads.due.length ? <>, <span className="worse">{d.leads.due.length} next steps due</span></> : null}
          </p>
        </Panel>

        <Panel className="s3" title="Compliance due" more={{ href: "/compliance", label: "Checklist" }}>
          {d.compliance.length === 0 ? (
            <p className="muted small">Nothing open.</p>
          ) : (
            <ul className="list-plain">
              {d.compliance.slice(0, 5).map((c) => (
                <li key={c.id}>
                  <span className="small">{c.title}</span>
                  <span className={`when ${c.dueOn < today ? "worse" : c.dueOn <= addDays(today, 5) ? "" : ""}`}>{c.dueOn < today ? `Overdue ${shortDate(c.dueOn)}` : shortDate(c.dueOn)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel className="s3" title={directors ? "P&L flags" : "Follow-ups"} more={directors ? { href: "/directors", label: "Directors' P&L" } : { href: "/follow-ups", label: "Queue" }}>
          {directors && d.pnl ? (
            <>
              <p className="small muted" style={{ marginBottom: 6 }}>Kenya, {d.pnl.kenya.period}, against Empire Teas</p>
              <ul className="list-plain">
                {d.pnl.flags.slice(0, 3).map((f) => (
                  <li key={f.id}>
                    <Pill tone={f.severity === "high" ? "bad" : f.severity === "medium" ? "warn" : "good"}>{f.severity}</Pill>
                    <span className="small">{f.title}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <ul className="list-plain">
              {due.slice(0, 5).map((f) => (
                <li key={f.f.id}>
                  <span className="small">{f.f.reason}</span>
                  <span className="when">{f.customer?.name}</span>
                </li>
              ))}
              {due.length === 0 && <li className="muted small">Nothing due.</li>}
            </ul>
          )}
        </Panel>

        <Panel className="s12" title="Orders by ship date" more={{ href: "/orders", label: "Order tracker" }} flush>
          <div className="table-wrap" style={{ margin: 0, border: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Stage</th>
                  <th>Ship by</th>
                  <th className="n">Kg</th>
                  <th className="n">Value</th>
                  <th>Latest</th>
                </tr>
              </thead>
              <tbody>
                {[...d.orders.rows]
                  .sort((a, b) => (a.order.shipBy ?? "9") < (b.order.shipBy ?? "9") ? -1 : 1)
                  .slice(0, 8)
                  .map((r) => {
                    const late = r.order.shipBy && r.order.shipBy < today && r.order.status !== "shipped";
                    return (
                      <tr key={r.order.id}>
                        <td className="nowrap">
                          <Link href={`/orders/${r.order.id}`}>{r.order.orderNo}</Link>
                        </td>
                        <td>{r.customer.name}</td>
                        <td>{STATUS_LABELS[r.order.status as OrderStatus]}</td>
                        <td className={`nowrap ${late ? "worse" : ""}`}>{shortDate(r.order.shipBy)}{late ? ", late" : ""}</td>
                        <td className="n">{kg(r.kg)}</td>
                        <td className="n">{money(r.value, r.order.currency)}</td>
                        <td className="muted small">{r.lastEvent}</td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </>
  );
}
