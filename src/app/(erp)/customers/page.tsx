import Link from "next/link";
import { headers } from "next/headers";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { money, PageHead, Panel, Pill, Table } from "@/app/_ui/ui";
import { listCustomers } from "@/services/customers";
import { portalLinkAction, saveCustomerAction } from "@/app/actions/erp";

export const metadata = { title: "Customers" };

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const rows = await listCustomers(db);
  const edit = rows.find((c) => c.id === Number(sp.edit));
  const h = await headers();
  const base = process.env.PUBLIC_BASE_URL ?? `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  const editable = can(u.role, "editCustomers");
  return (
    <>
      <PageHead title="Customers" lede="Credit terms and balances. Balances update from invoices and payments in Finance." />
      <Flash sp={sp} />
      <Table>
        <thead>
          <tr>
            <th>Code</th>
            <th>Name</th>
            <th>Terms</th>
            <th className="n">Credit limit</th>
            <th className="n">Outstanding</th>
            <th className="n">Overdue</th>
            <th>Ordering link</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <td className="nowrap">{editable ? <Link href={`/customers?edit=${c.id}`}>{c.code}</Link> : c.code}</td>
              <td>
                {c.name} {c.creditHold && <Pill tone="bad">Credit hold</Pill>}
                <div className="small muted">{[c.country, c.phone].filter(Boolean).join(", ")}</div>
              </td>
              <td>{c.paymentTerms}</td>
              <td className="n">{money(c.creditLimit, c.currency)}</td>
              <td className="n">{money(c.outstanding, c.currency)}</td>
              <td className={`n ${c.overdue > 0 ? "bad" : ""}`}>{money(c.overdue, c.currency)}</td>
              <td>
                {c.portalToken && (
                  <div className="small">
                    <a href={`/portal/${c.portalToken}`} target="_blank" rel="noreferrer">
                      Open their page
                    </a>
                    <div className="muted" style={{ wordBreak: "break-all", maxWidth: 260 }}>
                      {base}/portal/{c.portalToken}
                    </div>
                  </div>
                )}
                {editable && (
                  <form action={portalLinkAction} className="inline" style={{ marginTop: 4 }}>
                    <input type="hidden" name="id" value={c.id} />
                    <button className="small secondary">{c.portalToken ? "New link" : "Create link"}</button>
                    {c.portalToken && (
                      <button className="small link" name="revoke" value="1">
                        Turn off
                      </button>
                    )}
                  </form>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      {editable && (
        <Panel title={edit ? `Change ${edit.code}` : "New customer"} more={edit ? { href: "/customers", label: "New customer instead" } : undefined}>
          <form action={saveCustomerAction} className="inline" key={edit?.id ?? "new"}>
            {edit && <input type="hidden" name="id" value={edit.id} />}
            <label>
              Code
              <input name="code" defaultValue={edit?.code} required style={{ width: 100 }} />
            </label>
            <label>
              Name
              <input name="name" defaultValue={edit?.name} required />
            </label>
            <label>
              Country
              <input name="country" defaultValue={edit?.country ?? ""} style={{ width: 120 }} />
            </label>
            <label>
              Email
              <input name="email" type="email" defaultValue={edit?.contactEmail ?? ""} />
            </label>
            <label>
              Phone, for the voice agent
              <input name="phone" defaultValue={edit?.phone ?? ""} placeholder="+254..." />
            </label>
            <label>
              Currency
              <input name="currency" defaultValue={edit?.currency ?? "USD"} style={{ width: 70 }} />
            </label>
            <label>
              Terms
              <input name="terms" defaultValue={edit?.paymentTerms ?? "CAD"} style={{ width: 90 }} />
            </label>
            <label>
              Credit limit
              <input name="creditLimit" defaultValue={edit?.creditLimit ?? 0} style={{ width: 110 }} />
            </label>
            <label>
              Opening outstanding
              <input name="outstanding" defaultValue={edit?.outstanding ?? 0} style={{ width: 110 }} />
            </label>
            <label>
              Opening overdue
              <input name="overdue" defaultValue={edit?.overdue ?? 0} style={{ width: 110 }} />
            </label>
            <label className="check">
              <input type="checkbox" name="creditHold" defaultChecked={edit?.creditHold} />
              Credit hold
            </label>
            <button>Save customer</button>
          </form>
          <p className="hint" style={{ marginBottom: 0 }}>
            An ordering link lets the customer order by voice or text with the Empire agent and see their shipments and invoices, without a password. Anyone with the link can do that, so send it only to
            them. New link or Turn off stops an old one working.
          </p>
        </Panel>
      )}
    </>
  );
}
