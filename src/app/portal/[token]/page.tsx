import Script from "next/script";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { BrandLogo } from "@/app/_ui/nav";
import { money, Pill, SHIP_TONE_SAFE, shortDate, Table } from "@/app/_ui/ui";
import { agentCatalog, agentCustomerSummary, findAgentCustomer } from "@/services/agent";
import { customerAccount } from "@/services/portal";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your orders", robots: { index: false } };

const SHIP_LABEL: Record<string, string> = { booked: "Booked", loaded: "Loaded", shipped: "On the water", arrived: "Arrived" };

/**
 * The customer's page: open orders, shipments, invoices and the Empire voice
 * agent (ElevenLabs). The page passes the customer's link secret to the agent
 * as a dynamic variable, and the agent sends it back on every tool call, so
 * the agent can only see and order for this customer.
 */
export default async function PortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = await getDb();
  const customer = await findAgentCustomer(db, { token });
  if (!customer) notFound();
  const [summary, catalog, account] = await Promise.all([agentCustomerSummary(db, customer.id), agentCatalog(db), customerAccount(db, customer.id)]);
  const agentId = process.env.ELEVENLABS_AGENT_ID;
  const vars = JSON.stringify({ customer_token: token, customer_name: customer.name });
  const cur = account.invoices[0]?.currency ?? "USD";
  return (
    <main className="portal">
      <header className="row" style={{ gap: 12, marginBottom: 20 }}>
        <BrandLogo width={96} />
        <div>
          <h1 style={{ margin: 0 }}>{customer.name}</h1>
          <p className="muted" style={{ margin: 0 }}>Your account with Empire Kenya</p>
        </div>
      </header>

      <div className="dash" style={{ marginBottom: 16 }}>
        <section className="panel s8">
          <div className="panel-head">
            <h3>Order assistant</h3>
          </div>
          <p>
            Talk or type to place an order, check on one or leave a message for the team. It confirms what you asked for, and our sales team then sends a pro forma invoice to confirm
            price and terms.
          </p>
          {agentId ? (
            <>
              <div dangerouslySetInnerHTML={{ __html: `<elevenlabs-convai agent-id="${agentId.replace(/[^\w-]/g, "")}" dynamic-variables='${vars.replace(/&/g, "&amp;").replace(/'/g, "&#39;").replace(/</g, "\\u003c")}'></elevenlabs-convai>` }} />
              <Script src="https://unpkg.com/@elevenlabs/convai-widget-embed" strategy="afterInteractive" />
            </>
          ) : (
            <p className="msg">The order assistant is not switched on yet. Please email your order to your Empire contact.</p>
          )}
        </section>
        <section className="panel s4">
          <div className="panel-head">
            <h3>Balance</h3>
          </div>
          <div className="stat">
            <div className="l">Outstanding</div>
            <div className="v">{money(account.balance, cur)}</div>
            {account.overdue > 0 && <div className="s bad">{money(account.overdue, cur)} past its due date</div>}
          </div>
        </section>
      </div>

      <h2>Open orders</h2>
      {summary.openOrders.length === 0 ? (
        <p className="muted">No open orders.</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <th>Order</th>
              <th>Status</th>
              <th>Ship by</th>
              <th>Destination</th>
            </tr>
          </thead>
          <tbody>
            {summary.openOrders.map((o) => (
              <tr key={o.orderNo}>
                <td>{o.orderNo}</td>
                <td>{o.status}</td>
                <td>{shortDate(o.shipBy, true)}</td>
                <td>{o.destination ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <h2>Shipments</h2>
      {account.shipments.length === 0 ? (
        <p className="muted">Nothing booked to ship yet.</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <th>Shipment</th>
              <th>Orders</th>
              <th>Status</th>
              <th>Vessel</th>
              <th>Sails</th>
              <th>Arrives</th>
              <th>Documents</th>
            </tr>
          </thead>
          <tbody>
            {account.shipments.map((s) => (
              <tr key={s.shipmentNo}>
                <td>
                  {s.shipmentNo}
                  {s.blNo && <div className="small muted">B/L {s.blNo}</div>}
                </td>
                <td className="small">{s.orders.join(", ")}</td>
                <td>
                  <Pill tone={SHIP_TONE_SAFE(s.status)}>{SHIP_LABEL[s.status] ?? s.status}</Pill>
                </td>
                <td>{s.vessel ?? "–"}</td>
                <td className="nowrap">{shortDate(s.etd)}</td>
                <td className="nowrap">
                  {shortDate(s.eta)}
                  {s.destination && <div className="small muted">{s.destination}</div>}
                </td>
                <td className="small">
                  {s.docsReady} of {s.docsTotal} ready
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <h2>Invoices</h2>
      {account.invoices.length === 0 ? (
        <p className="muted">No invoices yet.</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Issued</th>
              <th>Due</th>
              <th className="n">Amount</th>
              <th className="n">Still to pay</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {account.invoices.map((i) => (
              <tr key={i.invoiceNo}>
                <td>{i.invoiceNo}</td>
                <td className="nowrap">{shortDate(i.issuedOn)}</td>
                <td className="nowrap">{shortDate(i.dueOn)}</td>
                <td className="n">{money(i.amount, i.currency, 2)}</td>
                <td className="n">{money(i.balance, i.currency, 2)}</td>
                <td>{i.state === "paid" ? <Pill tone="good">Paid</Pill> : i.state === "overdue" ? <Pill tone="bad">Overdue</Pill> : <Pill>Open</Pill>}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <h2>What you can order</h2>
      <Table>
        <thead>
          <tr>
            <th>Blend</th>
            <th>Name</th>
            <th>Type</th>
          </tr>
        </thead>
        <tbody>
          {catalog.blends.map((b) => (
            <tr key={b.code}>
              <td>{b.code}</td>
              <td>{b.name}</td>
              <td>{b.productType === "teabag" ? "Tea bags" : "Bulk"}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="muted small">Packs: {catalog.packs.map((p) => p.name).join(", ")}.</p>
    </main>
  );
}
