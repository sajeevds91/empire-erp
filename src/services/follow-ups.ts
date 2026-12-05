import { and, asc, eq, lte } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customers, followUps, orders } from "@/db/schema";

export type FollowUpOwner = "agent" | "sales" | "coordinator";

const DAY = 86_400_000;

export async function scheduleFollowUp(
  db: Db,
  input: { customerId: number; orderId?: number | null; inDays?: number; dueAt?: Date; reason: string; owner: FollowUpOwner; by: string },
) {
  const dueAt = input.dueAt ?? new Date(Date.now() + (input.inDays ?? 1) * DAY);
  const [f] = await db
    .insert(followUps)
    .values({
      customerId: input.customerId,
      orderId: input.orderId ?? null,
      dueAt,
      reason: input.reason,
      owner: input.owner,
      createdBy: input.by,
    })
    .returning();
  return f;
}

export async function completeFollowUp(
  db: Db,
  id: number,
  input: { outcome: string; by: string; nextInDays?: number; nextReason?: string; nextOwner?: FollowUpOwner },
) {
  const f = await db.query.followUps.findFirst({ where: eq(followUps.id, id) });
  if (!f) throw new Error("Follow-up not found.");
  if (f.status !== "open") throw new Error("That follow-up is already closed.");
  await db
    .update(followUps)
    .set({ status: "done", outcome: input.outcome, doneBy: input.by, doneAt: new Date() })
    .where(eq(followUps.id, id));
  if (input.nextInDays !== undefined && input.nextInDays > 0) {
    return scheduleFollowUp(db, {
      customerId: f.customerId,
      orderId: f.orderId,
      inDays: input.nextInDays,
      reason: input.nextReason ?? f.reason,
      owner: input.nextOwner ?? (f.owner as FollowUpOwner),
      by: input.by,
    });
  }
  return null;
}

/** Closes open follow-ups of an order, e.g. when it is cancelled or closed. */
export async function closeOrderFollowUps(db: Db, orderId: number, outcome: string, by: string) {
  await db
    .update(followUps)
    .set({ status: "cancelled", outcome, doneBy: by, doneAt: new Date() })
    .where(and(eq(followUps.orderId, orderId), eq(followUps.status, "open")));
}

export async function listFollowUps(
  db: Db,
  opts: { dueBefore?: Date; owner?: FollowUpOwner; customerId?: number; openOnly?: boolean } = {},
) {
  const where = [];
  if (opts.openOnly !== false) where.push(eq(followUps.status, "open"));
  if (opts.dueBefore) where.push(lte(followUps.dueAt, opts.dueBefore));
  if (opts.owner) where.push(eq(followUps.owner, opts.owner));
  if (opts.customerId) where.push(eq(followUps.customerId, opts.customerId));
  return db
    .select({ f: followUps, customer: customers, order: orders })
    .from(followUps)
    .innerJoin(customers, eq(followUps.customerId, customers.id))
    .leftJoin(orders, eq(followUps.orderId, orders.id))
    .where(where.length ? and(...where) : undefined)
    .orderBy(asc(followUps.dueAt));
}
