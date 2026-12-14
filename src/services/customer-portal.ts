import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { blends, customerPos, customers, invoices, orderLines, orders, productionLogs, shipmentOrders, shipments, shopOrders, suppliers, users } from "@/db/schema";
import { CONTAINER_TYPES, type ContainerCode } from "@/domain/containers";
import { addDays, monthOf } from "@/domain/dates";
import { stockRunDown } from "@/domain/stock-rundown";
import type { TrackingProvider } from "@/integrations/tracking";
import { sampleSailing, voyageToday, type SailingProvider, type Voyage } from "@/integrations/sailing";
import { agentCatalog } from "./agent";
import { kenyaCompanyId } from "./company";
import { createOrder } from "./orders";
import { clearedJobs } from "./quality";
import { orderStage, type Stage } from "@/domain/order-progress";

/*
 * What a signed-in buyer sees on the customer portal. Every function takes
 * the customer id from the portal session first, and every query filters on
 * it: nothing here takes an id from a form or a URL.
 */

const MOVING = ["booked", "loaded", "shipped", "arrived"];

function lastMonths(today: string, n: number) {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - n + i, 1)).toISOString().slice(0, 7));
}

/** The customer's shipments with the kg and value of their own orders on each. */
async function customerShipments(db: Db, customerId: number) {
  const rows = await db
    .select({ s: shipments, orderId: orders.id, orderNo: orders.orderNo, customerPoId: orders.customerPoId })
    .from(shipmentOrders)
    .innerJoin(shipments, eq(shipmentOrders.shipmentId, shipments.id))
    .innerJoin(orders, eq(shipmentOrders.orderId, orders.id))
    .where(and(eq(orders.customerId, customerId), inArray(shipments.status, MOVING)));
  const orderIds = [...new Set(rows.map((r) => r.orderId))];
  const lines = orderIds.length
    ? await db.select({ orderId: orderLines.orderId, kg: orderLines.kg, price: orderLines.pricePerKg }).from(orderLines).where(inArray(orderLines.orderId, orderIds))
    : [];
  const byOrder = new Map<number, { kg: number; value: number }>();
  for (const l of lines) {
    const e = byOrder.get(l.orderId) ?? { kg: 0, value: 0 };
    e.kg += l.kg;
    e.value += l.kg * l.price;
    byOrder.set(l.orderId, e);
  }
  const out = new Map<number, { s: typeof shipments.$inferSelect; orders: string[]; poIds: Set<number>; kg: number; value: number }>();
  for (const r of rows) {
    const e = out.get(r.s.id) ?? { s: r.s, orders: [], poIds: new Set<number>(), kg: 0, value: 0 };
    e.orders.push(r.orderNo);
    if (r.customerPoId) e.poIds.add(r.customerPoId);
    const t = byOrder.get(r.orderId);
    if (t) {
      e.kg += t.kg;
      e.value += t.value;
    }
    out.set(r.s.id, e);
  }
  return [...out.values()];
}

export async function portalOverview(db: Db, customerId: number, today: string) {
  const ships = await customerShipments(db, customerId);

  const months = lastMonths(today, 12);
  const purchases = months.map((month) => ({ month, kg: 0, value: 0 }));
  for (const x of ships) {
    if (!["shipped", "arrived"].includes(x.s.status)) continue;
    const on = x.s.shippedOn ?? x.s.etd ?? x.s.loadedOn;
    const m = on && purchases.find((p) => p.month === monthOf(on));
    if (!m) continue;
    m.kg += x.kg;
    m.value += x.value;
  }
  for (const p of purchases) {
    p.kg = Math.round(p.kg);
    p.value = Math.round(p.value * 100) / 100;
  }

  const inv = await db.select().from(invoices).where(eq(invoices.customerId, customerId)).orderBy(desc(invoices.dueOn));
  const payables = inv
    .map((i) => ({
      invoiceNo: i.invoiceNo,
      issuedOn: i.issuedOn,
      dueOn: i.dueOn,
      currency: i.currency,
      amount: i.amount,
      balance: Math.round((i.amount - i.paid) * 100) / 100,
      state: i.status === "paid" ? ("paid" as const) : i.dueOn < today ? ("overdue" as const) : ("open" as const),
    }))
    .filter((i) => i.balance > 0.005)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));

  const poRows = await db.select().from(customerPos).where(eq(customerPos.customerId, customerId)).orderBy(desc(customerPos.createdAt));
  const pos = poRows.map((po) => {
    const mine = ships.filter((x) => x.poIds.has(po.id));
    const shipped = mine.filter((x) => x.s.status === "arrived").length;
    const onTheWay = mine.filter((x) => x.s.status === "loaded" || x.s.status === "shipped").length;
    return { po, containers: po.containers, shipped, onTheWay, pending: Math.max(0, po.containers - shipped - onTheWay) };
  });

  const year = purchases.reduce((s, p) => ({ kg: s.kg + p.kg, value: s.value + p.value }), { kg: 0, value: 0 });
  return {
    purchases,
    payables,
    pos,
    totals: {
      kg12m: year.kg,
      value12m: Math.round(year.value * 100) / 100,
      outstanding: Math.round(payables.reduce((s, p) => s + p.balance, 0) * 100) / 100,
      overdue: Math.round(payables.filter((p) => p.state === "overdue").reduce((s, p) => s + p.balance, 0) * 100) / 100,
      atSea: ships.filter((x) => x.s.status === "shipped").length,
    },
  };
}

export interface PortalShipment {
  shipmentNo: string;
  line: string | null;
  vessel: string | null;
  containerNo: string | null;
  from: string;
  to: string | null;
  etd: string | null;
  eta: string | null;
  status: string;
  orders: string[];
  kg: number;
  position: { lat: number; lon: number; pct: number };
  voyage: Voyage | null;
}

/** Shipments still on the move, plus those that arrived in the last 30 days. */
export async function portalShipments(db: Db, customerId: number, provider: TrackingProvider, today: string, sailing: SailingProvider = sampleSailing): Promise<PortalShipment[]> {
  const ships = (await customerShipments(db, customerId)).filter((x) => x.s.status !== "arrived" || (x.s.eta ?? "") >= addDays(today, -30));
  const lineIds = [...new Set(ships.map((x) => x.s.forwarderId).filter((x): x is number => !!x))];
  const lines = lineIds.length ? await db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(inArray(suppliers.id, lineIds)) : [];
  return ships
    .map((x) => ({
      shipmentNo: x.s.shipmentNo,
      line: lines.find((l) => l.id === x.s.forwarderId)?.name ?? null,
      vessel: x.s.vessel,
      containerNo: x.s.containerNo,
      from: "Mombasa",
      to: x.s.destination,
      etd: x.s.etd,
      eta: x.s.eta,
      status: x.s.status,
      orders: x.orders,
      kg: Math.round(x.kg),
      position: provider.position(x.s, today),
      voyage: voyageToday(sailing, { shipmentNo: x.s.shipmentNo, vessel: x.s.vessel, etd: x.s.etd, eta: x.s.eta, destination: x.s.destination, status: x.s.status }, today),
    }))
    // The schedule knows the vessel's calls, so it places the ship better than the straight run to port.
    .map((p) => (p.voyage && p.status === "shipped" ? { ...p, position: { ...p.position, lat: p.voyage.at.lat, lon: p.voyage.at.lon } } : p))
    // On the way first, soonest due at the top; then the recent arrivals, latest first.
    .sort((a, b) => {
      const ar = a.status === "arrived" ? 1 : 0;
      const br = b.status === "arrived" ? 1 : 0;
      if (ar !== br) return ar - br;
      return ar ? (b.eta ?? "").localeCompare(a.eta ?? "") : (a.eta ?? "").localeCompare(b.eta ?? "");
    });
}

/** Receipts are the customer's arrived containers, and those at sea on their arrival date. */
export async function portalRundown(db: Db, customerId: number, today: string) {
  const c = await db.query.customers.findFirst({ where: eq(customers.id, customerId) });
  const ships = await customerShipments(db, customerId);
  const receipts = ships
    .filter((x) => ["loaded", "shipped", "arrived"].includes(x.s.status) && x.s.eta)
    .map((x) => ({ on: x.s.eta!, kg: x.kg }));
  return stockRunDown({ receipts, monthlyUseKg: c?.monthlyUseKg ?? 0, today, leadTimeDays: c?.leadTimeDays ?? 60 });
}

export interface PortalLine {
  blendCode: string;
  packCode?: string;
  units: number;
}

/** An enquiry from the planner. No prices: sales prices it and confirms. */
export async function placePortalEnquiry(db: Db, customerId: number, lines: PortalLine[], containerType: string, by: string) {
  const items = lines.filter((l) => l.blendCode && l.units > 0);
  if (!items.length) throw new Error("Add at least one tea and how many units you need.");
  if (!(containerType in CONTAINER_TYPES)) throw new Error("Choose a container size.");
  const catalog = await agentCatalog(db);
  const requested = items.map((l) => {
    const blend = catalog.blends.find((b) => b.code.toLowerCase() === l.blendCode.toLowerCase());
    if (!blend) throw new Error(`We don't have a tea called ${l.blendCode}.`);
    const pack = l.packCode ? catalog.packs.find((p) => p.code.toLowerCase() === l.packCode!.toLowerCase()) : undefined;
    if (l.packCode && !pack) throw new Error(`We don't have a pack called ${l.packCode}.`);
    return { blendCode: blend.code, ...(pack ? { packCode: pack.code } : {}), units: Math.round(l.units) };
  });
  const c = await db.query.customers.findFirst({ where: eq(customers.id, customerId) });
  if (!c) throw new Error("Customer not found.");
  const name = CONTAINER_TYPES[containerType as ContainerCode].name;
  const o = await createOrder(db, {
    companyId: await kenyaCompanyId(db),
    customerId,
    incoterm: "FOB",
    destination: c.destinationPort ?? undefined,
    notes: `Planned on the customer portal for one ${name}.`,
    source: "portal",
    requestedItems: requested,
    by,
  });
  return { orderId: o.id, orderNo: o.orderNo };
}

export interface PortalOrderProgress {
  orderId: number;
  orderNo: string;
  poNo: string | null;
  kg: number;
  blends: string[];
  shipBy: string | null;
  stage: Stage;
  shipmentNo: string | null;
}

/** The customer's open orders, from confirmation until they sail, each with the step it has reached. */
export async function portalOrderProgress(db: Db, customerId: number): Promise<PortalOrderProgress[]> {
  const open = await db
    .select({ o: orders, poNo: customerPos.poNo })
    .from(orders)
    .leftJoin(customerPos, eq(orders.customerPoId, customerPos.id))
    .where(and(eq(orders.customerId, customerId), inArray(orders.status, ["confirmed", "pi_issued", "allocated", "in_production", "packed"])))
    .orderBy(orders.id);
  if (!open.length) return [];
  const ids = open.map((r) => r.o.id);
  const jobs = await db.select({ so: shopOrders, blend: blends.name }).from(shopOrders).innerJoin(blends, eq(shopOrders.blendId, blends.id)).where(inArray(shopOrders.orderId, ids));
  const jobIds = jobs.map((j) => j.so.id);
  const logs = jobIds.length ? await db.select({ id: productionLogs.shopOrderId, kg: productionLogs.kgDone }).from(productionLogs).where(inArray(productionLogs.shopOrderId, jobIds)) : [];
  const logged = new Map<number, number>();
  for (const l of logs) logged.set(l.id, (logged.get(l.id) ?? 0) + l.kg);
  const cleared = await clearedJobs(db, jobs.filter((j) => j.so.status === "done").map((j) => j.so.id));
  const ships = await db
    .select({ orderId: shipmentOrders.orderId, no: shipments.shipmentNo, status: shipments.status })
    .from(shipmentOrders)
    .innerJoin(shipments, eq(shipmentOrders.shipmentId, shipments.id))
    .where(inArray(shipmentOrders.orderId, ids));
  const lines = await db.select({ orderId: orderLines.orderId, kg: orderLines.kg }).from(orderLines).where(inArray(orderLines.orderId, ids));
  return open.map(({ o, poNo }) => {
    const mine = jobs.filter((j) => j.so.orderId === o.id);
    const ship = ships.find((s) => s.orderId === o.id) ?? null;
    return {
      orderId: o.id,
      orderNo: o.orderNo,
      poNo,
      kg: Math.round(lines.filter((l) => l.orderId === o.id).reduce((s, l) => s + l.kg, 0)),
      blends: [...new Set(mine.map((j) => j.blend))],
      shipBy: mine.map((j) => j.so.cargoCutoffOn).sort()[0] ?? null,
      stage: orderStage({ jobs: mine.map((j) => ({ status: j.so.status, kgDone: (logged.get(j.so.id) ?? 0) + (j.so.kgOut ?? 0), cleared: cleared.has(j.so.id) })), shipmentStatus: ship?.status ?? null }),
      shipmentNo: ship?.no ?? null,
    };
  });
}

/** The salesperson who looks after the customer, for the portal's "your account manager" card. */
export async function portalAccountManager(db: Db, customerId: number) {
  const c = await db.query.customers.findFirst({ where: eq(customers.id, customerId) });
  if (!c?.ownerId) return null;
  const u = await db.query.users.findFirst({ where: eq(users.id, c.ownerId) });
  return u && u.active ? { name: u.name, email: u.email } : null;
}

export interface PortalUpdate {
  on: string;
  title: string;
  detail: string;
  /** A date the detail refers to (arrival due, invoice due), for the page to format. */
  due?: string;
  href: string;
}

/**
 * Recent things that happened to the customer's containers and invoices, newest
 * first, from dates the ERP already holds: loaded, sailed, arrived, invoiced.
 */
export async function portalUpdates(db: Db, customerId: number, today: string, limit = 5): Promise<PortalUpdate[]> {
  const out: PortalUpdate[] = [];
  const ship = (no: string) => `/portal/shipments?ship=${encodeURIComponent(no)}`;
  for (const { s } of await customerShipments(db, customerId)) {
    const where = [s.vessel, s.containerNo].filter(Boolean).join(", ");
    if (s.loadedOn && s.loadedOn <= today) out.push({ on: s.loadedOn, title: `${s.shipmentNo} loaded`, detail: `Packed into its container at Mombasa${s.containerNo ? `, ${s.containerNo}` : ""}.`, href: ship(s.shipmentNo) });
    const sailed = s.shippedOn ?? (["shipped", "arrived"].includes(s.status) ? s.etd : null);
    if (sailed && sailed <= today) out.push({ on: sailed, title: `${s.shipmentNo} sailed`, detail: `Left Mombasa${where ? ` on ${where}` : ""}.`, due: s.status === "shipped" ? (s.eta ?? undefined) : undefined, href: ship(s.shipmentNo) });
    if (s.status === "arrived" && s.eta && s.eta <= today) out.push({ on: s.eta, title: `${s.shipmentNo} arrived`, detail: `Arrived at ${s.destination ?? "your port"}.`, href: ship(s.shipmentNo) });
  }
  const inv = await db.select().from(invoices).where(eq(invoices.customerId, customerId));
  for (const i of inv) {
    if (i.issuedOn > today) continue;
    out.push({ on: i.issuedOn, title: `Invoice ${i.invoiceNo} issued`, detail: `${i.currency} ${i.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`, due: i.dueOn, href: "/portal/invoices" });
  }
  return out.sort((a, b) => b.on.localeCompare(a.on)).slice(0, limit);
}
