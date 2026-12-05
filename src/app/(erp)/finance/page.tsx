import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { AGE_COLORS, CashFlowChart, StackBar } from "@/app/_ui/charts";
import { kg, money, num, PageHead, Panel, Pill, shortDate, Stat, Table, Tabs, usd } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { AGEING_BUCKETS, ageingBucket, openBalance } from "@/domain/finance";
import { cashFlow, listBills, listInvoices, listPayments, orderCosting, promptSchedule, receivables } from "@/services/finance";
import { listSuppliers } from "@/services/procurement";
import { QboBand } from "@/app/_ui/qbo-band";
import { CapitalFx } from "./capital-fx";
import { qboSummary } from "@/integrations/quickbooks/sync";
import { billStepAction, invoiceEtimsAction, recordPaymentAction, saveBillAction } from "@/app/actions/v2";

export const metadata = { title: "Finance" };

const TABS = [
  { key: "receivables", label: "Receivables", href: "/finance" },
  { key: "bills", label: "Supplier bills", href: "/finance?tab=bills" },
  { key: "prompts", label: "Auction prompts", href: "/finance?tab=prompts" },
  { key: "cash", label: "Cash flow", href: "/finance?tab=cash" },
  { key: "costing", label: "Pre vs post costing", href: "/finance?tab=costing" },
  { key: "capital", label: "Capital and FX", href: "/finance?tab=capital" },
];
const BUCKET = (b: string) => (b === "current" ? "Not yet due" : `${b} days`);

export default async function FinancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser("viewFinance");
  const db = await getDb();
  const tab = TABS.some((t) => t.key === sp.tab) ? sp.tab! : "receivables";
  const edit = can(u.role, "editFinance");
  return (
    <>
      <PageHead title="Finance" lede="Money owed to us, money we owe, and what the next eight weeks look like. Amounts in USD unless marked KES." />
      <Flash sp={sp} />
      {can(u.role, "viewQuickBooks") && <QboBand s={await qboSummary(db, todayIso())} canSync={can(u.role, "syncQuickBooks")} back="/finance" />}
      <Tabs tabs={TABS} current={tab} />
      {tab === "receivables" && <Receivables edit={edit} />}
      {tab === "bills" && <Bills edit={edit} />}
      {tab === "prompts" && <Prompts />}
      {tab === "cash" && <Cash />}
      {tab === "costing" && <Costing />}
      {tab === "capital" && <CapitalFx edit={edit} />}
    </>
  );
}

async function Receivables({ edit }: { edit: boolean }) {
  const db = await getDb();
  const today = todayIso();
  const [r, invs, pays] = await Promise.all([receivables(db, today), listInvoices(db), listPayments(db, 12)]);
  const open = invs.filter((i) => i.inv.status === "open");
  return (
    <>
      <div className="dash" style={{ marginBottom: 16 }}>
        <Panel className="s8" title="Ageing">
          <div className="stats" style={{ marginBottom: 14 }}>
            <Stat label="Owed to us" value={usd(r.outstanding)} />
            <Stat label="Overdue" value={usd(r.overdue)} tone={r.overdue ? "bad" : undefined} />
            <Stat label="Over 90 days" value={usd(r.total["90+"])} tone={r.total["90+"] ? "bad" : undefined} />
          </div>
          <StackBar parts={AGEING_BUCKETS.map((b, i) => ({ label: BUCKET(b), value: r.total[b], color: AGE_COLORS[i] }))} />
        </Panel>
        <Panel className="s4" title="Latest payments">
          <ul className="list-plain">
            {pays.slice(0, 6).map((p) => (
              <li key={p.p.id}>
                <span className="small">
                  {p.customer.name}
                  <div className="muted">
                    {p.inv.invoiceNo}, {p.p.method === "mpesa" ? "M-Pesa" : "bank"}
                  </div>
                </span>
                <span className="when num">
                  {money(p.p.amount, p.inv.currency)}
                  <div>{shortDate(p.p.paidOn)}</div>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      <h2>By customer</h2>
      <Table>
        <thead>
          <tr>
            <th>Customer</th>
            {AGEING_BUCKETS.map((b) => (
              <th key={b} className="n">
                {BUCKET(b)}
              </th>
            ))}
            <th className="n">Total</th>
            <th className="n">Credit limit</th>
          </tr>
        </thead>
        <tbody>
          {r.byCustomer.map((c) => (
            <tr key={c.customer.id}>
              <td>
                <Link href={`/customers`}>{c.customer.name}</Link>
                {c.customer.creditHold && <> <Pill tone="bad">Credit hold</Pill></>}
                <div className="small muted">{c.customer.paymentTerms}</div>
              </td>
              {AGEING_BUCKETS.map((b) => (
                <td key={b} className={`n ${b !== "current" && c.buckets[b] > 0 ? "worse" : ""}`}>
                  {c.buckets[b] ? usd(c.buckets[b]) : "–"}
                </td>
              ))}
              <td className="n">
                <b>{usd(c.total)}</b>
              </td>
              <td className={`n ${c.total > c.customer.creditLimit ? "worse" : "muted"}`}>{usd(c.customer.creditLimit)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <h2>Open invoices</h2>
      <Table>
        <thead>
          <tr>
            <th>Invoice</th>
            <th>Customer</th>
            <th>Issued</th>
            <th>Due</th>
            <th className="n">Amount</th>
            <th className="n">Paid</th>
            <th className="n">Open</th>
            <th>KRA eTIMS</th>
            {edit && <th>Record a payment</th>}
          </tr>
        </thead>
        <tbody>
          {open.map(({ inv, customer, order }) => {
            const bucket = ageingBucket(inv.dueOn, today);
            return (
              <tr key={inv.id}>
                <td className="nowrap">
                  {inv.invoiceNo}
                  {order && (
                    <div className="small">
                      <Link href={`/orders/${order.id}`}>{order.orderNo}</Link>
                    </div>
                  )}
                </td>
                <td>{customer.name}</td>
                <td className="nowrap">{shortDate(inv.issuedOn)}</td>
                <td className={`nowrap ${bucket !== "current" ? "worse" : ""}`}>
                  {shortDate(inv.dueOn)}
                  {bucket !== "current" && <div className="small">{BUCKET(bucket)} late</div>}
                </td>
                <td className="n">{money(inv.amount, inv.currency)}</td>
                <td className="n">{inv.paid ? money(inv.paid, inv.currency) : "–"}</td>
                <td className="n">
                  <b>{money(openBalance(inv), inv.currency)}</b>
                </td>
                <td className="small">
                  {inv.etimsRef ?? (
                    edit ? (
                      <form action={invoiceEtimsAction} className="inline">
                        <input type="hidden" name="id" value={inv.id} />
                        <input name="ref" placeholder="eTIMS ref" aria-label="eTIMS reference" style={{ width: 120 }} required />
                        <button className="small secondary">Save</button>
                      </form>
                    ) : (
                      <Pill tone="warn">Missing</Pill>
                    )
                  )}
                </td>
                {edit && (
                  <td>
                    <form action={recordPaymentAction} className="inline">
                      <input type="hidden" name="invoiceId" value={inv.id} />
                      <input name="amount" type="number" step="0.01" defaultValue={openBalance(inv)} aria-label="Amount" style={{ width: 110 }} />
                      <select name="method" aria-label="Paid by">
                        <option value="bank">Bank</option>
                        <option value="mpesa">M-Pesa</option>
                      </select>
                      <input name="ref" placeholder="Reference" aria-label="Payment reference" style={{ width: 110 }} />
                      <button className="small">Record</button>
                    </form>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </Table>
    </>
  );
}

async function Bills({ edit }: { edit: boolean }) {
  const db = await getDb();
  const today = todayIso();
  const [rows, suppliers] = await Promise.all([listBills(db), listSuppliers(db)]);
  const unpaid = rows.filter((r) => r.bill.status !== "paid");
  const noEtims = unpaid.filter((r) => !r.bill.etimsNo);
  return (
    <>
      <div className="msg info">A supplier bill can&apos;t be approved for payment until its KRA eTIMS invoice number is recorded.</div>
      <div className="grid" style={{ marginBottom: 16 }}>
        <div className="panel"><Stat label="Unpaid bills" value={num(unpaid.length)} /></div>
        <div className="panel"><Stat label="Missing eTIMS" value={num(noEtims.length)} tone={noEtims.length ? "warn" : undefined} /></div>
        <div className="panel"><Stat label="Approved, waiting to pay" value={num(unpaid.filter((r) => r.bill.status === "approved").length)} /></div>
        <div className="panel"><Stat label="Overdue" value={num(unpaid.filter((r) => r.bill.dueOn < today).length)} tone={unpaid.some((r) => r.bill.dueOn < today) ? "bad" : undefined} /></div>
      </div>
      <Table>
        <thead>
          <tr>
            <th>Supplier</th>
            <th>Bill</th>
            <th>Due</th>
            <th className="n">Amount</th>
            <th>eTIMS number</th>
            <th>Status</th>
            {edit && <th>Next step</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ bill: b, supplier: s }) => (
            <tr key={b.id} className={b.status === "paid" ? "dim" : ""}>
              <td>
                {s.name}
                <div className="small muted">eTIMS {s.etimsStatus.replace("_", " ")}</div>
              </td>
              <td className="nowrap">
                {b.billNo}
                <div className="small muted">{b.kind}</div>
              </td>
              <td className={`nowrap ${b.status !== "paid" && b.dueOn < today ? "worse" : ""}`}>{shortDate(b.dueOn)}</td>
              <td className="n">{money(b.amount, b.currency)}</td>
              <td className="small">
                {b.etimsNo ??
                  (edit && b.status === "draft" ? (
                    <form action={billStepAction} className="inline">
                      <input type="hidden" name="id" value={b.id} />
                      <input type="hidden" name="step" value="etims" />
                      <input name="etimsNo" placeholder="eTIMS number" aria-label="eTIMS number" style={{ width: 130 }} required />
                      <button className="small secondary">Save</button>
                    </form>
                  ) : (
                    <Pill tone="warn">Missing</Pill>
                  ))}
              </td>
              <td>
                <Pill tone={b.status === "paid" ? "good" : b.status === "approved" ? "info" : ""}>{b.status === "draft" ? "Draft" : b.status === "approved" ? "Approved" : "Paid"}</Pill>
              </td>
              {edit && (
                <td>
                  {b.status === "draft" && (
                    <form action={billStepAction}>
                      <input type="hidden" name="id" value={b.id} />
                      <input type="hidden" name="step" value="approve" />
                      <button className="small" disabled={!b.etimsNo} title={b.etimsNo ? undefined : "Record the eTIMS number first"}>
                        Approve
                      </button>
                    </form>
                  )}
                  {b.status === "approved" && (
                    <form action={billStepAction}>
                      <input type="hidden" name="id" value={b.id} />
                      <input type="hidden" name="step" value="pay" />
                      <button className="small secondary">Mark paid</button>
                    </form>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
      {edit && (
        <Panel title="Enter a supplier bill">
          <form action={saveBillAction} className="inline">
            <label>
              Supplier
              <select name="supplierId" required>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Bill number
              <input name="billNo" required />
            </label>
            <label>
              Kind
              <select name="kind">
                {["packaging", "freight", "transport", "broker", "utilities", "other"].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label>
              Issued
              <input type="date" name="issuedOn" defaultValue={today} />
            </label>
            <label>
              Due
              <input type="date" name="dueOn" required />
            </label>
            <label>
              Currency
              <select name="currency">
                <option>KES</option>
                <option>USD</option>
              </select>
            </label>
            <label>
              Amount
              <input name="amount" type="number" step="0.01" required />
            </label>
            <label>
              eTIMS number
              <input name="etimsNo" placeholder="If on the invoice" />
            </label>
            <button>Enter bill</button>
          </form>
        </Panel>
      )}
    </>
  );
}

async function Prompts() {
  const db = await getDb();
  const rows = await promptSchedule(db);
  const due = rows.filter((r) => !r.paid);
  return (
    <>
      <p className="lede muted">Auction tea is paid to the broker on the prompt date, 14 days after the sale: hammer price plus levy, for every lot we bought.</p>
      <div className="grid" style={{ marginBottom: 16 }}>
        <div className="panel"><Stat label="Prompts still to pay" value={usd(due.reduce((s, r) => s + r.amount, 0))} sub={`${due.length} broker payments`} /></div>
        <div className="panel"><Stat label="Next prompt" value={due[0] ? shortDate(due[0].dueOn) : "–"} sub={due[0]?.broker} /></div>
      </div>
      <Table>
        <thead>
          <tr>
            <th>Sale</th>
            <th>Broker</th>
            <th>Sale date</th>
            <th>Prompt date</th>
            <th className="n">Kg</th>
            <th className="n">Amount</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.saleNo}${r.broker}`} className={r.paid ? "dim" : ""}>
              <td>{r.saleNo}</td>
              <td>{r.broker}</td>
              <td>{shortDate(r.saleDate)}</td>
              <td>{shortDate(r.dueOn)}</td>
              <td className="n">{kg(r.kg)}</td>
              <td className="n">{usd(r.amount)}</td>
              <td>{r.paid ? <Pill>Prompt passed</Pill> : <Pill tone="warn">To pay</Pill>}</td>
            </tr>
          ))}
        </tbody>
      </Table>
    </>
  );
}

async function Cash() {
  const db = await getDb();
  const { weeks, items } = await cashFlow(db);
  const today = todayIso();
  return (
    <>
      <Panel title="Next eight weeks">
        <CashFlowChart weeks={weeks} />
        <p className="hint" style={{ marginTop: 8 }}>
          Open invoices on their due dates, unpaid supplier bills, auction prompts and month-end payroll. Overdue items count in the first week. KES is converted at the rate in Settings.
        </p>
      </Panel>
      <Table>
        <thead>
          <tr>
            <th>Week of</th>
            <th className="n">In</th>
            <th className="n">Out</th>
            <th className="n">Net</th>
            <th className="n">Running balance</th>
          </tr>
        </thead>
        <tbody>
          {weeks.map((w) => (
            <tr key={w.weekOf}>
              <td>{shortDate(w.weekOf)}</td>
              <td className="n">{usd(w.inflow)}</td>
              <td className="n">{usd(w.outflow)}</td>
              <td className={`n ${w.net < 0 ? "worse" : ""}`}>{usd(w.net)}</td>
              <td className={`n ${w.closing < 0 ? "worse" : ""}`}>{usd(w.closing)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <h2>What goes into it</h2>
      <Table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Item</th>
            <th className="n">In</th>
            <th className="n">Out</th>
          </tr>
        </thead>
        <tbody>
          {[...items]
            .sort((a, b) => (a.date < b.date ? -1 : 1))
            .map((i, n) => (
              <tr key={n}>
                <td className={i.date < today ? "worse nowrap" : "nowrap"}>{shortDate(i.date)}</td>
                <td>{i.label}</td>
                <td className="n">{i.kind === "in" ? usd(i.amount) : ""}</td>
                <td className="n">{i.kind === "out" ? usd(i.amount) : ""}</td>
              </tr>
            ))}
        </tbody>
      </Table>
    </>
  );
}

async function Costing() {
  const db = await getDb();
  const rows = await orderCosting(db);
  return (
    <>
      <p className="lede muted">
        Pre is what the PI was priced on. Post uses the cost of the lots actually allocated (FIFO) and the casual days booked to the order&apos;s shop orders in the muster.
      </p>
      <Table>
        <thead>
          <tr>
            <th>Order</th>
            <th>Customer</th>
            <th className="n">Kg</th>
            <th className="n">Revenue</th>
            <th className="n">Cost, pre</th>
            <th className="n">Cost, post</th>
            <th className="n">Tea variance</th>
            <th className="n">Labour variance</th>
            <th className="n">Margin pre</th>
            <th className="n">Margin post</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.order.id}>
              <td>
                <Link href={`/orders/${r.order.id}`}>{r.order.orderNo}</Link>
              </td>
              <td>{r.customer.name}</td>
              <td className="n">{num(r.kg)}</td>
              <td className="n">{usd(r.revenue)}</td>
              <td className="n">{usd(r.preCost)}</td>
              <td className="n">{usd(r.postCost)}</td>
              <td className={`n ${r.teaVariance > 0 ? "worse" : r.teaVariance < 0 ? "better" : ""}`}>{usd(r.teaVariance)}</td>
              <td className={`n ${r.labourVariance > 0 ? "worse" : r.labourVariance < 0 ? "better" : ""}`}>
                {usd(r.labourVariance)}
                {r.labourKes > 0 && <div className="small muted">KES {num(r.labourKes)} booked</div>}
              </td>
              <td className="n">{num(r.preMarginPct, 1)}%</td>
              <td className={`n ${r.postMarginPct < r.preMarginPct ? "worse" : ""}`}>{num(r.postMarginPct, 1)}%</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="hint">Positive variance means it cost more than priced.</p>
    </>
  );
}
