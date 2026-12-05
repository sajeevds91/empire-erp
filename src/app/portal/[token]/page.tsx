import Script from "next/script";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { agentCatalog, agentCustomerSummary, findAgentCustomer } from "@/services/agent";

export const dynamic = "force-dynamic";

/**
 * The customer's ordering page. It shows their open orders and the Empire
 * voice agent (ElevenLabs). The page passes the customer's link secret to the
 * agent as a dynamic variable, and the agent sends it back on every tool call,
 * so the agent can only see and order for this customer.
 */
export default async function PortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = await getDb();
  const customer = await findAgentCustomer(db, { token });
  if (!customer) notFound();
  const [summary, catalog] = await Promise.all([agentCustomerSummary(db, customer.id), agentCatalog(db)]);
  const agentId = process.env.ELEVENLABS_AGENT_ID;
  const vars = JSON.stringify({ customer_token: token, customer_name: customer.name });
  return (
    <main style={{ maxWidth: 820 }}>
      <h1>Empire Kenya: orders for {customer.name}</h1>
      <div className="card">
        <p>
          Talk or type to our order assistant to place an order, check an order or leave a message for the team. It will
          confirm what you asked for, and our sales team sends a pro forma invoice to confirm price and terms.
        </p>
        {agentId ? (
          <>
            {/* ElevenLabs Agents widget */}
            <div dangerouslySetInnerHTML={{ __html: `<elevenlabs-convai agent-id="${agentId.replace(/[^\w-]/g, "")}" dynamic-variables='${vars.replace(/&/g, "&amp;").replace(/'/g, "&#39;").replace(/</g, "\\u003c")}'></elevenlabs-convai>` }} />
            <Script src="https://unpkg.com/@elevenlabs/convai-widget-embed" strategy="afterInteractive" />
          </>
        ) : (
          <p className="msg error">The order assistant is not switched on yet. Please email your order to your Empire contact.</p>
        )}
      </div>
      <h2>Your open orders</h2>
      {summary.openOrders.length === 0 ? <p className="muted">No open orders.</p> : (
        <table>
          <thead><tr><th>Order</th><th>Status</th><th>Ship by</th><th>Destination</th></tr></thead>
          <tbody>{summary.openOrders.map((o) => <tr key={o.orderNo}><td>{o.orderNo}</td><td>{o.status}</td><td>{o.shipBy ?? "–"}</td><td>{o.destination ?? "–"}</td></tr>)}</tbody>
        </table>
      )}
      <h2>What you can order</h2>
      <table>
        <thead><tr><th>Blend</th><th>Name</th><th>Type</th></tr></thead>
        <tbody>{catalog.blends.map((b) => <tr key={b.code}><td>{b.code}</td><td>{b.name}</td><td>{b.productType === "teabag" ? "Tea bags" : "Bulk"}</td></tr>)}</tbody>
      </table>
      <p className="muted">Packs: {catalog.packs.map((p) => `${p.name}`).join(", ")}.</p>
    </main>
  );
}
