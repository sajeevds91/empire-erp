"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { endPortalSession, requireCustomerToAct, startPortalSession } from "@/lib/portal-auth";
import { addScreening, approveApplication, rejectApplication, removeScreening, submitApplication } from "@/services/applications";
import { authenticateCustomer, changeCustomerPassword } from "@/services/customer-users";
import { placePortalEnquiry } from "@/services/customer-portal";
import { attempt, num, optStr, str } from "./util";

/* ---------- public sign-up ---------- */

export async function applyAction(fd: FormData) {
  await attempt("/join", async () => {
    const { token } = await submitApplication(await getDb(), {
      company: str(fd, "company"),
      contact: str(fd, "contact"),
      country: optStr(fd, "country"),
      phone: optStr(fd, "phone"),
      email: str(fd, "email"),
      expectedKgMonth: num(fd, "kgMonth") ?? null,
      products: optStr(fd, "products"),
    });
    return `/join/${token}`;
  });
}

/* ---------- staff: the applications queue and screening list ---------- */

export async function approveApplicationAction(fd: FormData) {
  const u = await requireUser("editCustomers");
  await attempt("/applications", async () => {
    const r = await approveApplication(await getDb(), num(fd, "id") ?? 0, {
      code: str(fd, "code"),
      paymentTerms: str(fd, "terms"),
      creditLimit: num(fd, "credit") ?? 0,
      by: u.name,
      role: u.role,
    });
    return `/applications?ok=${encodeURIComponent(`Account opened. Portal sign-in for ${r.email}, one-time password: ${r.tempPassword} (they choose their own at first sign-in; it is not shown again).`)}`;
  });
}

export async function rejectApplicationAction(fd: FormData) {
  const u = await requireUser("editCustomers");
  await attempt("/applications", async () => rejectApplication(await getDb(), num(fd, "id") ?? 0, str(fd, "note"), u.name), "Application turned down.");
}

export async function addScreeningAction(fd: FormData) {
  const u = await requireUser("editSettings");
  await attempt("/settings?tab=screening", async () => addScreening(await getDb(), { kind: str(fd, "kind"), value: str(fd, "value"), reason: str(fd, "reason"), by: u.name }), "Added to the screening list.");
}

export async function removeScreeningAction(fd: FormData) {
  await requireUser("editSettings");
  await attempt("/settings?tab=screening", async () => removeScreening(await getDb(), num(fd, "id") ?? 0), "Removed from the screening list.");
}

/* ---------- customer portal ---------- */

export async function portalLoginAction(fd: FormData) {
  const db = await getDb();
  const password = typeof fd.get("password") === "string" ? (fd.get("password") as string) : "";
  const r = await authenticateCustomer(db, str(fd, "email"), password);
  if (!r.ok) {
    const msg = r.reason === "locked" ? "Too many failed attempts. Try again in 15 minutes." : r.reason === "inactive" ? "This sign-in is switched off. Ask your Empire contact." : "Email or password is wrong.";
    redirect(`/portal/login?error=${encodeURIComponent(msg)}`);
  }
  await startPortalSession(r.user);
  redirect(r.user.mustChangePassword ? "/portal/account?first=1" : "/portal");
}

export async function portalLogoutAction() {
  await endPortalSession();
  redirect("/portal/login");
}

export async function portalPasswordAction(fd: FormData) {
  const c = await requireCustomerToAct({ allowPasswordChange: true });
  const current = (fd.get("current") as string) ?? "";
  const next = (fd.get("next") as string) ?? "";
  if (next !== fd.get("confirm")) redirect("/portal/account?error=" + encodeURIComponent("The new passwords don't match."));
  await attempt(
    "/portal/account",
    async () => {
      const updated = await changeCustomerPassword(await getDb(), c.user.id, current, next);
      await startPortalSession(updated);
      return "/portal";
    },
    "Password changed.",
  );
}

/** The planner's enquiry. The customer comes from the portal session; any id in the form is ignored. */
export async function portalEnquiryAction(fd: FormData) {
  const c = await requireCustomerToAct();
  const blends = fd.getAll("blend").map(String);
  const packs = fd.getAll("pack").map(String);
  const units = fd.getAll("units").map((u) => Number(String(u).replace(/,/g, "")));
  const lines = blends.map((b, i) => ({ blendCode: b, packCode: packs[i] || undefined, units: Number.isFinite(units[i]) ? units[i] : 0 }));
  await attempt("/portal/plan", async () => {
    const r = await placePortalEnquiry(await getDb(), c.customer.id, lines, str(fd, "container"), `portal:${c.user.email}`);
    return `/portal?ok=${encodeURIComponent(`Enquiry ${r.orderNo} sent. Our sales team will price it and send you a pro forma invoice.`)}`;
  });
}
