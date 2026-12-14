import Link from "next/link";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/db/client";
import { blendBalances, orders, shopOrders } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { Empty, kg, num, PageHead, Panel, Pill, shortDate, tonnes, usd } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { listBalancers, stockByStandard, type BalancerView, type StandardStock } from "@/services/stock";
import { keepBalancerAction } from "@/app/actions/v2";

export const metadata = { title: "Stock by standard" };

const LEAF = "#3F6E31";
const OLDEST = "#8A6A24";
/** Lightness steps of the leaf green, darkest first, for the parts of one balancer. */
const PARTS = ["#3F6E31", "#6F9F5E", "#8DB47C", "#C9DCBC", "#8A7B70"];
const QC_TONE = { passed: "good", failed: "bad", hold: "warn", pending: "warn" } as const;

/** One bar per purchase in a standard; the oldest, which FIFO issues first, in copper. */
function PurchaseBars({ g }: { g: StandardStock }) {
  const rows = g.lots;
  const W = 520;
  const rowH = 22;
  const labelW = 150;
  const max = Math.max(1, ...rows.map((r) => r.kg));
  const H = rows.length * rowH;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="purchase-bars" role="img" aria-label={`${g.standard?.code ?? "Unassigned"}: kg left in each purchase`}>
      {rows.map((r, i) => {
        const w = Math.max(2, ((W - labelW - 96) * r.kg) / max);
        const y = i * rowH;
        const oldest = i === 0 && rows.length > 1;
        return (
          <g key={r.lot.id}>
            <title>{`${r.lot.saleNo ?? r.lot.source} ${r.lot.broker ?? ""} ${r.lot.brokerLot ?? ""}, ${r.lot.garden ?? ""}: ${num(r.kg)} kg left at ${usd(r.lot.costPerKg, 2)} a kg, ${r.ageDays} days old`}</title>
            <text x={labelW - 8} y={y + 15} textAnchor="end" fontSize="11" fill="#5A4A40">
              {(r.lot.garden ?? r.lot.saleNo ?? "Lot").slice(0, 20)}
            </text>
            <rect x={labelW} y={y + 4} width={w} height={14} rx="3" fill={oldest ? OLDEST : LEAF} />
            <text x={labelW + w + 6} y={y + 15} fontSize="11" fill="#2A1E17">
              {num(r.kg)} kg
              <tspan fill="#8A7B70">, {r.ageDays} d</tspan>
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function StandardPanel({ g }: { g: StandardStock }) {
  const avg = g.kg > 0 ? g.value / g.kg : null;
  const oldest = g.lots[0];
  return (
    <section className="panel std-panel">
      <div className="panel-head">
        <h3>{g.standard ? `${g.standard.code}` : "No standard yet"}</h3>
        <span className="more small muted">{g.standard?.name ?? "Lots still to be assigned"}</span>
      </div>
      <div className="eff-stats">
        <div>
          <div className="v">{tonnes(g.kg)}</div>
          <div className="l">In stock</div>
          <div className="s">
            {g.lots.length} purchase{g.lots.length === 1 ? "" : "s"}
          </div>
        </div>
        <div>
          <div className="v">{usd(g.value)}</div>
          <div className="l">At cost</div>
          <div className="s">{avg === null ? "–" : `${usd(avg, 2)} a kg`}</div>
        </div>
        <div>
          <div className="v">{oldest ? `${oldest.ageDays} d` : "–"}</div>
          <div className="l">Oldest</div>
          <div className="s">{oldest ? `Sale ${oldest.lot.saleNo ?? oldest.lot.source}` : "No stock"}</div>
        </div>
      </div>
      {g.lots.length > 0 ? <PurchaseBars g={g} /> : <Empty>No loose stock: all of it is in balancers.</Empty>}
      {g.balancers.length > 0 && (
        <p className="small muted held-in">
          Also held in blend balancers:{" "}
          {g.balancers.map((b, i) => (
            <span key={b.balance.id}>
              {i > 0 && ", "}
              <a href={`#bb-${b.balance.id}`}>{b.balance.code}</a> {kg(b.kgOfThisStandard)}
            </span>
          ))}
        </p>
      )}
      {g.lots.length > 0 && (
        <details className="lot-table">
          <summary className="small">The {g.lots.length} lots as a table</summary>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Sale</th>
                  <th>Broker lot</th>
                  <th>Garden and grade</th>
                  <th className="n">Kg left</th>
                  <th className="n">Cost a kg</th>
                  <th className="n">Value</th>
                  <th className="n">Age</th>
                  <th>QC</th>
                </tr>
              </thead>
              <tbody>
                {g.lots.map((r) => (
                  <tr key={r.lot.id}>
                    <td className="nowrap">
                      {r.lot.saleNo ?? r.lot.source}
                      <div className="small muted">{shortDate(r.lot.saleDate, true)}</div>
                    </td>
                    <td>
                      {r.lot.broker} {r.lot.brokerLot}
                    </td>
                    <td>
                      {r.lot.garden}
                      <div className="small muted">{r.lot.grade}</div>
                    </td>
                    <td className="n">{num(r.kg)}</td>
                    <td className="n">{usd(r.lot.costPerKg, 2)}</td>
                    <td className="n">{usd(r.value)}</td>
                    <td className="n">{r.ageDays} d</td>
                    <td>
                      <Pill tone={QC_TONE[r.lot.qcStatus as keyof typeof QC_TONE] ?? ""}>{r.lot.qcStatus}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

/** What the balancer holds, standard by standard, as one stacked bar with a 2px gap between parts. */
function Breakdown({ b, colour }: { b: BalancerView; colour: (code: string) => string }) {
  const byStd = new Map<string, { code: string; name: string; kg: number }>();
  for (const s of b.sources) {
    const key = s.standard?.code ?? "None";
    const cur = byStd.get(key) ?? { code: key, name: s.standard?.name ?? "No standard", kg: 0 };
    cur.kg += s.kg;
    byStd.set(key, cur);
  }
  const parts = [...byStd.values()].sort((a, c) => c.kg - a.kg);
  const total = parts.reduce((t, p) => t + p.kg, 0) || 1;
  const W = 100;
  let x = 0;
  return (
    <>
      <svg viewBox={`0 0 ${W} 10`} preserveAspectRatio="none" className="bb-bar" role="img" aria-label={`${b.balance.code} by standard: ${parts.map((p) => `${p.code} ${num(p.kg)} kg`).join(", ")}`}>
        {parts.map((p, i) => {
          const w = (p.kg / total) * W;
          const rect = <rect key={p.code} x={x} y="0" width={Math.max(0.5, w - (i < parts.length - 1 ? 0.6 : 0))} height="10" rx="1.5" fill={colour(p.code)}><title>{`${p.code} ${p.name}: ${num(p.kg, 1)} kg`}</title></rect>;
          x += w;
          return rect;
        })}
      </svg>
      <table className="bb-parts small">
        <thead>
          <tr>
            <th>Standard</th>
            <th className="n">Holds</th>
            <th className="n">Recipe</th>
          </tr>
        </thead>
        <tbody>
          {parts.map((p) => {
            const r = b.recipe.find((x) => x.standard.code === p.code);
            return (
              <tr key={p.code}>
                <td>
                  <i className="swatch" style={{ background: colour(p.code) }} /> {p.code}
                </td>
                <td className="n">{num(p.kg, 1)} kg</td>
                <td className="n muted">{r ? `${num(r.kg, 1)} kg` : "–"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

function BalancerCard({ b, colour }: { b: BalancerView; colour: (code: string) => string }) {
  const used = b.balance.kg - b.balance.remainingKg;
  return (
    <section className="panel bb-card" id={`bb-${b.balance.id}`}>
      <div className="panel-head">
        <h3>{b.balance.code}</h3>
        <span className="more small muted">{b.balance.location ?? "No location"}</span>
      </div>
      <div className="bb-head">
        <div>
          <div className="bb-kg">{kg(b.balance.remainingKg)}</div>
          <div className="small muted">
            {used > 0 ? `of ${kg(b.balance.kg)} kept, ${kg(used)} used` : "kept back"}, {usd(b.balance.costPerKg, 2)} a kg
          </div>
        </div>
        <div className="small bb-meta">
          <b>{b.blend.code}</b> {b.blend.name}
          <div className="muted">
            {b.order ? (
              <>
                From <Link href={`/orders/${b.order.id}`}>{b.order.orderNo}</Link> for {b.order.customer}
              </>
            ) : (
              "No order"
            )}
            {b.shipmentNo && <>, shipment {b.shipmentNo}</>}. Kept {shortDate(b.balance.createdOn)}.
          </div>
        </div>
      </div>
      <Breakdown b={b} colour={colour} />
      <details className="lot-table">
        <summary className="small">
          The {b.sources.length} purchase{b.sources.length === 1 ? "" : "s"} in it
        </summary>
        <ul className="bb-sources small">
          {b.sources.map((s) => (
            <li key={s.lot.id}>
              <b>{num(s.kg, 1)} kg</b> {s.standard?.code ?? "No standard"}: sale {s.lot.saleNo ?? "private"}, {s.lot.broker} {s.lot.brokerLot}, {s.lot.garden}
              {s.lot.grade ? ` ${s.lot.grade}` : ""}
            </li>
          ))}
        </ul>
      </details>
      {b.balance.notes && <p className="small muted">{b.balance.notes}</p>}
    </section>
  );
}

export default async function StandardsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const today = todayIso();
  const [groups, balancers] = await Promise.all([stockByStandard(db, today), listBalancers(db)]);

  // Orders that packed something and have no balancer yet: the ones a balancer can be kept back from.
  const done = await db.select({ orderId: shopOrders.orderId, kgOut: shopOrders.kgOut }).from(shopOrders).where(eq(shopOrders.status, "done"));
  const packed = new Map<number, number>();
  for (const d of done) packed.set(d.orderId, (packed.get(d.orderId) ?? 0) + (d.kgOut ?? 0));
  const taken = new Set((await db.select({ orderId: blendBalances.orderId }).from(blendBalances)).map((b) => b.orderId));
  const candidateIds = [...packed.keys()].filter((id) => !taken.has(id));
  const candidates = candidateIds.length ? await db.select({ id: orders.id, orderNo: orders.orderNo }).from(orders).where(inArray(orders.id, candidateIds)) : [];

  // Colour follows the standard, in the order standards first appear on the page.
  const codes = [...new Set(balancers.flatMap((b) => b.sources.map((s) => s.standard?.code ?? "None")))].sort();
  const colour = (code: string) => PARTS[Math.max(0, codes.indexOf(code)) % PARTS.length];

  const totalKg = groups.reduce((t, g) => t + g.kg, 0);
  const totalValue = groups.reduce((t, g) => t + g.value, 0);
  const balKg = balancers.reduce((t, b) => t + b.balance.remainingKg, 0);

  return (
    <>
      <PageHead
        title="Stock by standard"
        lede={`${tonnes(totalKg)} of tea worth ${usd(totalValue)} at cost, standard by standard, plus ${kg(balKg)} kept back in ${balancers.length} blend balancer${balancers.length === 1 ? "" : "s"}.`}
        actions={
          <Link className="btn secondary small" href="/lots">
            Auction and stock
          </Link>
        }
      />
      <Flash sp={sp} />
      <div className="bar-key small" aria-hidden="true">
        <span>
          <i style={{ background: LEAF }} /> Kg left in a purchase
        </span>
        <span>
          <i style={{ background: OLDEST }} /> Oldest purchase, issued first
        </span>
        <span className="muted">The figure after each bar is its age in days.</span>
      </div>
      <div className="machines-grid">
        {groups.map((g) => (
          <StandardPanel key={g.standard?.id ?? "none"} g={g} />
        ))}
      </div>

      <h2 className="section-title mt">Blend balancers</h2>
      <p className="muted small section-lede">Blended tea kept back from an order, so the next run of the same blend can be matched to it. Each one shows the purchases it came from.</p>
      {can(u.role, "allocateStock") && (
        <Panel title="Keep back a balancer">
          {candidates.length ? (
            <form action={keepBalancerAction} className="inline log-form">
              <label>
                Order
                <select name="orderId" required>
                  {candidates.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.orderNo} ({num(packed.get(o.id))} kg packed)
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Kg kept back
                <input name="kg" type="number" step="0.001" min="0.001" required />
              </label>
              <label>
                Where it is
                <input name="location" placeholder="Bay 4, pallet 2" />
              </label>
              <label>
                Notes
                <input name="notes" />
              </label>
              <button>Keep back</button>
            </form>
          ) : (
            <Empty>No packed order is left without a balancer.</Empty>
          )}
        </Panel>
      )}
      {balancers.length ? (
        <div className="bb-grid">
          {balancers.map((b) => (
            <BalancerCard key={b.balance.id} b={b} colour={colour} />
          ))}
        </div>
      ) : (
        <Empty>No balancers kept back yet. Keep one back from a packed order above.</Empty>
      )}
    </>
  );
}
