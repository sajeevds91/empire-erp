"use server";
import { and, eq, or } from "drizzle-orm";
import { getDb } from "@/db/client";
import { qboConnection, qboCustomerMap, qboRecords } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { todayIso } from "@/domain/dates";
import { liveSourceFor } from "@/integrations/quickbooks/live";
import { sampleSource } from "@/integrations/quickbooks/sample";
import { qboConnectionRow, syncQuickBooks } from "@/integrations/quickbooks/sync";
import { attempt, num, str } from "./util";

const back = (fd: FormData) => {
  const b = str(fd, "back");
  return b.startsWith("/") && !b.includes("#") ? b : "/finance/quickbooks";
};

export async function syncQboAction(fd: FormData) {
  const u = await requireUser("syncQuickBooks");
  await attempt(back(fd), async () => {
    const db = await getDb();
    const today = todayIso();
    const conn = await qboConnectionRow(db);
    const source = conn.mode === "live" ? await liveSourceFor(db, today) : sampleSource(db, today);
    const n = await syncQuickBooks(db, source, u.name);
    const to = back(fd);
    return `${to}${to.includes("?") ? "&" : "?"}ok=${encodeURIComponent(`Synced ${n.invoices} invoices, ${n.bills} bills, ${n.payments + n.billPayments} payments and ${n.customers} customers.`)}`;
  });
}

/** Ties a QuickBooks customer to an ERP customer by hand, or unties it. */
export async function mapQboCustomerAction(fd: FormData) {
  await requireUser("manageQuickBooks");
  await attempt("/settings?tab=quickbooks", async () => {
    const db = await getDb();
    const qboId = str(fd, "qboId");
    const customerId = num(fd, "customerId");
    const rec = await db.query.qboRecords.findFirst({ where: and(eq(qboRecords.entity, "customer"), eq(qboRecords.qboId, qboId)) });
    if (!rec) throw new Error("That QuickBooks customer isn't in the last sync.");
    await db.delete(qboCustomerMap).where(customerId ? or(eq(qboCustomerMap.qboCustomerId, qboId), eq(qboCustomerMap.customerId, customerId)) : eq(qboCustomerMap.qboCustomerId, qboId));
    if (customerId) await db.insert(qboCustomerMap).values({ customerId, qboCustomerId: qboId, qboName: rec.name ?? qboId, how: "manual" });
  }, "Customer mapping saved.");
}

/** Back to the sample books: forgets the live tokens. Nothing in QuickBooks changes. */
export async function useQboSampleAction() {
  await requireUser("manageQuickBooks");
  await attempt("/settings?tab=quickbooks", async () => {
    const db = await getDb();
    const c = await qboConnectionRow(db);
    await db.update(qboConnection).set({ mode: "sample", realmId: null, accessTokenEnc: null, refreshTokenEnc: null, expiresAt: null, lastError: null }).where(eq(qboConnection.id, c.id));
  }, "Disconnected. Using the sample books until QuickBooks is connected again.");
}
