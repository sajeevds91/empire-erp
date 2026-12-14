import { and, eq, notInArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customers, qboConnection, qboCustomerMap, qboRecords } from "@/db/schema";
import { AGEING_BUCKETS, ageingBucket } from "@/domain/finance";
import { addDays } from "@/domain/dates";
import type { QboRow, QboSource } from "./types";

/*
 * Pulls QuickBooks into a read-only mirror. Each entity is replaced as a
 * whole: new and changed rows upserted, rows QuickBooks no longer has
 * removed. Nothing is ever written back to QuickBooks.
 */

export const normName = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export async function qboConnectionRow(db: Db) {
  const [c] = await db.select().from(qboConnection).limit(1);
  if (c) return c;
  const [n] = await db.insert(qboConnection).values({ mode: "sample" }).returning();
  return n;
}

async function replaceEntity(db: Db, entity: QboRow["entity"], rows: QboRow[]) {
  const now = new Date();
  for (const r of rows) {
    const v = {
      entity,
      qboId: r.qboId,
      docNumber: r.docNumber ?? null,
      name: r.name ?? null,
      txnDate: r.txnDate ?? null,
      dueDate: r.dueDate ?? null,
      amount: r.amount,
      balance: r.balance,
      currency: r.currency,
      exchangeRate: r.exchangeRate,
      data: r.data,
      syncedAt: now,
    };
    await db.insert(qboRecords).values(v).onConflictDoUpdate({ target: [qboRecords.entity, qboRecords.qboId], set: v });
  }
  const ids = rows.map((r) => r.qboId);
  await db.delete(qboRecords).where(ids.length ? and(eq(qboRecords.entity, entity), notInArray(qboRecords.qboId, ids)) : eq(qboRecords.entity, entity));
  return rows.length;
}

/** Same customer when the names match after lower-casing and dropping punctuation. Existing maps are kept. */
async function autoMap(db: Db, qboCustomers: QboRow[]) {
  const maps = await db.select().from(qboCustomerMap);
  const takenErp = new Set(maps.map((m) => m.customerId));
  const takenQbo = new Set(maps.map((m) => m.qboCustomerId));
  const erp = await db.select().from(customers);
  for (const q of qboCustomers) {
    if (takenQbo.has(q.qboId) || !q.name) continue;
    const c = erp.find((e) => !takenErp.has(e.id) && normName(e.name) === normName(q.name!));
    if (!c) continue;
    await db.insert(qboCustomerMap).values({ customerId: c.id, qboCustomerId: q.qboId, qboName: q.name, how: "auto" });
    takenErp.add(c.id);
    takenQbo.add(q.qboId);
  }
  // Keep the QuickBooks name on file current.
  for (const q of qboCustomers) if (q.name) await db.update(qboCustomerMap).set({ qboName: q.name }).where(eq(qboCustomerMap.qboCustomerId, q.qboId));
}

export async function syncQuickBooks(db: Db, source: QboSource, by: string) {
  const conn = await qboConnectionRow(db);
  try {
    const cust = await source.customers();
    const counts = {
      customers: await replaceEntity(db, "customer", cust),
      vendors: await replaceEntity(db, "vendor", await source.vendors()),
      invoices: await replaceEntity(db, "invoice", await source.invoices()),
      bills: await replaceEntity(db, "bill", await source.bills()),
      payments: await replaceEntity(db, "payment", await source.payments()),
      billPayments: await replaceEntity(db, "bill_payment", await source.billPayments()),
    };
    await autoMap(db, cust);
    await db.update(qboConnection).set({ mode: source.mode, lastSyncAt: new Date(), lastError: null, connectedBy: conn.connectedBy ?? by }).where(eq(qboConnection.id, conn.id));
    return counts;
  } catch (e) {
    await db.update(qboConnection).set({ lastError: e instanceof Error ? e.message : String(e) }).where(eq(qboConnection.id, conn.id));
    throw e;
  }
}

/** Finance at a glance from the mirror, in USD. */
export async function qboSummary(db: Db, today: string) {
  const conn = await qboConnectionRow(db);
  const rows = await db.select().from(qboRecords).where(sql`${qboRecords.entity} in ('invoice','bill') and ${qboRecords.balance} > 0`);
  const home = (r: (typeof rows)[number]) => r.balance * r.exchangeRate;
  const inv = rows.filter((r) => r.entity === "invoice");
  const bl = rows.filter((r) => r.entity === "bill");
  const aged = (list: typeof rows) =>
    AGEING_BUCKETS.map((bucket) => ({ bucket, amount: list.filter((r) => (r.dueDate ? ageingBucket(r.dueDate, today) : "current") === bucket).reduce((s, r) => s + home(r), 0) }));
  const soon = addDays(today, 14);
  return {
    receivables: inv.reduce((s, r) => s + home(r), 0),
    overdue: inv.filter((r) => r.dueDate && r.dueDate < today).reduce((s, r) => s + home(r), 0),
    payables: bl.reduce((s, r) => s + home(r), 0),
    payablesOverdue: bl.filter((r) => r.dueDate && r.dueDate < today).reduce((s, r) => s + home(r), 0),
    dueIn14: bl.filter((r) => r.dueDate && r.dueDate >= today && r.dueDate <= soon).reduce((s, r) => s + home(r), 0),
    agedAr: aged(inv),
    agedAp: aged(bl),
    lastSyncAt: conn.lastSyncAt,
    lastError: conn.lastError,
    mode: conn.mode as "sample" | "live",
  };
}
