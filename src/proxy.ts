import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/session-token";
import { pathAllowed, roleHome } from "@/lib/role-paths";
import { loginSkipped } from "@/lib/skip-login";

/**
 * Everything needs a signed-in staff user except the login page, the public
 * sign-up (/join), the customer portal (/portal, which checks its own portal
 * cookie on every page), the agent API (which checks its own secret), and
 * the logo and app icons, which every sign-in page and role needs.
 * Pages re-check the user against the database; this is the first gate.
 */
const PUBLIC = [/^\/login$/, /^\/join$/, /^\/join\/[^/]+$/, /^\/portal$/, /^\/portal\/.+$/, /^\/api\/agent\//, /^\/api\/health$/, /^\/brand\/[a-z0-9-]+\.(png|jpg)$/, /^\/(icon|apple-icon)\.png$/, /^\/manifest\.webmanifest$/];

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((r) => r.test(pathname))) return NextResponse.next();
  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  // Sign-in switched off for local testing: pages treat the visitor as a director.
  if (!session && loginSkipped()) return NextResponse.next();
  if (session) {
    if (pathAllowed(session.role, pathname)) return NextResponse.next();
    // A fenced role (accounts) goes back to its own home, whatever URL it typed.
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Your role can't use this." }, { status: 403 });
    return NextResponse.redirect(new URL(roleHome(session.role), req.url));
  }
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const url = new URL("/login", req.url);
  if (pathname !== "/") url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
