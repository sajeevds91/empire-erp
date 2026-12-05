import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { Empty, num, ORDER_TONE, PageHead, Panel, Pill, shortDate, Table, tonnes, usd } from "@/app/_ui/ui";
import { BOTTLENECK_LABELS } from "@/domain/bottlenecks";
import { todayIso } from "@/domain/dates";
import { salesDashboard, type MonthTotals, type OrderRef, type SalesRow } from "@/services/sales";
import { getSetting } from "@/services/settings";
import { STATUS_LABELS, type OrderStatus } from "@/services/orders";

export const metadata = { title: "Sales team" };

const NOW = "#1F5C4A";
const PREV = "#B9CFC4";

/** This month against last month as two thin bars, values labelled, change on the right. */
function Pair({ label, now, prev, fmt }: { label: string; now: number; prev: number; fmt: (n: number) => string }) {
  const max = Math.max(now, prev, 1);
  const delta = prev ? ((now - prev) / prev) * 100 : null;
  const w = 100;
  return (
    <div className="pair">
      <div className="pair-label">{label}</div>
      <svg viewBox={`0 0 ${w} 22`} preserveAspectRatio="none" className="pair-bars" role="img" aria-label={`${label}: ${fmt(now)} this month, ${fmt(prev)} last month`}>
        <title>{`${label}: ${fmt(now)} this month, ${fmt(prev)} last month`}</title>
        <rect x="0" y="1" width={Math.max(now > 0 ? 1.5 : 0, (now / max) * w)} height="9" rx="2" fill={NOW} />
        <rect x="0" y="13" width={Math.max(prev > 0 ? 1.5 : 0, (prev / max) * w)} height="7" rx="2" fill={PREV} />
      </svg>
      <div className="pair-vals">
        <b>{fmt(now)}</b>
        <span className="muted">{fmt(prev)}</span>
      </div>
      <div className={`pair-delta ${delta === null ? "muted" : delta >= 0 ? "up" : "down"}`}>
        {delta === null ? (now ? "New" : "–") : `${delta >= 0 ? "+" : "−"}${Math.abs(Math.round(delta))}%`}
      </div>
    </div>
  );
}

function Months({ now, prev }: { now: MonthTotals; prev: MonthTotals }) {
  return (
    <div className="pairs">
      <Pair label="Value" now={now.value} prev={prev.value} fmt={(n) => usd(n)} />
      <Pair label="Volume" now={now.kg} prev={prev.kg} fmt={(n) => tonnes(n)} />
      <Pair label="Orders" now={now.orders} prev={prev.orders} fmt={(n) => num(n)} />
    </div>
  );
}

function OrderLink({ o }: { o: OrderRef }) {
  return (
    <Link href={`/orders/${o.id}`} className="nowrap">
      {o.orderNo}
    </Link>
  );
}

function Person({ r }: { r: SalesRow }) {
  return (
    <section className="panel person">
      <div className="panel-head">
        <h3>{r.owner?.name ?? "Unassigned"}</h3>
        <span className="more small muted">{r.bottlenecks.length ? `${r.bottlenecks.length} held up` : "Nothing held up"}</span>
      </div>
      <Months now={r.thisMonth} prev={r.lastMonth} />
      <div className="person-counts">
        <div>
          <div className="v">{r.pending}</div>
          <div className="l">Open orders</div>
        </div>
        <div>
          <div className="v">{r.confirmed.length}</div>
          <div className="l">Confirmed</div>
        </div>
        <div>
          <div className="v">{r.dueThisWeek.length}</div>
          <div className="l">Due this week</div>
        </div>
        <div>
          <div className={`v ${r.unattended.length ? "warn-ink" : ""}`}>{r.unattended.length}</div>
          <div className="l">Unattended</div>
        </div>
      </div>
      {r.dueThisWeek.length > 0 && (
        <ul className="due-list">
          {r.dueThisWeek.map((o) => (
            <li key={o.id}>
              <OrderLink o={o} /> <span className="small">{o.customer}</span>
              <span className="small muted when">{shortDate(o.shipBy ?? o.requiredDelivery)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default async function SalesPage() {
  await requireUser();
  const db = await getDb();
  const today = todayIso();
  const [rows, { unattendedDays }] = await Promise.all([salesDashboard(db, today), getSetting(db, "sales")]);
  const people = rows.filter((r) => r.owner || r.pending || r.thisMonth.orders || r.lastMonth.orders);
  const unattended = rows.flatMap((r) => r.unattended.map((o) => ({ o, owner: r.owner?.name ?? "Unassigned" }))).sort((a, b) => b.o.idleDays - a.o.idleDays);
  const held = rows
    .flatMap((r) => r.bottlenecks.map((b) => ({ ...b, owner: r.owner?.name ?? "Unassigned" })))
    .sort((a, b) => b.items.filter((i) => i.severity === "bad").length - a.items.filter((i) => i.severity === "bad").length || (a.order.requiredDelivery ?? "9").localeCompare(b.order.requiredDelivery ?? "9"));
  const monthName = new Date(`${today}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });

  return (
    <>
      <PageHead title="Sales team" lede={`Each salesperson's ${monthName} so far against last month, what's open, and what is holding orders up.`} />
      <div className="pair-key small" aria-hidden="true">
        <span>
          <i style={{ background: NOW }} /> This month
        </span>
        <span>
          <i style={{ background: PREV }} /> Last month, whole month
        </span>
        <span className="muted">This month runs from the 1st to today, so early in the month it will trail.</span>
      </div>
      <div className="people">
        {people.map((r) => (
          <Person key={r.owner?.id ?? "none"} r={r} />
        ))}
      </div>

      <Panel title={`Unattended: no action for ${unattendedDays} days or more`} className="mt">
        {unattended.length ? (
          <Table>
            <thead>
              <tr>
                <th>Order</th>
                <th>Customer</th>
                <th>Owner</th>
                <th>Stage</th>
                <th className="n">Days idle</th>
                <th>Delivery</th>
              </tr>
            </thead>
            <tbody>
              {unattended.map(({ o, owner }) => (
                <tr key={o.id}>
                  <td>
                    <OrderLink o={o} />
                  </td>
                  <td>{o.customer}</td>
                  <td>{owner}</td>
                  <td>
                    <Pill tone={ORDER_TONE[o.status]}>{STATUS_LABELS[o.status as OrderStatus]}</Pill>
                  </td>
                  <td className="n">{o.idleDays}</td>
                  <td className="nowrap">{shortDate(o.requiredDelivery)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>Every open order has been touched in the last {unattendedDays} days.</Empty>
        )}
      </Panel>

      <Panel title="What is holding orders up">
        {held.length ? (
          <Table>
            <thead>
              <tr>
                <th>Order</th>
                <th>Customer</th>
                <th>Owner</th>
                <th>Delivery</th>
                <th>Holding it up</th>
              </tr>
            </thead>
            <tbody>
              {held.map((h) => (
                <tr key={h.order.id}>
                  <td>
                    <OrderLink o={h.order} />
                  </td>
                  <td>{h.order.customer}</td>
                  <td>{h.owner}</td>
                  <td className="nowrap">{h.order.requiredDelivery ? shortDate(h.order.requiredDelivery) : <span className="bad">Not set</span>}</td>
                  <td>
                    <div className="pills">
                      {h.items.map((b) => (
                        <Pill key={b.code} tone={b.severity}>
                          <span title={b.text}>{BOTTLENECK_LABELS[b.code]}</span>
                        </Pill>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>No open order is held up.</Empty>
        )}
      </Panel>
    </>
  );
}
