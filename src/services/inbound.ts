import { asc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { blends, customers, orders, packagingItems, packSizes, poLines, purchaseOrders, shopOrders, suppliers } from "@/db/schema";
import { todayIso } from "@/domain/dates";
import { availableOn, CLEARANCE_LABEL, inboundPlan, type Clearance, type InboundLine, type JobInbound, type Sourcing } from "@/domain/inbound";
import { materialsNeeded } from "./procurement";

export interface ImportDetails {
  sourcing: Sourcing;
  origin: string | null;
  port: string | null;
  shipDate: string | null;
  eta: string | null;
  clearance: Clearance;
}

/** Checks an import's details before anything is saved. */
export function checkImport(d: ImportDetails) {
  const origin = d.origin?.trim();
  const port = d.port?.trim();
  if (!origin) throw new Error("Give the import's origin, the place it ships from.");
  if (!port) throw new Error("Give the port the import lands at.");
  if (!d.eta) throw new Error("Give the import's ETA at the port.");
  if (d.shipDate && d.shipDate > d.eta) throw new Error("The ship date must be on or before the ETA.");
  if (!(d.clearance in CLEARANCE_LABEL)) throw new Error("Choose a customs stage.");
  return { origin, port };
}

/** Marks a purchase order local or import. An import needs where it comes from, the port and the ETA. */
export async function setImportDetails(db: Db, poId: number, d: ImportDetails) {
  const po = await db.query.purchaseOrders.findFirst({ where: eq(purchaseOrders.id, poId) });
  if (!po) throw new Error("Purchase order not found.");
  if (po.status === "received") throw new Error("It's already received, so its shipping can't change.");
  if (d.sourcing !== "import" && d.sourcing !== "local") throw new Error("Choose import or local.");
  if (d.sourcing === "local") {
    await db.update(purchaseOrders).set({ sourcing: "local", origin: null, port: null, shipDate: null, eta: null, clearance: "pending" }).where(eq(purchaseOrders.id, poId));
    return;
  }
  const { origin, port } = checkImport(d);
  await db
    .update(purchaseOrders)
    .set({ sourcing: "import", origin, port, shipDate: d.shipDate || null, eta: d.eta, clearance: d.clearance })
    .where(eq(purchaseOrders.id, poId));
}

/**
 * Every planned job against the packaging in stock and on order: what it waits
 * for, whether that lands in time, how far a late delivery pushes the job, and
 * which orders that puts at risk of missing their ship.
 */
export async function inboundVsPlan(db: Db, today = todayIso()) {
  const rows = await db
    .select({ s: shopOrders, order: orders, customer: customers, blend: blends, pack: packSizes })
    .from(shopOrders)
    .innerJoin(orders, eq(shopOrders.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .innerJoin(blends, eq(shopOrders.blendId, blends.id))
    .innerJoin(packSizes, eq(shopOrders.packSizeId, packSizes.id))
    .where(eq(shopOrders.status, "planned"))
    .orderBy(asc(shopOrders.cargoCutoffOn), asc(shopOrders.id));

  const needs = new Map<number, Awaited<ReturnType<typeof materialsNeeded>>>();
  for (const r of rows) needs.set(r.s.id, await materialsNeeded(db, r.s.packSizeId, r.s.units));

  const items = await db.select().from(packagingItems);
  const stock = new Map(items.map((i) => [i.id, i.onHand]));

  const open = await db
    .select({ po: purchaseOrders, supplier: suppliers })
    .from(purchaseOrders)
    .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
    .where(eq(purchaseOrders.status, "ordered"))
    .orderBy(asc(purchaseOrders.id));
  const lines = open.length ? await db.select().from(poLines).where(inArray(poLines.poId, open.map((p) => p.po.id))) : [];
  const pos = open.map((p) => ({ ...p, availableOn: availableOn(p.po) }));
  const inbound: InboundLine[] = lines
    .filter((l) => l.receivedQty === null)
    .map((l) => {
      const p = pos.find((x) => x.po.id === l.poId)!;
      return { poNo: p.po.poNo, sourcing: p.po.sourcing as Sourcing, itemId: l.itemId, qty: l.qty, on: p.availableOn };
    });

  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : today);
  const plan = inboundPlan(
    rows.map((r) => ({
      id: r.s.id,
      orderId: r.s.orderId,
      start: day(r.s.plannedStart),
      finish: day(r.s.plannedFinish ?? r.s.plannedStart),
      cutoff: r.s.cargoCutoffOn,
      needs: needs.get(r.s.id)!.map((n) => ({ itemId: n.itemId, need: n.need })),
    })),
    stock,
    inbound,
    today,
  );
  const byJob = new Map<number, JobInbound>(plan.map((p) => [p.id, p]));

  const jobs = rows.map((r) => ({ job: r.s, order: r.order, customer: r.customer, blend: r.blend, pack: r.pack, needs: needs.get(r.s.id)!, plan: byJob.get(r.s.id)! }));
  jobs.sort((a, b) => Number(b.plan.atRisk) - Number(a.plan.atRisk) || (a.plan.newStart ?? "0").localeCompare(b.plan.newStart ?? "0") || a.job.id - b.job.id);

  const orderIds = [...new Set(jobs.map((j) => j.order.id))];
  const orderRows = orderIds.map((id) => {
    const js = jobs.filter((j) => j.order.id === id);
    const short = js.some((j) => j.plan.status === "short");
    const cutoff = js.map((j) => j.job.cargoCutoffOn).sort()[0];
    const finalOn = short ? null : js.map((j) => j.plan.newFinish!).sort().at(-1)!;
    return {
      order: js[0].order,
      customer: js[0].customer,
      jobs: js.length,
      lateJobs: js.filter((j) => j.plan.delayDays > 0 || j.plan.status === "short").length,
      cutoff,
      finalOn,
      atRisk: js.some((j) => j.plan.atRisk),
    };
  });
  orderRows.sort((a, b) => Number(b.atRisk) - Number(a.atRisk) || a.cutoff.localeCompare(b.cutoff));

  return { today, jobs, orders: orderRows, pos };
}
