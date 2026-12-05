import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { qboConnection } from "@/db/schema";
import { open, seal } from "@/lib/crypto-box";
import { agedFrom } from "./aged";
import { qboEnvironment, refreshTokens } from "./oauth";
import type { QboRow, QboSource } from "./types";

/*
 * A live QuickBooks Online company, read through the v3 query API. Read-only:
 * this file never creates or changes anything in QuickBooks. Not called in
 * tests; it runs only once live keys and a connection exist.
 */

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function liveSource(conn: { realmId: string; accessToken: string }, today: string): QboSource {
  const host = qboEnvironment() === "production" ? "https://quickbooks.api.intuit.com" : "https://sandbox-quickbooks.api.intuit.com";
  async function query(entity: string): Promise<J[]> {
    const out: J[] = [];
    for (let start = 1; ; start += 1000) {
      const q = `select * from ${entity} startposition ${start} maxresults 1000`;
      const url = `${host}/v3/company/${encodeURIComponent(conn.realmId)}/query?query=${encodeURIComponent(q)}&minorversion=75`;
      const r = await fetch(url, { headers: { Authorization: `Bearer ${conn.accessToken}`, Accept: "application/json" } });
      if (!r.ok) throw new Error(`QuickBooks answered ${r.status} reading ${entity}.`);
      const page = ((await r.json()) as J).QueryResponse?.[entity] ?? [];
      out.push(...page);
      if (page.length < 1000) return out;
    }
  }
  const money = (n: unknown) => (typeof n === "number" ? n : Number(n ?? 0)) || 0;
  const row = (entity: QboRow["entity"], x: J, name: string | undefined, extra: Partial<QboRow> = {}): QboRow => ({
    entity,
    qboId: String(x.Id),
    docNumber: x.DocNumber ?? null,
    name: name ?? null,
    txnDate: x.TxnDate ?? null,
    dueDate: x.DueDate ?? null,
    amount: money(x.TotalAmt),
    balance: money(x.Balance),
    currency: x.CurrencyRef?.value ?? "USD",
    exchangeRate: money(x.ExchangeRate) || 1,
    data: { syncToken: x.SyncToken, privateNote: x.PrivateNote ?? null },
    ...extra,
  });
  let inv: Promise<QboRow[]> | null = null;
  let bl: Promise<QboRow[]> | null = null;
  const invoices = () => (inv ??= query("Invoice").then((xs) => xs.map((x) => row("invoice", x, x.CustomerRef?.name, { data: { customerRef: x.CustomerRef?.value } }))));
  const bills = () => (bl ??= query("Bill").then((xs) => xs.map((x) => row("bill", x, x.VendorRef?.name, { data: { vendorRef: x.VendorRef?.value } }))));
  return {
    mode: "live",
    customers: () => query("Customer").then((xs) => xs.map((x) => row("customer", x, x.DisplayName, { amount: 0, balance: money(x.Balance) }))),
    vendors: () => query("Vendor").then((xs) => xs.map((x) => row("vendor", x, x.DisplayName, { amount: 0, balance: money(x.Balance) }))),
    invoices,
    bills,
    payments: () => query("Payment").then((xs) => xs.map((x) => row("payment", x, x.CustomerRef?.name, { docNumber: x.PaymentRefNum ?? null, balance: 0 }))),
    billPayments: () => query("BillPayment").then((xs) => xs.map((x) => row("bill_payment", x, x.VendorRef?.name, { balance: 0 }))),
    agedReceivables: async () => agedFrom(await invoices(), today),
    agedPayables: async () => agedFrom(await bills(), today),
  };
}

/** The live source for the stored connection, refreshing the access token when it has run out. */
export async function liveSourceFor(db: Db, today: string): Promise<QboSource> {
  const [c] = await db.select().from(qboConnection).limit(1);
  if (!c || c.mode !== "live" || !c.realmId || !c.accessTokenEnc || !c.refreshTokenEnc) throw new Error("QuickBooks is not connected.");
  let accessToken = open(c.accessTokenEnc);
  if (!c.expiresAt || c.expiresAt <= new Date()) {
    const t = await refreshTokens(open(c.refreshTokenEnc));
    await db.update(qboConnection).set({ accessTokenEnc: seal(t.accessToken), refreshTokenEnc: seal(t.refreshToken), expiresAt: t.expiresAt }).where(eq(qboConnection.id, c.id));
    accessToken = t.accessToken;
  }
  return liveSource({ realmId: c.realmId, accessToken }, today);
}
