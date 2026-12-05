import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { getUser, type PublicUser } from "@/services/users";
import { can, cookieSecure, SESSION_COOKIE, SESSION_HOURS, signSession, verifySession, type Permission, type Role } from "./session-token";

export interface CurrentUser extends PublicUser {
  role: Role;
}

/** The signed-in user, re-checked against the database (active, session version). */
export async function currentUser(): Promise<CurrentUser | null> {
  const jar = await cookies();
  const p = await verifySession(jar.get(SESSION_COOKIE)?.value);
  if (!p) return null;
  const u = await getUser(await getDb(), p.uid);
  if (!u || !u.active || u.sessionVersion !== p.v) return null;
  return u as CurrentUser;
}

/** For pages and actions: sends people to the login page, or refuses a missing permission. */
export async function requireUser(perm?: Permission): Promise<CurrentUser> {
  const u = await currentUser();
  if (!u) redirect("/login");
  if (u.mustChangePassword) redirect("/account?first=1");
  if (perm && !can(u.role, perm)) redirect("/?denied=1");
  return u;
}

/** Same check for actions, without the forced password-change redirect loop on /account. */
export async function requireSignedIn(): Promise<CurrentUser> {
  const u = await currentUser();
  if (!u) redirect("/login");
  return u;
}

export async function startSession(u: PublicUser) {
  const token = await signSession({ uid: u.id, role: u.role as Role, name: u.name, v: u.sessionVersion });
  const jar = await cookies();
  const h = await headers();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure({ forwardedProto: h.get("x-forwarded-proto"), override: process.env.COOKIE_SECURE, onVercel: !!process.env.VERCEL }),
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
}

export async function endSession() {
  (await cookies()).delete(SESSION_COOKIE);
}

export { can };
