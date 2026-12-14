import { and, asc, eq, gte, lte } from "drizzle-orm";
import type { Db } from "@/db/client";
import { applicants, employees, muster, shopOrders, vacancies } from "@/db/schema";
import { monthEnd } from "@/domain/dates";
import { round2 } from "@/domain/money";
import { payslip, ratesOn, type Payslip } from "@/domain/payroll";
import { getSetting } from "./settings";

export const EMPLOYEE_KINDS = ["permanent", "contract", "casual"] as const;
export const DEPARTMENTS = ["Production", "Warehouse", "Quality", "Sales", "Finance", "Admin", "Logistics"] as const;
export const APPLICANT_STAGES = ["applied", "screened", "interview", "offer", "hired", "rejected"] as const;

export async function listEmployees(db: Db, opts: { activeOnly?: boolean } = {}) {
  return db
    .select()
    .from(employees)
    .where(opts.activeOnly ? eq(employees.active, true) : undefined)
    .orderBy(employees.department, employees.name);
}

export async function saveEmployee(db: Db, input: Omit<typeof employees.$inferInsert, "id" | "createdAt"> & { id?: number }) {
  const { id, ...values } = input;
  if (!values.staffNo || !values.name) throw new Error("Give the employee a staff number and a name.");
  if (!(values.rate > 0)) throw new Error("Enter the pay rate in KES.");
  if (values.kind === "casual" && values.payBasis !== "daily") throw new Error("Casual staff are paid by the day.");
  if (id) {
    await db.update(employees).set(values).where(eq(employees.id, id));
    return id;
  }
  const [e] = await db.insert(employees).values(values).returning();
  return e.id;
}

/* ---------- daily casual muster ---------- */

export async function recordMuster(
  db: Db,
  input: { workDate: string; shift: "day" | "night"; employeeIds: number[]; shopOrderId?: number | null; days?: number; by: string },
) {
  if (!input.employeeIds.length) throw new Error("Tick at least one person.");
  for (const employeeId of input.employeeIds) {
    await db
      .insert(muster)
      .values({ workDate: input.workDate, shift: input.shift, employeeId, shopOrderId: input.shopOrderId ?? null, days: input.days ?? 1, by: input.by })
      .onConflictDoUpdate({ target: [muster.workDate, muster.shift, muster.employeeId], set: { shopOrderId: input.shopOrderId ?? null, days: input.days ?? 1 } });
  }
}

export async function musterBetween(db: Db, from: string, to: string) {
  return db
    .select({ m: muster, e: employees, so: shopOrders })
    .from(muster)
    .innerJoin(employees, eq(muster.employeeId, employees.id))
    .leftJoin(shopOrders, eq(muster.shopOrderId, shopOrders.id))
    .where(and(gte(muster.workDate, from), lte(muster.workDate, to)))
    .orderBy(asc(muster.workDate), asc(muster.shift), asc(employees.name));
}

/* ---------- payroll preview ---------- */

export interface PayrollRow {
  employee: typeof employees.$inferSelect;
  daysWorked: number | null;
  slip: Payslip;
}

/** Monthly staff on their monthly rate; casuals on days in the muster x daily rate. */
export async function payrollPreview(db: Db, period: string) {
  const table = await getSetting(db, "payrollRates");
  const from = `${period}-01`;
  const to = monthEnd(from);
  const rates = ratesOn(table, to);
  const staff = await listEmployees(db, { activeOnly: true });
  const days = await musterBetween(db, from, to);
  const rows: PayrollRow[] = [];
  for (const e of staff) {
    const worked = e.payBasis === "daily" ? round2(days.filter((d) => d.e.id === e.id).reduce((s, d) => s + d.m.days, 0)) : null;
    const gross = e.payBasis === "daily" ? (worked ?? 0) * e.rate : e.rate;
    if (gross <= 0) continue;
    rows.push({ employee: e, daysWorked: worked, slip: payslip(gross, rates) });
  }
  const sum = (k: keyof Payslip) => round2(rows.reduce((s, r) => s + r.slip[k], 0));
  return {
    period,
    rates,
    rows,
    totals: {
      gross: sum("gross"),
      paye: sum("paye"),
      nssf: sum("nssf"),
      shif: sum("shif"),
      housing: sum("housing"),
      net: sum("net"),
      employerNssf: sum("employerNssf"),
      employerHousing: sum("employerHousing"),
      employerCost: sum("employerCost"),
      bank: round2(rows.filter((r) => r.employee.payMethod === "bank").reduce((s, r) => s + r.slip.net, 0)),
      mpesa: round2(rows.filter((r) => r.employee.payMethod === "mpesa").reduce((s, r) => s + r.slip.net, 0)),
    },
  };
}

/* ---------- vacancies and applicants ---------- */

export async function listVacancies(db: Db) {
  const vs = await db.select().from(vacancies).orderBy(vacancies.status, vacancies.openedOn);
  const as = await db.select().from(applicants).orderBy(applicants.id);
  return vs.map((v) => ({ vacancy: v, applicants: as.filter((a) => a.vacancyId === v.id) }));
}

export async function saveVacancy(db: Db, input: { title: string; department: string; openedOn: string }) {
  if (!input.title) throw new Error("Give the vacancy a title.");
  const [v] = await db.insert(vacancies).values(input).returning();
  return v.id;
}

export async function addApplicant(db: Db, input: { vacancyId: number; name: string; phone?: string }) {
  if (!input.name) throw new Error("Enter the applicant's name.");
  await db.insert(applicants).values(input);
}

export async function setApplicantStage(db: Db, id: number, stage: string) {
  if (!APPLICANT_STAGES.includes(stage as (typeof APPLICANT_STAGES)[number])) throw new Error("Choose a stage.");
  await db.update(applicants).set({ stage }).where(eq(applicants.id, id));
}
