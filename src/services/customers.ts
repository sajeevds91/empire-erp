import { desc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { blends, customers, samples } from "@/db/schema";

export type CustomerInput = Omit<typeof customers.$inferInsert, "id" | "createdAt">;

export async function listCustomers(db: Db) {
  return db.select().from(customers).orderBy(customers.name);
}

export async function getCustomer(db: Db, id: number) {
  return db.query.customers.findFirst({ where: eq(customers.id, id) });
}

export async function saveCustomer(db: Db, input: CustomerInput & { id?: number }) {
  const { id, ...values } = input;
  if (id) {
    await db.update(customers).set(values).where(eq(customers.id, id));
    return id;
  }
  const [c] = await db.insert(customers).values(values).returning();
  return c.id;
}

export async function listSamples(db: Db) {
  return db
    .select({ sample: samples, customer: customers, blend: blends })
    .from(samples)
    .innerJoin(customers, eq(samples.customerId, customers.id))
    .leftJoin(blends, eq(samples.blendId, blends.id))
    .orderBy(desc(samples.createdAt));
}

export async function saveSample(
  db: Db,
  input: { customerId: number; blendId?: number | null; description: string },
) {
  const [s] = await db.insert(samples).values(input).returning();
  return s.id;
}

export async function updateSample(
  db: Db,
  id: number,
  patch: { status?: string; courierRef?: string | null; sentOn?: string | null; feedback?: string | null },
) {
  await db.update(samples).set(patch).where(eq(samples.id, id));
}
