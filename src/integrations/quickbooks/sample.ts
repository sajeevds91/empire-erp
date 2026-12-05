import type { Db } from "@/db/client";
import { bills, customers, invoices, payments, suppliers } from "@/db/schema";
import { getSetting } from "@/services/settings";
import { agedFrom } from "./aged";
import type { QboRow, QboSource } from "./types";

/*
 * Pretends to be a QuickBooks sandbox company, built from the ERP's own
 * invoices, bills and payments with QuickBooks-style ids. No Intuit account
 * and no network: this is what runs until live keys are supplied.
 */

/** The sample books keep one buyer under its legal name, so the mapping table has something to do. */
const LEGAL_NAMES: Record<string, string> = { "DEMO-PK": "Indus Leaf Traders (Pvt) Ltd" };

export function sampleSource(db: Db, today: string): QboSource {
  let cache: Promise<Record<QboRow["entity"], QboRow[]>> | null = null;
  const load = () =>
    (cache ??= (async () => {
      const rate = (await getSetting(db, "kesPerUsd")).rate || 1;
      const fx = (cur: string) => (cur === "KES" ? 1 / rate : 1);
      const cs = await db.select().from(customers);
      const ss = await db.select().from(suppliers);
      const cName = new Map(cs.map((c) => [c.id, LEGAL_NAMES[c.code] ?? c.name]));
      const sName = new Map(ss.map((s) => [s.id, s.name]));
      const inv = await db.select().from(invoices);
      const invNo = new Map(inv.map((i) => [i.id, i]));
      const pays = await db.select().from(payments);
      const bl = await db.select().from(bills);
      const r2 = (n: number) => Math.round(n * 100) / 100;
      return {
        customer: cs.map((c) => ({ entity: "customer", qboId: String(100 + c.id), name: cName.get(c.id)!, amount: 0, balance: 0, currency: c.currency, exchangeRate: fx(c.currency), data: { country: c.country } })),
        vendor: ss.map((s) => ({ entity: "vendor", qboId: String(400 + s.id), name: s.name, amount: 0, balance: 0, currency: "KES", exchangeRate: fx("KES"), data: {} })),
        invoice: inv.map((i) => ({
          entity: "invoice",
          qboId: String(1000 + i.id),
          docNumber: i.invoiceNo,
          name: cName.get(i.customerId) ?? null,
          txnDate: i.issuedOn,
          dueDate: i.dueOn,
          amount: i.amount,
          balance: r2(Math.max(0, i.amount - i.paid)),
          currency: i.currency,
          exchangeRate: fx(i.currency),
          data: { customerRef: String(100 + i.customerId) },
        })),
        payment: pays.map((p) => {
          const i = invNo.get(p.invoiceId);
          return {
            entity: "payment",
            qboId: String(5000 + p.id),
            docNumber: p.ref,
            name: i ? (cName.get(i.customerId) ?? null) : null,
            txnDate: p.paidOn,
            amount: p.amount,
            balance: 0,
            currency: i?.currency ?? "USD",
            exchangeRate: fx(i?.currency ?? "USD"),
            data: { invoice: i?.invoiceNo, method: p.method },
          };
        }),
        bill: bl.map((b) => ({
          entity: "bill",
          qboId: String(3000 + b.id),
          docNumber: b.billNo,
          name: sName.get(b.supplierId) ?? null,
          txnDate: b.issuedOn,
          dueDate: b.dueOn,
          amount: b.amount,
          balance: b.status === "paid" ? 0 : b.amount,
          currency: b.currency,
          exchangeRate: fx(b.currency),
          data: { vendorRef: String(400 + b.supplierId), kind: b.kind },
        })),
        bill_payment: bl
          .filter((b) => b.status === "paid")
          .map((b) => ({ entity: "bill_payment", qboId: String(7000 + b.id), docNumber: b.billNo, name: sName.get(b.supplierId) ?? null, txnDate: b.dueOn, amount: b.amount, balance: 0, currency: b.currency, exchangeRate: fx(b.currency), data: { bill: b.billNo } })),
      } as Record<QboRow["entity"], QboRow[]>;
    })());
  return {
    mode: "sample",
    customers: async () => (await load()).customer,
    vendors: async () => (await load()).vendor,
    invoices: async () => (await load()).invoice,
    bills: async () => (await load()).bill,
    payments: async () => (await load()).payment,
    billPayments: async () => (await load()).bill_payment,
    agedReceivables: async () => agedFrom((await load()).invoice, today),
    agedPayables: async () => agedFrom((await load()).bill, today),
  };
}
