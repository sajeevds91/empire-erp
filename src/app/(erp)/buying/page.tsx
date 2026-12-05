import { getDb } from "@/db/client";
import { teaStandards } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { EVENT_COLORS, EVENT_LABEL, PriceHistory, YearOverlay } from "@/app/_ui/price-charts";
import { Empty, kg, num, PageHead, Panel, Pill, shortDate, Stat, Table, usd, type Tone } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { eventsBetween, samplePriceHistory, yearOverlay } from "@/domain/tea-prices";
import { buyableOrders, pendingPurchases, recentPurchases } from "@/services/buying";
import { stockByStandard } from "@/services/stock";
import { decidePurchaseAction, purchaseAction } from "@/app/actions/buying";

export const metadata = { title: "Tea buying" };

const STATUS: Record<string, { label: string; tone: Tone }> = {
  posted: { label: "Booked, for an order", tone: "good" },
  pending: { label: "Waiting for a director", tone: "warn" },
  approved: { label: "Approved and booked", tone: "good" },
  rejected: { label: "Rejected", tone: "bad" },
};

export default async function BuyingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser("requestPurchase");
  const db = await getDb();
  const today = todayIso();
  const [standards, stock, pending, recent, openOrders] = await Promise.all([
    db.select().from(teaStandards).orderBy(teaStandards.code),
    stockByStandard(db, today),
    pendingPurchases(db),
    recentPurchases(db, 15),
    buyableOrders(db),
  ]);
  if (!standards.length) {
    return (
      <>
        <PageHead title="Tea buying" />
        <Empty>Add tea standards under Settings first.</Empty>
      </>
    );
  }
  const std = standards.find((s) => String(s.id) === sp.standard) ?? standards[0];
  const prices = samplePriceHistory.history(std, today);
  const events = eventsBetween(prices[0].date, today);
  const overlay = yearOverlay(prices);
  const last = prices.at(-1)!;
  const yearAgo = prices.at(-53) ?? prices[0];
  const lo = prices.reduce((a, b) => (b.pricePerKg < a.pricePerKg ? b : a));
  const hi = prices.reduce((a, b) => (b.pricePerKg > a.pricePerKg ? b : a));
  const held = stock.find((g) => g.standard?.id === std.id);
  const avgCost = held && held.kg > 0 ? held.value / held.kg : null;
  const approver = can(u.role, "approvePurchase");
  const change = ((last.pricePerKg - yearAgo.pricePerKg) / yearAgo.pricePerKg) * 100;

  return (
    <>
      <PageHead
        title="Tea buying"
        lede="Price history by standard, to judge when to buy. Tea for an order is booked straight away; tea for stock waits for a director. Both are costed first in, first out."
      />
      <Flash sp={sp} />

      {approver && pending.length > 0 && (
        <Panel title={`Waiting for your approval (${pending.length})`} className="approvals" sub="Buys for stock. Nothing is booked into stock or costed until you approve.">
          <div id="approvals" className="approval-list">
            {pending.map(({ req, standard }) => (
              <div key={req.id} className="approval">
                <div>
                  <b>
                    {standard.code}, {kg(req.kg)} at {usd(req.pricePerKg, 2)} a kg
                  </b>
                  <span className="small muted">
                    {usd(req.kg * req.pricePerKg)} before levy and brokerage. {req.garden ? `${req.garden} ${req.grade ?? ""}, ` : ""}
                    {req.saleNo ? `sale ${req.saleNo}${req.brokerLot ? ` lot ${req.brokerLot}` : ""}, ` : ""}
                    {shortDate(req.saleDate)}. Asked by {req.requestedBy}.
                  </span>
                  {req.notes && <span className="small">“{req.notes}”</span>}
                </div>
                <form action={decidePurchaseAction} className="inline">
                  <input type="hidden" name="id" value={req.id} />
                  <input name="note" placeholder="Reason, needed to reject" aria-label="Reason" />
                  <button name="decision" value="approve">
                    Approve
                  </button>
                  <button name="decision" value="reject" className="secondary">
                    Reject
                  </button>
                </form>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <form className="inline std-pick" method="get">
        <label>
          Standard
          <select name="standard" defaultValue={std.id}>
            {standards.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} {s.name}
              </option>
            ))}
          </select>
        </label>
        <button className="secondary">Show</button>
      </form>

      <div className="stats" style={{ marginBottom: 16 }}>
        <Stat label="Last sale" value={usd(last.pricePerKg, 2)} sub={`${shortDate(last.date)}, a kg`} />
        <Stat label="On a year ago" value={`${change > 0 ? "+" : change < 0 ? "−" : ""}${num(Math.abs(change), 1)}%`} sub={`${usd(yearAgo.pricePerKg, 2)} on ${shortDate(yearAgo.date)}`} />
        <Stat label="Four-year range" value={`${usd(lo.pricePerKg, 2)} to ${usd(hi.pricePerKg, 2)}`} sub={`Low ${shortDate(lo.date)}, high ${shortDate(hi.date)}`} />
        <Stat label="We hold" value={held ? kg(held.kg) : "None"} sub={avgCost ? `At ${usd(avgCost, 2)} a kg on average` : "No stock of this standard"} />
      </div>

      <Panel title={`${std.code} at auction, last four years`} sub="Weekly average price in USD a kg, with market events numbered." actions={samplePriceHistory.sample ? <Pill tone="warn">Sample prices and events</Pill> : undefined}>
        <PriceHistory points={prices} events={events} />
        <ol className="events">
          {events.map((e, i) => (
            <li key={e.date}>
              <span className="ev-dot" style={{ background: EVENT_COLORS[e.kind] }}>
                {i + 1}
              </span>
              <span>
                <b>{e.title}</b>
                <span className="small muted">
                  {" "}
                  {EVENT_LABEL[e.kind]}, {shortDate(e.date)}, about {e.effectPct > 0 ? "+" : "−"}
                  {Math.abs(e.effectPct)}% for {e.weeks} weeks
                </span>
              </span>
            </li>
          ))}
        </ol>
        <p className="small muted">These prices and events are made up for the demo. Real prices will come from the weekly OKLO reports as they are imported.</p>
      </Panel>

      <Panel title="The same weeks, year on year" sub="Where in the season prices usually sit: dear in the dry first quarter, cheapest in the long-rains crop.">
        <YearOverlay years={overlay} />
      </Panel>

      <div className="dash" style={{ marginTop: 16 }}>
        <Panel className="s4" title="Buy tea">
          <form action={purchaseAction} className="stack buy-form">
            <input type="hidden" name="standardId" value={std.id} />
            <fieldset className="purpose">
              <legend>What is it for?</legend>
              <label className="check">
                <input type="radio" name="purpose" value="order" defaultChecked /> An order, booked now
              </label>
              <label className="check">
                <input type="radio" name="purpose" value="stock" /> Stock, needs a director
              </label>
            </fieldset>
            <label>
              Order
              <select name="orderId" defaultValue="">
                <option value="">Not for an order</option>
                {openOrders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.orderNo}
                    {o.shipBy ? `, ship by ${shortDate(o.shipBy)}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <div className="inline">
              <label>
                Kg
                <input name="kg" type="number" min="1" step="1" inputMode="numeric" required style={{ width: 110 }} />
              </label>
              <label>
                USD a kg
                <input name="price" type="number" min="0.01" step="0.01" inputMode="decimal" required defaultValue={last.pricePerKg} style={{ width: 100 }} />
              </label>
            </div>
            <div className="inline">
              <label>
                Sale date
                <input name="saleDate" type="date" required defaultValue={today} />
              </label>
              <label>
                Sale no.
                <input name="saleNo" placeholder="2026/49" style={{ width: 100 }} />
              </label>
            </div>
            <div className="inline">
              <label>
                Broker
                <input name="broker" style={{ width: 150 }} />
              </label>
              <label>
                Lot no.
                <input name="brokerLot" style={{ width: 90 }} />
              </label>
            </div>
            <div className="inline">
              <label>
                Garden
                <input name="garden" style={{ width: 150 }} />
              </label>
              <label>
                Grade
                <input name="grade" defaultValue={std.grade ?? ""} style={{ width: 90 }} />
              </label>
            </div>
            <label>
              Note
              <input name="notes" placeholder="Why now, for stock" />
            </label>
            <button>Buy {std.code}</button>
          </form>
        </Panel>
        <Panel className="s8" title="Recent buys">
          {recent.length ? (
            <Table>
              <thead>
                <tr>
                  <th>Asked</th>
                  <th>Standard</th>
                  <th>For</th>
                  <th className="num">Kg</th>
                  <th className="num">USD a kg</th>
                  <th>Status</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {recent.map(({ req, standard, order }) => (
                  <tr key={req.id}>
                    <td>{shortDate(new Date(req.createdAt).toISOString().slice(0, 10))}</td>
                    <td>{standard.code}</td>
                    <td>{req.purpose === "order" ? order?.orderNo ?? "Order" : "Stock"}</td>
                    <td className="num">{num(req.kg)}</td>
                    <td className="num">{usd(req.pricePerKg, 2)}</td>
                    <td>
                      <Pill tone={STATUS[req.status]?.tone ?? ""}>{STATUS[req.status]?.label ?? req.status}</Pill>
                      {req.decisionNote && <span className="small muted"> {req.decisionNote}</span>}
                    </td>
                    <td className="small">{req.requestedBy}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty>No buys yet. Use the form to buy for an order or for stock.</Empty>
          )}
        </Panel>
      </div>
    </>
  );
}
