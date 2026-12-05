import { randomBytes } from "node:crypto";
import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { customerApplications, customers, screeningList } from "@/db/schema";
import { screen } from "@/domain/screening";
import { createCustomerUser } from "./customer-users";

/*
 * New buyers apply on the public sign-up page. Each application is screened;
 * a hit holds it for a director, and the applicant is never told.
 */

export type Application = typeof customerApplications.$inferSelect;

export const SCREENING_KINDS = ["competitor", "info_seeker", "domain", "company", "phone", "email"] as const;

const applicationInput = z.object({
  company: z.string().trim().min(2, "Enter your company name.").max(160),
  contact: z.string().trim().min(2, "Enter your name.").max(120),
  country: z.string().trim().max(80).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  expectedKgMonth: z.number().nonnegative().max(10_000_000).optional().nullable(),
  products: z.string().trim().max(1000).optional().nullable(),
});
export type ApplicationInput = z.input<typeof applicationInput>;

/** Saves and screens an application. The answer is only the applicant's token, whatever the screening found. */
export async function submitApplication(db: Db, input: ApplicationInput): Promise<{ token: string }> {
  const parsed = applicationInput.safeParse(input);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Some details are missing.");
  const a = parsed.data;
  const list = await db.select().from(screeningList);
  const hits = screen({ company: a.company, email: a.email, phone: a.phone }, list);
  const token = randomBytes(18).toString("base64url");
  await db.insert(customerApplications).values({
    token,
    company: a.company,
    contact: a.contact,
    country: a.country || null,
    phone: a.phone || null,
    email: a.email,
    expectedKgMonth: a.expectedKgMonth ?? null,
    products: a.products || null,
    status: hits.length ? "held" : "pending",
    screening: hits,
  });
  return { token };
}

export async function getApplicationByToken(db: Db, token: string) {
  if (!token || token.length < 10) return null;
  return (await db.query.customerApplications.findFirst({ where: eq(customerApplications.token, token) })) ?? null;
}

/** What the voice agent is told about an application. Held reads as pending: nothing here hints at screening. */
export function applicantView(a: Application) {
  const status = a.status === "held" ? "pending" : a.status;
  return {
    company: a.company,
    contact: a.contact,
    country: a.country,
    status,
    answered: Object.keys(a.qualification ?? {}).filter((k) => k !== "answeredAt"),
    note:
      status === "pending"
        ? "The application is with the sales team. Ask about volumes, destination port, timing, current supplier and pack sizes. Give no prices, recipes or blend make-up before the account opens."
        : status === "approved"
          ? "The account is open. The buyer signs in at the customer portal with the details we emailed."
          : "We can't open an account now. Thank them politely; don't discuss why.",
  };
}

/** Merges the voice agent's answers into the application, stamped with when they were given. */
export async function recordQualification(db: Db, token: string, answers: Record<string, unknown>) {
  const a = await getApplicationByToken(db, token);
  if (!a) throw new Error("I can't find that application.");
  const merged = { ...a.qualification, ...answers, answeredAt: new Date().toISOString() };
  await db.update(customerApplications).set({ qualification: merged }).where(eq(customerApplications.id, a.id));
  return { company: a.company };
}

export async function listApplications(db: Db) {
  return db.select().from(customerApplications).orderBy(desc(customerApplications.createdAt), desc(customerApplications.id));
}

async function openApplication(db: Db, id: number) {
  const a = await db.query.customerApplications.findFirst({ where: eq(customerApplications.id, id) });
  if (!a) throw new Error("Application not found.");
  if (a.status === "approved" || a.status === "rejected") throw new Error(`This application is already ${a.status}.`);
  return a;
}

/**
 * Opens the account: a customer and a portal login with a one-time password,
 * shown once to staff to pass on. A held application needs a director.
 */
export async function approveApplication(db: Db, id: number, input: { code: string; paymentTerms: string; creditLimit: number; by: string; role: string }) {
  const a = await openApplication(db, id);
  if (a.status === "held" && input.role !== "director") throw new Error("Screening held this application, so only a director can approve it.");
  const code = input.code.trim().toUpperCase();
  if (!code) throw new Error("Enter a customer code.");
  if (await db.query.customers.findFirst({ where: eq(customers.code, code) })) throw new Error(`Customer code ${code} is taken.`);
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const [c] = await tx
      .insert(customers)
      .values({
        code,
        name: a.company,
        country: a.country,
        contactEmail: a.email,
        phone: a.phone,
        paymentTerms: input.paymentTerms.trim() || "CAD",
        creditLimit: Number.isFinite(input.creditLimit) ? input.creditLimit : 0,
        monthlyUseKg: a.expectedKgMonth,
      })
      .returning();
    const { user, password } = await createCustomerUser(t, { customerId: c.id, email: a.email, name: a.contact });
    await tx.update(customerApplications).set({ status: "approved", customerId: c.id, reviewedBy: input.by, reviewedAt: new Date() }).where(eq(customerApplications.id, a.id));
    return { customerId: c.id, email: user.email, tempPassword: password };
  });
}

export async function rejectApplication(db: Db, id: number, note: string, by: string) {
  const a = await openApplication(db, id);
  if (!note.trim()) throw new Error("Say why the application is turned down.");
  await db.update(customerApplications).set({ status: "rejected", reviewNote: note.trim(), reviewedBy: by, reviewedAt: new Date() }).where(eq(customerApplications.id, a.id));
}

/* ---------- screening list ---------- */

export async function listScreening(db: Db) {
  return db.select().from(screeningList).orderBy(asc(screeningList.kind), asc(screeningList.value));
}

export async function addScreening(db: Db, input: { kind: string; value: string; reason: string; by: string }) {
  if (!(SCREENING_KINDS as readonly string[]).includes(input.kind)) throw new Error("Choose what kind of entry this is.");
  if (!input.value.trim()) throw new Error("Enter the name, email, domain or phone to screen.");
  if (!input.reason.trim()) throw new Error("Say why they are on the list.");
  await db.insert(screeningList).values({ kind: input.kind, value: input.value.trim(), reason: input.reason.trim(), addedBy: input.by });
}

export async function removeScreening(db: Db, id: number) {
  await db.delete(screeningList).where(eq(screeningList.id, id));
}
