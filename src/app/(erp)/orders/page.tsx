import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { money, num, ORDER_TONE, PageHead, Panel, Pill, shortDate, Table } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { listCustomers } from "@/services/customers";
import { BOTTLENECK_LABELS } from "@/domain/bottlenecks";
import { orderControl } from "@/services/sales";
import { listUsers } from "@/services/users";
import { listOrders, ORDER_FLOW, STATUS_LABELS, type OrderStatus } from "@/services/orders";
import { newOrderAction } from "@/app/actions/erp";

export const metadata = { title: "Orders" };

/** The coordinator tracker: every open order by stage, ship date first. */
export default async function OrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const all = sp.all === "1";
  const [rows, customers] = await Promise.all([listOrders(db, { openOnly: !all }), listCustomers(db)]);
  const today = todayIso();
  const stage = sp.status && (ORDER_FLOW as readonly string[]).includes(sp.status) ? sp.status : undefined;
  const shown = stage ? rows.filter((r) => r.order.status === stage) : rows;
  const [control, people] = await Promise.all([orderControl(db, today, shown.map((r) => r.order.id)), listUsers(db)]);
  const holdUps = new Map(control.map((c) => [c.ref.id, c.bottlenecks]));
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  return (
    <>
      <PageHead
        title="Orders"
        lede="Every open order by stage, earliest ship date first."
        actions={
          <Link className="btn secondary small" href={all ? "/orders" : "/orders?all=1"}>
            {all ? "Open orders only" : "Include closed and cancelled"}
          </Link>
        }
      />
      <Flash sp={sp} />
      <nav className="stage-strip" aria-label="Filter by stage">
        <Link href={all ? "/orders?all=1" : "/orders"} aria-current={!stage ? "page" : undefined}>
          <span className="v">{rows.length}</span>
          <span className="l">All</span>
        </Link>
        {ORDER_FLOW.slice(0, 7).map((s) => (
          <Link key={s} href={`/orders?status=${s}${all ? "&all=1" : ""}`} aria-current={stage === s ? "page" : undefined}>
            <span className="v">{rows.filter((r) => r.order.status === s).length}</span>
            <span className="l">{STATUS_LABELS[s]}</span>
          </Link>
        ))}
      </nav>
      <Table>
        <thead>
          <tr>
            <th>Order</th>
            <th>Customer</th>
            <th>Status</th>
            <th>Ship by</th>
            <th className="n">Kg</th>
            <th className="n">Value</th>
            <th>Owner</th>
            <th>Holding it up</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const late = r.order.shipBy && r.order.shipBy < today && !["shipped", "closed", "cancelled"].includes(r.order.status);
            return (
              <tr key={r.order.id}>
                <td className="nowrap">
                  <Link href={`/orders/${r.order.id}`}>{r.order.orderNo}</Link>
                  {r.order.source === "agent" && <div className="small muted">Voice agent</div>}
                </td>
                <td>{r.customer.name}</td>
                <td>
                  <Pill tone={ORDER_TONE[r.order.status]}>{STATUS_LABELS[r.order.status as OrderStatus]}</Pill>
                </td>
                <td className={`nowrap ${late ? "bad" : ""}`}>
                  {shortDate(r.order.shipBy)}
                  {late && <div className="small">Late</div>}
                </td>
                <td className="n">{num(r.kg)}</td>
                <td className="n">{money(r.value, r.order.currency)}</td>
                <td className="small">{r.order.ownerId ? nameOf.get(r.order.ownerId) : <span className="muted">Unassigned</span>}</td>
                <td>
                  <div className="pills">
                    {(holdUps.get(r.order.id) ?? []).map((b) => (
                      <Pill key={b.code} tone={b.severity}>
                        {BOTTLENECK_LABELS[b.code]}
                      </Pill>
                    ))}
                  </div>
                  {!(holdUps.get(r.order.id) ?? []).length && <span className="small muted">{r.lastEvent}</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      {can(u.role, "editOrders") && (
        <Panel title="New order">
          <form action={newOrderAction} className="inline">
            <label>
              Customer
              <select name="customerId" required>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.creditHold ? " (credit hold)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Terms
              <select name="incoterm" defaultValue="FOB">
                <option>EXW</option>
                <option>FOB</option>
                <option>CFR</option>
                <option>CIF</option>
              </select>
            </label>
            <label>
              Destination
              <input name="destination" />
            </label>
            <label>
              Ship by
              <input type="date" name="shipBy" />
            </label>
            <label>
              Required delivery
              <input type="date" name="requiredDelivery" required />
            </label>
            <label>
              Coordinator
              <input name="coordinator" defaultValue={u.name} />
            </label>
            <button>Create order</button>
          </form>
        </Panel>
      )}
    </>
  );
}
