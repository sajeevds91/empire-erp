import { and, eq, gt, gte, inArray, lte, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { employees, lots, muster, orderAllocations, orderLines, orders, packagingItems, shipmentOrders, shipments, shopOrders } from "@/db/schema";
import { addDays, daysBetween, monthEnd, monthStart, todayIso } from "@/domain/dates";
import { round2, round3 } from "@/domain/money";
import { cashFlow, listBills, receivables } from "./finance";
import { listCompliance } from "./leads";
import { listLeads, pipelineSummary } from "./leads";
import { listOrders } from "./orders";
import { planningBoard } from "./production";
import { directorsView } from "./pnl";
import { getSetting } from "./settings";

export interface FlowStage {
  key: string;
  label: string;
  kg: number;
  note: string;
}

const sumKg = <T,>(rows: T[], f: (r: T) => number) => round3(rows.reduce((s, r) => s + f(r), 0));

/** Where the kilos are: bought this month, in stock, allocated, in production, packed, shipped this month. */
export async function kiloFlow(db: Db, today = todayIso()): Promise<FlowStage[]> {
  const from = monthStart(today);
  const to = monthEnd(today);
  const bought = await db.select().from(lots).where(and(gte(lots.saleDate, from), lte(lots.saleDate, to)));
  const inStock = await db.select().from(lots).where(and(gt(lots.remainingKg, 0), ne(lots.qcStatus, "failed")));
  const orderKg = async (statuses: string[]) => {
    const os = await db.select().from(orders).where(inArray(orders.status, statuses));
    if (!os.length) return { kg: 0, count: 0 };
    const ls = await db.select().from(orderLines).where(inArray(orderLines.orderId, os.map((o) => o.id)));
    return { kg: sumKg(ls, (l) => l.kg), count: os.length };
  };
  const allocatedOrders = await db.select().from(orders).where(eq(orders.status, "allocated"));
  const allocated = allocatedOrders.length
    ? await db
        .select({ kg: orderAllocations.kg })
        .from(orderAllocations)
        .innerJoin(orderLines, eq(orderAllocations.orderLineId, orderLines.id))
        .where(inArray(orderLines.orderId, allocatedOrders.map((o) => o.id)))
    : [];
  const production = await db.select().from(shopOrders).where(inArray(shopOrders.status, ["released", "running"]));
  const packed = await orderKg(["packed"]);
  const shippedThisMonth = await db
    .select({ orderId: shipmentOrders.orderId })
    .from(shipments)
    .innerJoin(shipmentOrders, eq(shipmentOrders.shipmentId, shipments.id))
    .where(and(gte(shipments.shippedOn, from), lte(shipments.shippedOn, to)));
  const shippedLines = shippedThisMonth.length
    ? await db.select().from(orderLines).where(inArray(orderLines.orderId, shippedThisMonth.map((s) => s.orderId)))
    : [];
  return [
    { key: "bought", label: "Bought at auction", kg: sumKg(bought, (l) => l.totalKg), note: `${bought.length} lots this month` },
    { key: "stock", label: "In stock", kg: sumKg(inStock, (l) => l.remainingKg), note: `${inStock.length} lots on hand` },
    { key: "allocated", label: "Allocated to orders", kg: sumKg(allocated, (a) => a.kg), note: `${allocatedOrders.length} orders waiting` },
    { key: "production", label: "In production", kg: sumKg(production, (s) => s.kg), note: `${production.length} shop orders` },
    { key: "packed", label: "Packed", kg: packed.kg, note: `${packed.count} orders ready` },
    { key: "shipped", label: "Shipped", kg: sumKg(shippedLines, (l) => l.kg), note: `${new Set(shippedThisMonth.map((s) => s.orderId)).size} orders this month` },
  ];
}

export async function stockHealth(db: Db, today = todayIso()) {
  const inStock = await db.select().from(lots).where(gt(lots.remainingKg, 0));
  const buckets = [
    { label: "Under 30 days", max: 30, kg: 0, value: 0 },
    { label: "30 to 60 days", max: 60, kg: 0, value: 0 },
    { label: "60 to 90 days", max: 90, kg: 0, value: 0 },
    { label: "Over 90 days", max: Infinity, kg: 0, value: 0 },
  ];
  for (const l of inStock) {
    const age = daysBetween(l.saleDate, today);
    const b = buckets.find((x) => age < x.max)!;
    b.kg = round3(b.kg + l.remainingKg);
    b.value = round2(b.value + l.remainingKg * l.costPerKg);
  }
  const pendingQc = inStock.filter((l) => l.qcStatus === "pending").length;
  const lowPackaging = (await db.select().from(packagingItems)).filter((p) => p.onHand <= p.reorderLevel);
  return {
    kg: sumKg(inStock, (l) => l.remainingKg),
    value: round2(inStock.reduce((s, l) => s + l.remainingKg * l.costPerKg, 0)),
    buckets,
    pendingQc,
    lowPackaging,
  };
}

/** Everything the home page shows, in one call. */
export async function companyDashboard(db: Db, opts: { today?: string; withPnl?: boolean } = {}) {
  const today = opts.today ?? todayIso();
  const [flow, stock, open, plan, recv, cash, bills, leadRows, compliance, pnl] = await Promise.all([
    kiloFlow(db, today),
    stockHealth(db, today),
    listOrders(db, { openOnly: true }),
    planningBoard(db, today, 14),
    receivables(db, today),
    cashFlow(db, today),
    listBills(db, { unpaidOnly: true }),
    listLeads(db),
    listCompliance(db, addDays(today, -40), addDays(today, 45)),
    opts.withPnl ? directorsView(db) : Promise.resolve(null),
  ]);
  const { rate } = await getSetting(db, "kesPerUsd");

  const byStatus = new Map<string, { count: number; kg: number; value: number }>();
  for (const r of open) {
    const s = byStatus.get(r.order.status) ?? { count: 0, kg: 0, value: 0 };
    s.count++;
    s.kg += r.kg;
    s.value += r.value;
    byStatus.set(r.order.status, s);
  }
  const lateOrders = open.filter((r) => r.order.shipBy && r.order.shipBy < today && !["shipped"].includes(r.order.status));

  const load = plan.board.map((b) => ({
    machine: b.machine,
    utilisation: b.utilisationWeek,
    late: b.jobs.filter((j) => j.s.status !== "done" && j.s.late).length,
    blocked: b.jobs.filter((j) => j.blockers.length > 0).length,
    breakdown: b.downtime.find((d) => d.reason === "breakdown" && d.startsOn <= addDays(today, 7)) ?? null,
  }));

  const ships = await db.select().from(shipments).where(inArray(shipments.status, ["booked", "loaded", "shipped"]));
  const inTransit = ships.filter((s) => s.status === "shipped");
  const nextOut = ships.filter((s) => s.status !== "shipped").sort((a, b) => ((a.cutoffOn ?? "") < (b.cutoffOn ?? "") ? -1 : 1));

  const dueSoon = bills.filter((b) => b.bill.dueOn <= addDays(today, 14));
  const payablesDue = round2(dueSoon.reduce((s, b) => s + (b.bill.currency === "KES" ? b.bill.amount / rate : b.bill.amount), 0));
  const noEtims = bills.filter((b) => !b.bill.etimsNo).length;

  const staff = await db.select().from(employees).where(eq(employees.active, true));
  const todays = await db.select().from(muster).where(eq(muster.workDate, today));
  const people = {
    headcount: staff.filter((e) => e.kind !== "casual").length,
    casuals: staff.filter((e) => e.kind === "casual").length,
    casualsToday: new Set(todays.map((m) => m.employeeId)).size,
  };

  return {
    today,
    flow,
    stock,
    orders: { open: open.length, kg: round3(open.reduce((s, r) => s + r.kg, 0)), value: round2(open.reduce((s, r) => s + r.value, 0)), byStatus, late: lateOrders, rows: open },
    production: { load, unassigned: plan.unassigned.length },
    shipping: { inTransit, nextOut },
    cash: { receivables: recv, payablesDue, billsDue: dueSoon.length, noEtims, weeks: cash.weeks },
    people,
    leads: { pipeline: pipelineSummary(leadRows), due: leadRows.filter((l) => l.nextOn && l.nextOn <= today && !["won", "lost"].includes(l.stage)) },
    compliance: compliance.filter((c) => c.status === "open"),
    pnl,
  };
}
