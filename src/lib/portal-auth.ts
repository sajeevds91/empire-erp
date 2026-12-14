import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { customers } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getCustomerUser, type PublicCustomerUser } from "@/services/customer-users";
import { currentView } from "./view-server";
import { assertNotPreview } from "./portal-preview";
import { cookieSecure, PORTAL_COOKIE, PORTAL_HOURS, signPortal, verifyPortal } from "./session-token";

/*
 * Customer portal sessions. Every customer-facing loader takes the customer id
 * from here, never from the URL or a form.
 */

export interface CurrentCustomer {
  user: PublicCustomerUser;
  customer: typeof customers.$inferSelect;
  /** A director previewing the portal ("View as"): read-only. */
  preview: boolean;
}

export async function currentCustomer(): Promise<CurrentCustomer | null> {
  const p = await verifyPortal((await cookies()).get(PORTAL_COOKIE)?.value);
  if (!p) return previewCustomer();
  const db = await getDb();
  const user = await getCustomerUser(db, p.cuid);
  if (!user || !user.active || user.sessionVersion !== p.v || user.customerId !== p.cid) return null;
  const customer = await db.query.customers.findFirst({ where: eq(customers.id, user.customerId) });
  return customer ? { user, customer, preview: false } : null;
}

/** A director's "View as customer" preview, as a read-only stand-in buyer. */
async function previewCustomer(): Promise<CurrentCustomer | null> {
  const view = await currentView();
  if (view?.kind !== "customer") return null;
  const db = await getDb();
  const customer = await db.query.customers.findFirst({ where: eq(customers.id, view.customerId) });
  if (!customer) return null;
  const user: PublicCustomerUser = {
    id: 0,
    customerId: customer.id,
    email: customer.contactEmail ?? "preview@empire.local",
    name: `${customer.name} (preview)`,
    active: true,
    mustChangePassword: false,
    sessionVersion: 0,
  } as PublicCustomerUser;
  return { user, customer, preview: true };
}

/** For portal actions: the signed-in customer, refusing a director's read-only preview. */
export async function requireCustomerToAct(opts: { allowPasswordChange?: boolean } = {}): Promise<CurrentCustomer> {
  const c = await requireCustomer(opts);
  try {
    assertNotPreview(c);
  } catch (e) {
    redirect("/portal?error=" + encodeURIComponent((e as Error).message));
  }
  return c;
}

/** For portal pages and actions: the signed-in customer, or off to the portal sign-in. */
export async function requireCustomer(opts: { allowPasswordChange?: boolean } = {}): Promise<CurrentCustomer> {
  const c = await currentCustomer();
  if (!c) redirect("/portal/login");
  if (c.user.mustChangePassword && !opts.allowPasswordChange) redirect("/portal/account?first=1");
  return c;
}

export async function startPortalSession(u: PublicCustomerUser) {
  const token = await signPortal({ cuid: u.id, cid: u.customerId, name: u.name, v: u.sessionVersion });
  const h = await headers();
  (await cookies()).set(PORTAL_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure({ forwardedProto: h.get("x-forwarded-proto"), override: process.env.COOKIE_SECURE, onVercel: !!process.env.VERCEL }),
    path: "/",
    maxAge: PORTAL_HOURS * 3600,
  });
}

export async function endPortalSession() {
  (await cookies()).delete(PORTAL_COOKIE);
}
