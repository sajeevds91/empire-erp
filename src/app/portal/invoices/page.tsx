import { getDb } from "@/db/client";
import { requireCustomer } from "@/lib/portal-auth";
import { Flash } from "@/app/_ui/flash";
import { money, shortDate } from "@/app/_ui/ui";
import { daysBetween, todayIso } from "@/domain/dates";
import { portalOverview } from "@/services/customer-portal";
import { PortalChrome } from "../chrome";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invoices", robots: { index: false } };

/** What the buyer owes: open and past-due invoices with their due dates. */
export default async function PortalInvoices({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const c = await requireCustomer();
  const db = await getDb();
  const today = todayIso();
  const o = await portalOverview(db, c.customer.id, today);
  const cur = o.payables[0]?.currency ?? c.customer.currency ?? "USD";
  const open = o.payables.filter((p) => p.state !== "overdue");
  const due30 = open.filter((p) => daysBetween(today, p.dueOn) <= 30);
  const next = open[0];
  const sum = (l: typeof o.payables) => l.reduce((s, p) => s + p.balance, 0);
  return (
    <PortalChrome preview={c.preview} company={c.customer.name} person={c.user.name} current="/portal/invoices">
      <div className="pt-ph">
        <div className="grow">
          <h1>Invoices</h1>
          <div className="sub">Payment terms: {c.customer.paymentTerms}. Paid amounts come from our accounts as soon as your payment is matched.</div>
        </div>
      </div>
      <Flash sp={sp} />

      <div className="pt-strip">
        <div>
          <div className="l">You owe</div>
          <div className="v">{money(o.totals.outstanding, cur)}</div>
          <div className="f">
            {o.payables.length} invoice{o.payables.length === 1 ? "" : "s"} open
          </div>
        </div>
        <div>
          <div className="l">Past due</div>
          <div className={`v${o.totals.overdue > 0 ? " neg" : ""}`}>{money(o.totals.overdue, cur)}</div>
          <div className="f">{o.totals.overdue > 0 ? "Please pay these first" : "Nothing past due"}</div>
        </div>
        <div>
          <div className="l">Due in the next 30 days</div>
          <div className="v">{money(sum(due30), cur)}</div>
          <div className="f">
            {due30.length} invoice{due30.length === 1 ? "" : "s"}
          </div>
        </div>
        <div>
          <div className="l">Next due</div>
          <div className="v">{next ? shortDate(next.dueOn, true) : "–"}</div>
          <div className="f">{next ? `${next.invoiceNo}, ${money(next.balance, next.currency, 2)}` : "Nothing coming up"}</div>
        </div>
      </div>

      <section className="pt-card">
        <div className="pt-ch">
          <h2>
            Invoices to pay <span className="cnt">({o.payables.length})</span>
          </h2>
        </div>
        {o.payables.length === 0 ? (
          <div className="pt-empty">Nothing to pay. Thank you.</div>
        ) : (
          <div className="pt-tw">
            <table className="pt-t">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th className="hide-sm">Issued</th>
                  <th>Due</th>
                  <th className="num hide-sm">Amount</th>
                  <th className="num">Left to pay</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {o.payables.map((p) => (
                  <tr key={p.invoiceNo}>
                    <td className="b">{p.invoiceNo}</td>
                    <td className="hide-sm">{shortDate(p.issuedOn, true)}</td>
                    <td>
                      {shortDate(p.dueOn, true)}
                      <div className="sub2">{p.state === "overdue" ? `${daysBetween(p.dueOn, today)} days late` : daysBetween(today, p.dueOn) === 0 ? "Due today" : `In ${daysBetween(today, p.dueOn)} days`}</div>
                    </td>
                    <td className="num hide-sm">{money(p.amount, p.currency, 2)}</td>
                    <td className="num b">{money(p.balance, p.currency, 2)}</td>
                    <td>{p.state === "overdue" ? <span className="pt-pill neg">Past due</span> : <span className="pt-pill info">Open</span>}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3}>Total</td>
                  <td className="num hide-sm">{money(o.payables.reduce((s, p) => s + p.amount, 0), cur, 2)}</td>
                  <td className="num">{money(o.totals.outstanding, cur, 2)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </PortalChrome>
  );
}
