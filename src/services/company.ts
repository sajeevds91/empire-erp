import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { companies } from "@/db/schema";

/** Empire Kenya EPZ Ltd, created on first use. */
export async function kenyaCompanyId(db: Db): Promise<number> {
  const c = await db.query.companies.findFirst({ where: eq(companies.code, "EKL") });
  if (c) return c.id;
  const [n] = await db
    .insert(companies)
    .values({ code: "EKL", name: "Empire Kenya E.P.Z. Ltd", currency: "USD" })
    .onConflictDoNothing()
    .returning();
  return n?.id ?? (await db.query.companies.findFirst({ where: eq(companies.code, "EKL") }))!.id;
}
