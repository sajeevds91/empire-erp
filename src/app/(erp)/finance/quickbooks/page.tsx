import { and, desc, eq, gt } from "drizzle-orm";
import { getDb } from "@/db/client";
import { qboRecords } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { QboBand } from "@/app/_ui/qbo-band";
import { money, PageHead, Pill, shortDate, Table, Tabs } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { qboSummary } from "@/integrations/quickbooks/sync";

export const metadata = { title: "QuickBooks" };

const TABS = [
  { key: "invoice", label: "Invoices", href: "/finance/quickbooks" },
  { key: "bill", label: "Bills", href: "/finance/quickbooks?tab=bill" },
  { key: "payment", label: "Customer payments", href: "/finance/quickbooks?tab=payment" },
  { key: "bill_payment", label: "Bill payments", href: "/finance/quickbooks?tab=bill_payment" },
];

/** The QuickBooks mirror, document by document. Nothing here can be edited: change it in QuickBooks, then sync. */
export default async function QuickBooksPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser("viewQuickBooks");
  const db = await getDb();
  const today = todayIso();
  const tab = TABS.some((t) => t.key === sp.tab) ? sp.tab! : "invoice";
  const open = sp.open === "1";
  const [s, rows] = await Promise.all([
    qboSummary(db, today),
    db
      .select()
      .from(qboRecords)
      .where(open ? and(eq(qboRecords.entity, tab), gt(qboRecords.balance, 0)) : eq(qboRecords.entity, tab))
      .orderBy(desc(qboRecords.txnDate), desc(qboRecords.id))
      .limit(300),
  ]);
  const party = tab === "invoice" || tab === "payment" ? "Customer" : "Supplier";
  const hasBalance = tab === "invoice" || tab === "bill";
  const back = `/finance/quickbooks${tab === "invoice" ? "" : `?tab=${tab}`}`;
  return (
    <>
      <PageHead title="QuickBooks" lede="What the accounts in QuickBooks Online say, read-only. To change a document, change it in QuickBooks and sync again." />
      <Flash sp={sp} />
      <QboBand s={s} canSync={can(u.role, "syncQuickBooks")} back={back} full />
      <Tabs tabs={TABS} current={tab} />
      {hasBalance && (
        <p className="small">
          {open ? <a href={back}>Show all</a> : <a href={`${back}${back.includes("?") ? "&" : "?"}open=1`}>Show only unpaid</a>}
        </p>
      )}
      <Table>
        <thead>
          <tr>
            <th>Number</th>
            <th>{party}</th>
            <th>Date</th>
            {hasBalance && <th>Due</th>}
            <th className="n">Amount</th>
            {hasBalance && <th className="n">Balance</th>}
            {hasBalance && <th />}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.docNumber ?? <span className="muted">#{r.qboId}</span>}</td>
              <td>{r.name ?? "–"}</td>
              <td>{shortDate(r.txnDate, true)}</td>
              {hasBalance && <td>{shortDate(r.dueDate, true)}</td>}
              <td className="n">{money(r.amount, r.currency, 2)}</td>
              {hasBalance && <td className="n">{money(r.balance, r.currency, 2)}</td>}
              {hasBalance && (
                <td>{r.balance <= 0 ? <Pill tone="good">Paid</Pill> : r.dueDate && r.dueDate < today ? <Pill tone="bad">Past due</Pill> : <Pill>Open</Pill>}</td>
              )}
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={7} className="muted">
                Nothing synced yet. Press Sync now.
              </td>
            </tr>
          )}
        </tbody>
      </Table>
    </>
  );
}
