import { and, asc, eq, gte, lte } from "drizzle-orm";
import type { Db } from "@/db/client";
import { complianceItems, customers, leads } from "@/db/schema";
import { complianceForPeriod } from "@/domain/compliance";
import { todayIso } from "@/domain/dates";
import { getSetting } from "./settings";

/* ---------- marketing leads ---------- */

export const LEAD_SOURCES = { trade_fair: "Trade fair card", website: "Website", voice_agent: "Voice agent", referral: "Referral" } as const;
export const LEAD_STAGES = { new: "New", contacted: "Contacted", sampling: "Sampling", quoted: "Quoted", won: "Won", lost: "Lost" } as const;
export type LeadStage = keyof typeof LEAD_STAGES;

export async function listLeads(db: Db) {
  return db.select().from(leads).orderBy(asc(leads.nextOn), asc(leads.id));
}

export async function saveLead(db: Db, input: Omit<typeof leads.$inferInsert, "id" | "createdAt"> & { id?: number }) {
  const { id, ...values } = input;
  if (!values.company) throw new Error("Enter the company name.");
  if (!(values.source in LEAD_SOURCES)) throw new Error("Choose where the lead came from.");
  if (id) {
    await db.update(leads).set(values).where(eq(leads.id, id));
    return id;
  }
  const [l] = await db.insert(leads).values(values).returning();
  return l.id;
}

export async function setLeadStage(db: Db, id: number, stage: LeadStage, nextStep?: string, nextOn?: string) {
  if (!(stage in LEAD_STAGES)) throw new Error("Choose a stage.");
  const l = await db.query.leads.findFirst({ where: eq(leads.id, id) });
  if (!l) throw new Error("Lead not found.");
  if (l.customerId && stage !== "won") throw new Error("This lead is already a customer.");
  await db.update(leads).set({ stage, nextStep: nextStep ?? l.nextStep, nextOn: nextOn ?? l.nextOn }).where(eq(leads.id, id));
}

/** Makes the lead a customer (new code from the company name) and marks it won. */
export async function convertLead(db: Db, id: number, input: { code?: string; paymentTerms?: string; creditLimit?: number } = {}) {
  const l = await db.query.leads.findFirst({ where: eq(leads.id, id) });
  if (!l) throw new Error("Lead not found.");
  if (l.customerId) throw new Error("This lead is already a customer.");
  const base = (input.code || l.company.replace(/[^A-Za-z]/g, "").slice(0, 6) || "CUST").toUpperCase();
  let code = base;
  for (let n = 2; await db.query.customers.findFirst({ where: eq(customers.code, code) }); n++) code = `${base}${n}`;
  const [c] = await db
    .insert(customers)
    .values({
      code,
      name: l.company,
      country: l.country,
      contactEmail: l.email,
      paymentTerms: input.paymentTerms ?? "CAD",
      creditLimit: input.creditLimit ?? 0,
    })
    .returning();
  await db.update(leads).set({ customerId: c.id, stage: "won", nextStep: "First order", nextOn: null }).where(eq(leads.id, id));
  return c;
}

export function pipelineSummary(rows: (typeof leads.$inferSelect)[]) {
  return (Object.keys(LEAD_STAGES) as LeadStage[]).map((stage) => {
    const r = rows.filter((l) => l.stage === stage);
    return { stage, label: LEAD_STAGES[stage], count: r.length, value: r.reduce((s, l) => s + (l.estValue ?? 0), 0) };
  });
}

/* ---------- compliance checklist ---------- */

/** Creates the period's checklist once; re-running adds nothing. */
export async function ensureCompliancePeriod(db: Db, period: string) {
  const licences = await getSetting(db, "licences");
  const items = complianceForPeriod(period, licences);
  for (const i of items) await db.insert(complianceItems).values(i).onConflictDoNothing();
}

export async function listCompliance(db: Db, from: string, to: string) {
  return db
    .select()
    .from(complianceItems)
    .where(and(gte(complianceItems.dueOn, from), lte(complianceItems.dueOn, to)))
    .orderBy(asc(complianceItems.dueOn), asc(complianceItems.id));
}

export async function markComplianceDone(db: Db, id: number, by: string, ref?: string, on = todayIso()) {
  await db.update(complianceItems).set({ status: "done", doneOn: on, doneBy: by, ref: ref ?? null }).where(eq(complianceItems.id, id));
}

export async function reopenCompliance(db: Db, id: number) {
  await db.update(complianceItems).set({ status: "open", doneOn: null, doneBy: null }).where(eq(complianceItems.id, id));
}
