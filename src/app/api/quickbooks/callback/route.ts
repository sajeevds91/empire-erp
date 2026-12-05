import { timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { qboConnection } from "@/db/schema";
import { currentUser } from "@/lib/auth";
import { seal } from "@/lib/crypto-box";
import { can } from "@/lib/session-token";
import { exchangeCode } from "@/integrations/quickbooks/oauth";
import { qboConnectionRow } from "@/integrations/quickbooks/sync";

const STATE_COOKIE = "empire_qbo_state";

const back = (req: NextRequest, q: string) => {
  const res = NextResponse.redirect(new URL(`/settings?tab=quickbooks&${q}`, req.url));
  res.cookies.delete({ name: STATE_COOKIE, path: "/api/quickbooks" });
  return res;
};

/** Intuit sends the director back here with a code, the company (realm) id and our state. */
export async function GET(req: NextRequest) {
  const u = await currentUser();
  if (!u || !can(u.role, "manageQuickBooks")) return NextResponse.json({ error: "Only a director can connect QuickBooks." }, { status: 403 });
  const sp = req.nextUrl.searchParams;
  const state = sp.get("state") ?? "";
  const expected = req.cookies.get(STATE_COOKIE)?.value ?? "";
  const same = state.length > 0 && state.length === expected.length && timingSafeEqual(Buffer.from(state), Buffer.from(expected));
  if (!same) return back(req, "error=" + encodeURIComponent("The QuickBooks sign-in didn't match this browser. Start again."));
  if (sp.get("error")) return back(req, "error=" + encodeURIComponent("QuickBooks sign-in was cancelled."));
  const code = sp.get("code");
  const realmId = sp.get("realmId");
  if (!code || !realmId) return back(req, "error=" + encodeURIComponent("QuickBooks didn't send a company. Start again."));
  try {
    const t = await exchangeCode(code);
    const db = await getDb();
    const c = await qboConnectionRow(db);
    await db
      .update(qboConnection)
      .set({ mode: "live", realmId, accessTokenEnc: seal(t.accessToken), refreshTokenEnc: seal(t.refreshToken), expiresAt: t.expiresAt, connectedBy: u.name, lastError: null })
      .where(eq(qboConnection.id, c.id));
  } catch (e) {
    return back(req, "error=" + encodeURIComponent(e instanceof Error ? e.message : "QuickBooks sign-in failed."));
  }
  return back(req, "ok=" + encodeURIComponent("QuickBooks connected. Press Sync now to read the books."));
}
