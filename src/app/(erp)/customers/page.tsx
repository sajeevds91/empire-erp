import { headers } from "next/headers";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash, fmt } from "@/app/_ui/flash";
import { listCustomers } from "@/services/customers";
import { portalLinkAction, saveCustomerAction } from "@/app/actions/erp";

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
      <h1>Customers</h1>
      <Flash sp={sp} />
      <table>
        <thead><tr><th>Code</th><th>Name</th><th>Country</th><th>Phone</th><th>Terms</th><th className="n">Limit</th><th className="n">Outstanding</th><th className="n">Overdue</th><th>Ordering link</th></tr></thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <td>{editable ? <a href={`/customers?edit=${c.id}`}>{c.code}</a> : c.code}</td>
              <td>{c.name} {c.creditHold && <span className="badge bad">credit hold</span>}</td>
              <td>{c.country}</td><td>{c.phone}</td><td>{c.paymentTerms}</td>
              <td className="n">{fmt(c.creditLimit, 0)}</td><td className="n">{fmt(c.outstanding, 0)}</td>
              <td className={`n ${c.overdue > 0 ? "worse" : ""}`}>{fmt(c.overdue, 0)}</td>
              <td>
                {c.portalToken && <div><a href={`/portal/${c.portalToken}`} target="_blank">Open</a> <code style={{ fontSize: 11 }}>{base}/portal/{c.portalToken}</code></div>}
                {editable && (
                  <form action={portalLinkAction} className="inline">
                    <input type="hidden" name="id" value={c.id} />
                    <button className="secondary">{c.portalToken ? "New link" : "Create link"}</button>
                    {c.portalToken && <button className="secondary" name="revoke" value="1">Turn off</button>}
                  </form>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editable && (
        <>
          <h2>{edit ? `Edit ${edit.code}` : "New customer"}</h2>
          <form action={saveCustomerAction} className="inline card" key={edit?.id ?? "new"}>
            {edit && <input type="hidden" name="id" value={edit.id} />}
            <label>Code<input name="code" defaultValue={edit?.code} required size={8} /></label>
            <label>Name<input name="name" defaultValue={edit?.name} required /></label>
            <label>Country<input name="country" defaultValue={edit?.country ?? ""} size={10} /></label>
            <label>Email<input name="email" type="email" defaultValue={edit?.contactEmail ?? ""} /></label>
            <label>Phone (for the voice agent)<input name="phone" defaultValue={edit?.phone ?? ""} placeholder="+254..." /></label>
            <label>Currency<input name="currency" defaultValue={edit?.currency ?? "USD"} size={4} /></label>
            <label>Terms<input name="terms" defaultValue={edit?.paymentTerms ?? "CAD"} size={6} /></label>
            <label>Credit limit<input name="creditLimit" defaultValue={edit?.creditLimit ?? 0} size={9} /></label>
            <label>Outstanding<input name="outstanding" defaultValue={edit?.outstanding ?? 0} size={9} /></label>
            <label>Overdue<input name="overdue" defaultValue={edit?.overdue ?? 0} size={9} /></label>
            <label>Credit hold<input type="checkbox" name="creditHold" defaultChecked={edit?.creditHold} /></label>
            <button>Save</button>
          </form>
          <p className="muted">An ordering link lets that customer place orders by voice or text with the Empire agent, without a password. Anyone with the link can order for that customer, so send it only to them; &quot;New link&quot; or &quot;Turn off&quot; stops an old one working.</p>
        </>
      )}
    </>
  );
}
