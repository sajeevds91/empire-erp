"use server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireSignedIn, requireUser } from "@/lib/auth";
import { roleHome } from "@/lib/role-paths";
import { cookieSecure, PREVIEW_COOKIE, SESSION_HOURS, signPreview } from "@/lib/session-token";
import { resolveView } from "@/lib/views";

/** Director only: preview the app as another team, or as a customer. Changes what is shown, never what is allowed. */
export async function setViewAction(fd: FormData) {
  const u = await requireUser("manageUsers");
  const view = String(fd.get("view") ?? "");
  const v = resolveView(u, { uid: u.id, view });
  const jar = await cookies();
  if (!v.preview) {
    jar.delete(PREVIEW_COOKIE);
    redirect("/");
  }
  const h = await headers();
  jar.set(PREVIEW_COOKIE, await signPreview({ uid: u.id, view }), {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure({ forwardedProto: h.get("x-forwarded-proto"), override: process.env.COOKIE_SECURE, onVercel: !!process.env.VERCEL }),
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
  redirect(v.kind === "customer" ? "/portal" : roleHome(v.role));
}

export async function clearViewAction() {
  await requireSignedIn();
  (await cookies()).delete(PREVIEW_COOKIE);
  redirect("/");
}
