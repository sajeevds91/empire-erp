import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { authorizeUrl, qboConfigured } from "@/integrations/quickbooks/oauth";

const QBO_STATE_COOKIE = "empire_qbo_state";

/** Starts Intuit's sign-in. Directors only; the state cookie is checked on the way back. */
export async function GET(req: Request) {
  const u = await currentUser();
  if (!u || !can(u.role, "manageQuickBooks")) return NextResponse.json({ error: "Only a director can connect QuickBooks." }, { status: 403 });
  if (!qboConfigured()) return NextResponse.redirect(new URL("/settings?tab=quickbooks&error=" + encodeURIComponent("QuickBooks keys are not set on the server."), req.url));
  const state = randomBytes(24).toString("base64url");
  const res = NextResponse.redirect(authorizeUrl(state));
  res.cookies.set(QBO_STATE_COOKIE, state, { httpOnly: true, sameSite: "lax", secure: new URL(req.url).protocol === "https:", path: "/api/quickbooks", maxAge: 600 });
  return res;
}
