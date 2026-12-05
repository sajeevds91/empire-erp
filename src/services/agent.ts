import { randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { blends, customers, followUps, orders, packSizes, type RequestedItem } from "@/db/schema";
import { completeFollowUp, listFollowUps, scheduleFollowUp } from "./follow-ups";
import { addLine, createOrder, STATUS_LABELS, type OrderStatus } from "./orders";

/**
 * What the ElevenLabs voice agent may do. Every call is scoped to one
 * customer, found by the secret in their ordering link or by the caller's
 * phone number. The agent never sees costs, margins or other customers.
 */

export const AGENT_BY = "voice-agent";

export const newPortalToken = () => randomBytes(18).toString("base64url");

const digits = (s: string) => s.replace(/\D/g, "");

export async function findAgentCustomer(db: Db, who: { token?: string; phone?: string }) {
  if (who.token) {
    const c = await db.query.customers.findFirst({ where: eq(customers.portalToken, who.token) });
    if (c) return c;
  }
  if (who.phone && digits(who.phone).length >= 7) {
    const all = await db.select().from(customers);
    const p = digits(who.phone);
    // Match on the last 9 digits so +254 7xx and 07xx forms both match.
    return all.find((c) => c.phone && digits(c.phone).slice(-9) === p.slice(-9)) ?? null;
  }
  return null;
}

export async function agentCatalog(db: Db) {
  const b = await db
    .select({ code: blends.code, name: blends.name, productType: blends.productType })
    .from(blends)
    .where(eq(blends.status, "approved"))
    .orderBy(blends.code);
  const p = await db
    .select({ code: packSizes.code, name: packSizes.name, productType: packSizes.productType, netKg: packSizes.netKg })
    .from(packSizes)
    .where(eq(packSizes.active, true))
    .orderBy(packSizes.netKg);
  return { blends: b, packs: p };
}

export async function agentCustomerSummary(db: Db, customerId: number) {
  const c = (await db.query.customers.findFirst({ where: eq(customers.id, customerId) }))!;
  const os = await db
    .select()
    .from(orders)
    .where(and(eq(orders.customerId, customerId), inArray(orders.status, ["enquiry", "confirmed", "pi_issued", "allocated", "in_production", "packed", "shipped"])))
    .orderBy(orders.id);
  // Only follow-ups the agent owns; sales and coordinator tasks stay internal.
  const fus = await listFollowUps(db, { customerId, owner: "agent" });
  return {
    customer: { name: c.name, code: c.code, country: c.country, incotermHint: "FOB" },
    openOrders: os.map((o) => ({
      orderNo: o.orderNo,
      status: STATUS_LABELS[o.status as OrderStatus],
      shipBy: o.shipBy,
      destination: o.destination,
    })),
    openFollowUps: fus.map(({ f, order }) => ({
      id: f.id,
      reason: f.reason,
      dueAt: f.dueAt.toISOString().slice(0, 10),
      orderNo: order?.orderNo ?? null,
    })),
  };
}

export interface AgentOrderInput {
  items: RequestedItem[];
  incoterm?: "EXW" | "FOB" | "CFR" | "CIF";
  destination?: string;
  shipBy?: string;
  notes?: string;
}

/**
 * Takes an order from a conversation. Known blends and packs with a price the
 * customer agreed become order lines straight away; anything else stays on the
 * order as "requested" for sales to price. Either way the order starts as an
 * enquiry, and the PI still goes through the margin and credit rules.
 */
export async function agentPlaceOrder(db: Db, customerId: number, input: AgentOrderInput, companyId: number) {
  if (!input.items?.length) throw new Error("Tell me at least one tea and quantity.");
  const catalog = await agentCatalog(db);
  const problems: string[] = [];
  for (const it of input.items) {
    if (!catalog.blends.some((b) => b.code.toLowerCase() === it.blendCode?.toLowerCase())) {
      problems.push(`I don't have an approved blend called ${it.blendCode}.`);
    }
    if (it.packCode && !catalog.packs.some((p) => p.code.toLowerCase() === it.packCode!.toLowerCase())) {
      problems.push(`I don't have a pack called ${it.packCode}.`);
    }
    if (!(it.units && it.units > 0) && !(it.kg && it.kg > 0)) problems.push(`How much ${it.blendCode} do you need?`);
  }
  if (problems.length) throw new Error(problems.join(" "));

  const order = await createOrder(db, {
    companyId,
    customerId,
    incoterm: input.incoterm ?? "FOB",
    destination: input.destination,
    shipBy: input.shipBy,
    notes: input.notes,
    source: "agent",
    requestedItems: input.items,
    by: AGENT_BY,
  });

  const lined: string[] = [];
  const pending: string[] = [];
  for (const it of input.items) {
    const blend = await db.query.blends.findFirst({ where: eq(blends.code, catalog.blends.find((b) => b.code.toLowerCase() === it.blendCode.toLowerCase())!.code) });
    const packCode =
      it.packCode ?? catalog.packs.find((p) => p.productType === blend!.productType && (blend!.productType === "teabag" || p.netKg === 50))?.code;
    const pack = packCode ? await db.query.packSizes.findFirst({ where: eq(packSizes.code, catalog.packs.find((p) => p.code.toLowerCase() === packCode.toLowerCase())!.code) }) : undefined;
    if (it.targetPricePerKg && it.targetPricePerKg > 0 && pack) {
      try {
        await addLine(db, { orderId: order.id, blendId: blend!.id, packSizeId: pack.id, units: it.units, kg: it.kg, pricePerKg: it.targetPricePerKg, by: AGENT_BY });
        lined.push(blend!.code);
        continue;
      } catch {
        // fall through: sales will price it
      }
    }
    pending.push(blend!.code);
  }
  return {
    orderNo: order.orderNo,
    status: "Enquiry received",
    linesCreated: lined,
    waitingForPrice: pending,
    nextStep: "Our sales team will confirm the price and send a pro forma invoice, normally within one working day.",
  };
}

export async function agentOrderStatus(db: Db, customerId: number, orderNo: string) {
  const o = await db.query.orders.findFirst({ where: and(eq(orders.orderNo, orderNo.trim().toUpperCase()), eq(orders.customerId, customerId)) });
  if (!o) return null;
  return { orderNo: o.orderNo, status: STATUS_LABELS[o.status as OrderStatus], shipBy: o.shipBy, destination: o.destination };
}

/** The agent records what the customer said, and books the next contact if one is needed. */
export async function agentLogFollowUp(
  db: Db,
  customerId: number,
  input: { followUpId?: number; orderNo?: string; outcome: string; nextInDays?: number; nextReason?: string; needsPerson?: boolean },
) {
  if (!input.outcome?.trim()) throw new Error("Say what the customer told you.");
  const nextOwner = input.needsPerson ? "sales" : "agent";
  if (input.followUpId) {
    const f = await db.query.followUps.findFirst({ where: and(eq(followUps.id, input.followUpId), eq(followUps.customerId, customerId)) });
    if (!f) throw new Error("That follow-up is not on this customer's account.");
    const next = await completeFollowUp(db, f.id, {
      outcome: input.outcome,
      by: AGENT_BY,
      nextInDays: input.needsPerson ? (input.nextInDays ?? 1) : input.nextInDays,
      nextReason: input.needsPerson ? `Customer asked for a person: ${input.outcome}` : input.nextReason,
      nextOwner,
    });
    return { closed: f.id, next: next ? { id: next.id, dueAt: next.dueAt.toISOString().slice(0, 10) } : null };
  }
  let orderId: number | null = null;
  if (input.orderNo) {
    const o = await db.query.orders.findFirst({ where: and(eq(orders.orderNo, input.orderNo.trim().toUpperCase()), eq(orders.customerId, customerId)) });
    orderId = o?.id ?? null;
  }
  const f = await scheduleFollowUp(db, {
    customerId,
    orderId,
    inDays: input.nextInDays ?? 1,
    reason: input.needsPerson ? `Customer asked for a person: ${input.outcome}` : (input.nextReason ?? input.outcome),
    owner: nextOwner,
    by: AGENT_BY,
  });
  return { closed: null, next: { id: f.id, dueAt: f.dueAt.toISOString().slice(0, 10) } };
}

/** Due follow-ups the agent should make, with the number to call, for an outbound calling run. */
export async function agentDueCalls(db: Db, now = new Date()) {
  const rows = await listFollowUps(db, { dueBefore: now, owner: "agent" });
  return rows
    .filter((r) => r.customer.phone)
    .map(({ f, customer, order }) => ({
      followUpId: f.id,
      phone: customer.phone,
      customerName: customer.name,
      portalToken: customer.portalToken,
      orderNo: order?.orderNo ?? null,
      reason: f.reason,
    }));
}
