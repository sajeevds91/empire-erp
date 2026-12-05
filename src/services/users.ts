import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { users } from "@/db/schema";
import { generatePassword, hashPassword, passwordProblem, verifyPassword } from "@/lib/password";
import { ROLES, type Role } from "@/lib/session-token";

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export type PublicUser = Omit<typeof users.$inferSelect, "passwordHash">;

function strip(u: typeof users.$inferSelect): PublicUser {
  const { passwordHash: _omit, ...rest } = u;
  return rest;
}

export const normEmail = (e: string) => e.trim().toLowerCase();

export async function countUsers(db: Db) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(users);
  return r.n;
}

export async function createUser(
  db: Db,
  input: { email: string; name: string; role: Role; password?: string; mustChangePassword?: boolean },
) {
  if (!ROLES.includes(input.role)) throw new Error("Unknown role.");
  const email = normEmail(input.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Enter a valid email address.");
  const password = input.password ?? generatePassword();
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);
  const existing = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (existing) throw new Error("A user with that email already exists.");
  const [u] = await db
    .insert(users)
    .values({
      email,
      name: input.name.trim(),
      role: input.role,
      passwordHash: await hashPassword(password),
      mustChangePassword: input.mustChangePassword ?? !input.password,
    })
    .returning();
  return { user: strip(u), password };
}

export type LoginResult =
  | { ok: true; user: PublicUser }
  | { ok: false; reason: "invalid" | "locked" | "inactive" };

/** Same message for unknown email and wrong password, so emails can't be probed. */
export async function authenticate(db: Db, email: string, password: string): Promise<LoginResult> {
  const u = await db.query.users.findFirst({ where: eq(users.email, normEmail(email)) });
  if (!u) {
    await hashPassword(password); // spend the same time as a real check
    return { ok: false, reason: "invalid" };
  }
  if (u.lockedUntil && u.lockedUntil > new Date()) return { ok: false, reason: "locked" };
  const good = await verifyPassword(password, u.passwordHash);
  if (!good) {
    const failed = u.failedLogins + 1;
    await db
      .update(users)
      .set({
        failedLogins: failed >= MAX_FAILED ? 0 : failed,
        lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
      })
      .where(eq(users.id, u.id));
    return { ok: false, reason: failed >= MAX_FAILED ? "locked" : "invalid" };
  }
  if (!u.active) return { ok: false, reason: "inactive" };
  const [updated] = await db
    .update(users)
    .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() })
    .where(eq(users.id, u.id))
    .returning();
  return { ok: true, user: strip(updated) };
}

export async function getUser(db: Db, id: number) {
  const u = await db.query.users.findFirst({ where: eq(users.id, id) });
  return u ? strip(u) : null;
}

export async function listUsers(db: Db) {
  const rows = await db.select().from(users).orderBy(users.name);
  return rows.map(strip);
}

export async function changePassword(db: Db, id: number, current: string, next: string) {
  const u = await db.query.users.findFirst({ where: eq(users.id, id) });
  if (!u || !(await verifyPassword(current, u.passwordHash))) throw new Error("The current password is wrong.");
  const problem = passwordProblem(next);
  if (problem) throw new Error(problem);
  if (current === next) throw new Error("Choose a password you have not used here.");
  const [r] = await db
    .update(users)
    .set({ passwordHash: await hashPassword(next), mustChangePassword: false, sessionVersion: u.sessionVersion + 1 })
    .where(eq(users.id, id))
    .returning();
  return strip(r);
}

/** Director resets a password: a new one-time password, shown once, and old sessions end. */
export async function resetPassword(db: Db, id: number) {
  const password = generatePassword();
  const [r] = await db
    .update(users)
    .set({
      passwordHash: await hashPassword(password),
      mustChangePassword: true,
      failedLogins: 0,
      lockedUntil: null,
      sessionVersion: sql`${users.sessionVersion} + 1`,
    })
    .where(eq(users.id, id))
    .returning();
  if (!r) throw new Error("User not found.");
  return { user: strip(r), password };
}

export async function setActive(db: Db, id: number, active: boolean) {
  await db
    .update(users)
    .set({ active, sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(eq(users.id, id));
}

/**
 * First start: if there is no director yet, create the first one from
 * ADMIN_EMAIL and ADMIN_PASSWORD. Demo staff (with passwords nobody is shown)
 * don't count, so a fresh demo database still gets a director who can sign in.
 * Without those variables nobody is created and the login page explains how to set them.
 */
export async function ensureBootstrapAdmin(db: Db) {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) return null;
  const directors = await db.select({ id: users.id }).from(users).where(eq(users.role, "director")).limit(1);
  if (directors.length) return null;
  const taken = await db.select({ id: users.id }).from(users).where(eq(users.email, normEmail(email))).limit(1);
  if (taken.length) return null;
  const { user } = await createUser(db, {
    email,
    name: process.env.ADMIN_NAME ?? "Director",
    role: "director",
    password,
    mustChangePassword: true,
  });
  return user;
}
