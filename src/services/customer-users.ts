import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customers, customerUsers } from "@/db/schema";
import { generatePassword, hashPassword, passwordProblem, verifyPassword } from "@/lib/password";
import { normEmail } from "./users";

/*
 * Customers' own portal logins. Kept apart from staff users: a different
 * table, a different cookie and a different token audience.
 */

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

type Row = typeof customerUsers.$inferSelect;
export type PublicCustomerUser = Omit<Row, "passwordHash">;

function strip(u: Row): PublicCustomerUser {
  const { passwordHash: _omit, ...rest } = u;
  return rest;
}

/** A new portal login with a one-time password, returned once so staff can pass it on. */
export async function createCustomerUser(db: Db, input: { customerId: number; email: string; name: string; password?: string; mustChangePassword?: boolean }) {
  const email = normEmail(input.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Enter a valid email address.");
  const exists = await db.query.customerUsers.findFirst({ where: eq(customerUsers.email, email) });
  if (exists) throw new Error("A portal login with that email already exists.");
  const password = input.password ?? generatePassword();
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);
  const [u] = await db
    .insert(customerUsers)
    .values({ customerId: input.customerId, email, name: input.name.trim() || email, passwordHash: await hashPassword(password), mustChangePassword: input.mustChangePassword ?? !input.password })
    .returning();
  return { user: strip(u), password };
}

export type CustomerLogin = { ok: true; user: PublicCustomerUser } | { ok: false; reason: "invalid" | "locked" | "inactive" };

/** Same answer for an unknown email and a wrong password; five misses lock the login for 15 minutes. */
export async function authenticateCustomer(db: Db, email: string, password: string): Promise<CustomerLogin> {
  const u = await db.query.customerUsers.findFirst({ where: eq(customerUsers.email, normEmail(email)) });
  if (!u) {
    await hashPassword(password);
    return { ok: false, reason: "invalid" };
  }
  if (u.lockedUntil && u.lockedUntil > new Date()) return { ok: false, reason: "locked" };
  if (!(await verifyPassword(password, u.passwordHash))) {
    const failed = u.failedLogins + 1;
    const lock = failed >= MAX_FAILED;
    await db
      .update(customerUsers)
      .set({ failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null })
      .where(eq(customerUsers.id, u.id));
    return { ok: false, reason: lock ? "locked" : "invalid" };
  }
  if (!u.active) return { ok: false, reason: "inactive" };
  const c = await db.query.customers.findFirst({ where: eq(customers.id, u.customerId) });
  if (!c) return { ok: false, reason: "inactive" };
  const [r] = await db.update(customerUsers).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(customerUsers.id, u.id)).returning();
  return { ok: true, user: strip(r) };
}

export async function getCustomerUser(db: Db, id: number) {
  const u = await db.query.customerUsers.findFirst({ where: eq(customerUsers.id, id) });
  return u ? strip(u) : null;
}

export async function changeCustomerPassword(db: Db, id: number, current: string, next: string) {
  const u = await db.query.customerUsers.findFirst({ where: eq(customerUsers.id, id) });
  if (!u || !(await verifyPassword(current, u.passwordHash))) throw new Error("The current password is wrong.");
  const problem = passwordProblem(next);
  if (problem) throw new Error(problem);
  if (current === next) throw new Error("Choose a password you have not used here.");
  const [r] = await db
    .update(customerUsers)
    .set({ passwordHash: await hashPassword(next), mustChangePassword: false, sessionVersion: sql`${customerUsers.sessionVersion} + 1` })
    .where(eq(customerUsers.id, id))
    .returning();
  return strip(r);
}

export async function listCustomerUsers(db: Db, customerId: number) {
  return (await db.select().from(customerUsers).where(eq(customerUsers.customerId, customerId))).map(strip);
}
