"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { currentUser, endSession, requireSignedIn, startSession } from "@/lib/auth";
import { authenticate, changePassword, ensureBootstrapAdmin } from "@/services/users";
import { attempt, str } from "./util";

export async function login(fd: FormData) {
  const db = await getDb();
  await ensureBootstrapAdmin(db);
  const email = str(fd, "email");
  const password = typeof fd.get("password") === "string" ? (fd.get("password") as string) : "";
  const next = str(fd, "next");
  const r = await authenticate(db, email, password);
  if (!r.ok) {
    const msg =
      r.reason === "locked"
        ? "Too many failed attempts. Try again in 15 minutes."
        : r.reason === "inactive"
          ? "This account is switched off. Ask a director."
          : "Email or password is wrong.";
    redirect(`/login?error=${encodeURIComponent(msg)}`);
  }
  await startSession(r.user);
  if (r.user.mustChangePassword) redirect("/account?first=1");
  // Only same-site paths, never an outside URL.
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function logout() {
  await endSession();
  redirect("/login");
}

export async function updatePassword(fd: FormData) {
  const u = await requireSignedIn();
  const current = (fd.get("current") as string) ?? "";
  const next = (fd.get("next") as string) ?? "";
  if (next !== fd.get("confirm")) redirect("/account?error=" + encodeURIComponent("The new passwords don't match."));
  await attempt(
    "/account",
    async () => {
      const db = await getDb();
      const updated = await changePassword(db, u.id, current, next);
      await startSession(updated); // new session version, other sessions end
      return "/";
    },
    "Password changed.",
  );
}

export async function whoAmI() {
  return currentUser();
}
