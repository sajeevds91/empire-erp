import { and, asc, desc, eq, gte, inArray, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  bills,
  customers,
  employees,
  invoices,
  lots,
  muster,
  orderAllocations,
  orderLines,
  orders,
  payments,
  shopOrders,
  suppliers,
} from "@/db/schema";
import { addDays, monthEnd, todayIso } from "@/domain/dates";
import {
  ageing,
  ageingBucket,
  cashFlowWeeks,
  checkBillApproval,
  checkPayment,
  dueDate,
  openBalance,
  postCosting,
  promptPayments,
  type CashItem,
} from "@/domain/finance";
import { round2 } from "@/domain/money";
import { getSetting, nextNumber } from "./settings";
import { payrollPreview } from "./people";

/* ---------- customer invoices ---------- */

export async function createInvoice(
  db: Db,
  input: { customerId: number; orderId?: number | null; shipmentId?: number | null; issuedOn: string; amount: number; currency?: string; etimsRef?: string | null },
) {
  const c = await db.query.customers.findFirst({ where: eq(customers.id, input.customerId) });
  if (!c) throw new Error("Customer not found.");
  if (!(input.amount > 0)) throw new Error("The invoice amount must be above 0.");
  const invoiceNo = await nextNumber(db, "invoice");
  const [inv] = await db
    .insert(invoices)
    .values({
      invoiceNo,
      customerId: c.id,
      orderId: input.orderId ?? null,
      shipmentId: input.shipmentId ?? null,
      issuedOn: input.issuedOn,
      dueOn: dueDate(input.issuedOn, c.paymentTerms),
      currency: input.currency ?? c.currency,
      amount: round2(input.amount),
      etimsRef: input.etimsRef ?? null,
    })
    .returning();
  await refreshCustomerBalance(db, c.id);
  return inv;
}

export async function setInvoiceEtims(db: Db, id: number, ref: string) {
  if (!ref.trim()) throw new Error("Enter the KRA eTIMS reference.");
  await db.update(invoices).set({ etimsRef: ref.trim() }).where(eq(invoices.id, id));
}

export async function recordPayment(
  db: Db,
  input: { invoiceId: number; amount: number; method: "bank" | "mpesa"; ref?: string; paidOn: string; by: string },
) {
  const inv = await db.query.invoices.findFirst({ where: eq(invoices.id, input.invoiceId) });
  if (!inv) throw new Error("Invoice not found.");
  if (!["bank", "mpesa"].includes(input.method)) throw new Error("Choose bank or M-Pesa.");
  const r = checkPayment(inv, input.amount);
  await db.transaction(async (tx) => {
    await tx.insert(payments).values({ invoiceId: inv.id, amount: round2(input.amount), method: input.method, ref: input.ref ?? null, paidOn: input.paidOn, by: input.by });
    await tx.update(invoices).set({ paid: r.paid, status: r.settled ? "paid" : "open" }).where(eq(invoices.id, inv.id));
  });
  await refreshCustomerBalance(db, inv.customerId);
  return r;
}

/** Outstanding and overdue on the customer record follow the invoices, so the PI credit rules use real balances. */
export async function refreshCustomerBalance(db: Db, customerId: number, today = todayIso()) {
  const open = await db.select().from(invoices).where(and(eq(invoices.customerId, customerId), eq(invoices.status, "open")));
  const outstanding = round2(open.reduce((s, i) => s + openBalance(i), 0));
  const overdue = round2(open.filter((i) => i.dueOn < today).reduce((s, i) => s + openBalance(i), 0));
  await db.update(customers).set({ outstanding, overdue }).where(eq(customers.id, customerId));
}

export async function listInvoices(db: Db, opts: { customerId?: number; openOnly?: boolean } = {}) {
  const where = [];
  if (opts.customerId) where.push(eq(invoices.customerId, opts.customerId));
  if (opts.openOnly) where.push(eq(invoices.status, "open"));
  return db
    .select({ inv: invoices, customer: customers, order: orders })
    .from(invoices)
    .innerJoin(customers, eq(invoices.customerId, customers.id))
    .leftJoin(orders, eq(invoices.orderId, orders.id))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(invoices.issuedOn), desc(invoices.id));
}

export async function listPayments(db: Db, limit = 20) {
  return db
    .select({ p: payments, inv: invoices, customer: customers })
    .from(payments)
    .innerJoin(invoices, eq(payments.invoiceId, invoices.id))
    .innerJoin(customers, eq(invoices.customerId, customers.id))
    .orderBy(desc(payments.paidOn), desc(payments.id))
    .limit(limit);
}

export async function receivables(db: Db, today = todayIso()) {
  const open = await listInvoices(db, { openOnly: true });
  const total = ageing(open.map((r) => r.inv), today);
  const byCustomer = new Map<number, { customer: typeof customers.$inferSelect; buckets: ReturnType<typeof ageing>; total: number }>();
  for (const r of open) {
    const row = byCustomer.get(r.customer.id) ?? { customer: r.customer, buckets: ageing([], today), total: 0 };
    const b = ageingBucket(r.inv.dueOn, today);
    row.buckets[b] = round2(row.buckets[b] + openBalance(r.inv));
    row.total = round2(row.total + openBalance(r.inv));
    byCustomer.set(r.customer.id, row);
  }
  const outstanding = round2(Object.values(total).reduce((s, v) => s + v, 0));
  return { total, outstanding, overdue: round2(outstanding - total.current), byCustomer: [...byCustomer.values()].sort((a, b) => b.total - a.total) };
}

/* ---------- supplier bills ---------- */

export async function saveBill(db: Db, input: Omit<typeof bills.$inferInsert, "id" | "createdAt" | "status" | "approvedBy"> & { id?: number }) {
  const { id, ...values } = input;
  if (!values.billNo) throw new Error("Enter the supplier's bill number.");
  if (!(values.amount > 0)) throw new Error("The bill amount must be above 0.");
  if (id) {
    const b = await db.query.bills.findFirst({ where: eq(bills.id, id) });
    if (b?.status === "paid") throw new Error("A paid bill can't be changed.");
    await db.update(bills).set(values).where(eq(bills.id, id));
    return id;
  }
  const [b] = await db.insert(bills).values(values).returning();
  return b.id;
}

export async function setBillEtims(db: Db, id: number, etimsNo: string) {
  await db.update(bills).set({ etimsNo: etimsNo.trim() || null }).where(eq(bills.id, id));
}

export async function approveBill(db: Db, id: number, by: string) {
  const b = await db.query.bills.findFirst({ where: eq(bills.id, id) });
  if (!b) throw new Error("Bill not found.");
  if (b.status !== "draft") throw new Error("Only a draft bill can be approved.");
  checkBillApproval(b);
  await db.update(bills).set({ status: "approved", approvedBy: by }).where(eq(bills.id, id));
}

export async function payBill(db: Db, id: number) {
  const b = await db.query.bills.findFirst({ where: eq(bills.id, id) });
  if (!b) throw new Error("Bill not found.");
  if (b.status !== "approved") throw new Error("Approve the bill before paying it.");
  await db.update(bills).set({ status: "paid" }).where(eq(bills.id, id));
}

export async function listBills(db: Db, opts: { unpaidOnly?: boolean } = {}) {
  return db
    .select({ bill: bills, supplier: suppliers })
    .from(bills)
    .innerJoin(suppliers, eq(bills.supplierId, suppliers.id))
    .where(opts.unpaidOnly ? ne(bills.status, "paid") : undefined)
    .orderBy(asc(bills.dueOn), asc(bills.id));
}

/* ---------- auction prompt payments ---------- */

export async function promptSchedule(db: Db, today = todayIso()) {
  const recent = await db.select().from(lots).where(and(eq(lots.source, "auction"), gte(lots.saleDate, addDays(today, -30))));
  return promptPayments(recent).map((p) => ({ ...p, paid: p.dueOn < today }));
}

/* ---------- cash flow ---------- */

const toUsd = (amount: number, currency: string, kesPerUsd: number) => (currency === "KES" ? round2(amount / kesPerUsd) : amount);

/** Eight-week plan in USD: invoices due in, bills, auction prompts and payroll out. */
export async function cashFlow(db: Db, today = todayIso(), weeks = 8) {
  const { rate } = await getSetting(db, "kesPerUsd");
  const items: CashItem[] = [];
  for (const r of await listInvoices(db, { openOnly: true })) {
    items.push({ date: r.inv.dueOn, amount: toUsd(openBalance(r.inv), r.inv.currency, rate), kind: "in", label: `${r.inv.invoiceNo} ${r.customer.name}` });
  }
  for (const r of await listBills(db, { unpaidOnly: true })) {
    items.push({ date: r.bill.dueOn, amount: toUsd(r.bill.amount, r.bill.currency, rate), kind: "out", label: `${r.supplier.name} ${r.bill.billNo}` });
  }
  for (const p of await promptSchedule(db, today)) {
    if (!p.paid) items.push({ date: p.dueOn, amount: p.amount, kind: "out", label: `Auction prompt ${p.broker} sale ${p.saleNo}` });
  }
  const horizonEnd = addDays(today, weeks * 7);
  for (let d = today; d <= horizonEnd; d = addDays(monthEnd(d), 1)) {
    const pay = await payrollPreview(db, d.slice(0, 7));
    if (pay.totals.employerCost > 0) items.push({ date: monthEnd(d), amount: toUsd(pay.totals.employerCost, "KES", rate), kind: "out", label: `Payroll ${d.slice(0, 7)}` });
  }
  return { weeks: cashFlowWeeks(items, today, weeks, 0), items };
}

/* ---------- pre vs post costing ---------- */

export async function orderCosting(db: Db, orderIds?: number[]) {
  const { rate } = await getSetting(db, "kesPerUsd");
  const cost = await getSetting(db, "cost");
  const os = await db
    .select({ order: orders, customer: customers })
    .from(orders)
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(orderIds ? inArray(orders.id, orderIds) : inArray(orders.status, ["allocated", "in_production", "packed", "shipped", "closed"]))
    .orderBy(desc(orders.id));
  const out = [];
  for (const { order, customer } of os) {
    const lines = await db.select().from(orderLines).where(eq(orderLines.orderId, order.id));
    if (!lines.length) continue;
    const allocs = await db.select().from(orderAllocations).where(inArray(orderAllocations.orderLineId, lines.map((l) => l.id)));
    const kg = lines.reduce((s, l) => s + l.kg, 0);
    const revenue = lines.reduce((s, l) => s + l.kg * l.pricePerKg, 0);
    const c = (l: (typeof lines)[number], k: string) => Number((l.costing as Record<string, number> | null)?.[k] ?? 0);
    const preTea = lines.reduce((s, l) => s + l.kg * c(l, "teaPerKg"), 0);
    const preOther = lines.reduce((s, l) => s + l.kg * (c(l, "packingPerKg") + c(l, "overheadPerKg") + c(l, "freightPerKg") + c(l, "financePerKg")), 0);
    const preLabour = kg * cost.labourPerKg;
    const postTea = allocs.reduce((s, a) => s + a.kg * a.costPerKg, 0);
    const sos = await db.select().from(shopOrders).where(eq(shopOrders.orderId, order.id));
    let labourKes = 0;
    if (sos.length) {
      const m = await db
        .select({ m: muster, e: employees })
        .from(muster)
        .innerJoin(employees, eq(muster.employeeId, employees.id))
        .where(inArray(muster.shopOrderId, sos.map((s) => s.id)));
      labourKes = m.reduce((s, r) => s + r.m.days * (r.e.payBasis === "daily" ? r.e.rate : r.e.rate / 26), 0);
    }
    const postLabour = labourKes / rate;
    const hasActuals = allocs.length > 0;
    out.push({
      order,
      customer,
      kg,
      revenue: round2(revenue),
      hasActuals,
      labourKes: round2(labourKes),
      ...postCosting({ kg, revenue, preTea, postTea: hasActuals ? postTea : preTea, preOther, preLabour, postLabour: labourKes > 0 ? postLabour : preLabour }),
    });
  }
  return out;
}
