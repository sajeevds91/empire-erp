import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { bills, orderAllocations, orderLines, orders, poLines, purchaseOrders } from "@/db/schema";
import { addDays, todayIso } from "@/domain/dates";
import { openBalance } from "@/domain/finance";
import { round2 } from "@/domain/money";
import { sampleRates, shillingSensitivity, type RatesProvider } from "@/domain/fx";
import { listBills, listInvoices, orderCosting, promptSchedule } from "./finance";
import { payrollPreview } from "./people";
import { getSetting, setSetting, type Treasury } from "./settings";

/** Orders still to be made and shipped: their unbought tea, labour and freight are still to be paid for. */
const OPEN_ORDER = ["confirmed", "pi_issued", "allocated", "in_production", "packed"];
const NOT_PACKED = ["confirmed", "pi_issued", "allocated", "in_production"];

/** Invoices more than this many days late aren't counted on to come in within the period. */
export const LATE_DAYS_COUNTED = 30;

export type NeedKey = "orders" | "auction" | "packaging" | "payroll" | "bills";
export interface Need {
  key: NeedKey;
  label: string;
  note: string;
  usd: number;
}

const usd = (amount: number, currency: string, kesPerUsd: number) => (currency === "KES" ? amount / kesPerUsd : amount);

/** Last full month's employer payroll cost in KES: the best guide to the months ahead, since casual days aren't in the muster yet. */
async function monthlyPayrollKes(db: Db, today: string) {
  const last = await payrollPreview(db, addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7));
  if (last.totals.employerCost > 0) return last.totals.employerCost;
  return (await payrollPreview(db, today.slice(0, 7))).totals.employerCost;
}

/** What has to be paid out over the next `days` days, in USD, against cash, undrawn facilities and money due in. */
export async function capitalRequired(db: Db, today = todayIso(), days = 90) {
  const end = addDays(today, days);
  const { rate } = await getSetting(db, "kesPerUsd");
  const cost = await getSetting(db, "cost");
  const treasury = await getSetting(db, "treasury");

  // Open orders: tea not yet allocated, labour on what isn't packed, freight on what isn't shipped.
  let ordersUsd = 0;
  const open = await db.select().from(orders).where(inArray(orders.status, OPEN_ORDER));
  if (open.length) {
    const lines = await db.select().from(orderLines).where(inArray(orderLines.orderId, open.map((o) => o.id)));
    const allocs = lines.length ? await db.select().from(orderAllocations).where(inArray(orderAllocations.orderLineId, lines.map((l) => l.id))) : [];
    const status = new Map(open.map((o) => [o.id, o.status]));
    for (const l of lines) {
      const c = (k: string) => Number((l.costing as Record<string, number> | null)?.[k] ?? 0);
      const allocated = allocs.filter((a) => a.orderLineId === l.id).reduce((s, a) => s + a.kg, 0);
      const toBuy = Math.max(0, l.kg - allocated);
      ordersUsd += toBuy * c("teaPerKg") + c("freightPerKg") * l.kg;
      if (NOT_PACKED.includes(status.get(l.orderId)!)) ordersUsd += l.kg * cost.labourPerKg;
    }
  }

  const auctionUsd = (await promptSchedule(db, today)).filter((p) => !p.paid && p.dueOn <= end).reduce((s, p) => s + p.amount, 0);

  // Packaging on order and not billed yet (a billed PO is counted under bills).
  const pos = await db
    .select({ po: purchaseOrders, line: poLines })
    .from(purchaseOrders)
    .innerJoin(poLines, eq(poLines.poId, purchaseOrders.id))
    .where(and(eq(purchaseOrders.status, "ordered"), isNull(poLines.receivedQty)));
  const billedPos = new Set((await db.select({ poId: bills.poId }).from(bills)).map((b) => b.poId));
  const packagingUsd = pos.filter((r) => !billedPos.has(r.po.id)).reduce((s, r) => s + usd(r.line.qty * r.line.unitCost, r.po.currency, rate), 0);

  const payrollKes = round2((await monthlyPayrollKes(db, today)) * (days / 30));
  const unpaid = (await listBills(db, { unpaidOnly: true })).filter((r) => r.bill.dueOn <= end);
  const billsUsd = unpaid.reduce((s, r) => s + usd(r.bill.amount, r.bill.currency, rate), 0);

  const inflowsUsd = round2(
    (await listInvoices(db, { openOnly: true })).filter((r) => r.inv.dueOn <= end && r.inv.dueOn >= addDays(today, -LATE_DAYS_COUNTED)).reduce((s, r) => s + usd(openBalance(r.inv), r.inv.currency, rate), 0),
  );

  const needs: Need[] = [
    { key: "orders", label: "Open orders", note: "Tea still to buy, labour and freight", usd: round2(ordersUsd) },
    { key: "auction", label: "Auction prompts", note: "Teas bought, payable on prompt day", usd: round2(auctionUsd) },
    { key: "packaging", label: "Packaging on order", note: "Purchase orders not yet billed", usd: round2(packagingUsd) },
    { key: "payroll", label: "Payroll", note: `${Math.round(days / 30)} months at last month's cost, in KES`, usd: round2(payrollKes / rate) },
    { key: "bills", label: "Supplier bills", note: "Unpaid bills due in the period", usd: round2(billsUsd) },
  ];
  const totalNeedUsd = round2(needs.reduce((s, n) => s + n.usd, 0));
  const undrawnUsd = round2(treasury.facilities.reduce((s, f) => s + Math.max(0, f.limitUsd - f.drawnUsd), 0));
  return {
    days,
    end,
    kesPerUsd: rate,
    needs,
    totalNeedUsd,
    cashUsd: treasury.cashUsd,
    facilities: treasury.facilities,
    undrawnUsd,
    inflowsUsd,
    headroomUsd: round2(treasury.cashUsd + undrawnUsd + inflowsUsd - totalNeedUsd),
    payrollKes,
    localKes: round2(unpaid.filter((r) => r.bill.currency === "KES").reduce((s, r) => s + r.bill.amount, 0)),
  };
}

/** The FX panel: rate history, the context pairs, and what a shilling move does to the dollar margin over the same period. */
export async function fxPanel(db: Db, today = todayIso(), rates: RatesProvider = sampleRates) {
  const cap = await capitalRequired(db, today);
  const book = await orderCosting(db, (await db.select({ id: orders.id }).from(orders).where(inArray(orders.status, OPEN_ORDER))).map((o) => o.id));
  const marginUsd = round2(book.reduce((s, o) => s + o.revenue - o.postCost, 0));
  const kes = rates.history("USDKES", today, 104);
  const context = (["GBPUSD", "EURUSD", "USDLKR"] as const).map((p) => {
    const h = rates.history(p, today, 52);
    return { pair: p, now: h.at(-1)!.rate, yearAgo: h[0].rate, series: h };
  });
  return {
    sample: rates.sample,
    provider: rates.name,
    kes,
    context,
    days: cap.days,
    kesPerUsd: cap.kesPerUsd,
    payrollKes: cap.payrollKes,
    localKes: cap.localKes,
    marginUsd,
    sensitivity: shillingSensitivity({ kesPerUsd: cap.kesPerUsd, payrollKes: cap.payrollKes, localKes: cap.localKes, marginUsd }),
  };
}

/** Finance keeps cash and the credit lines current. Blank facility rows are dropped. */
export async function saveTreasury(db: Db, input: Treasury) {
  if (!Number.isFinite(input.cashUsd) || input.cashUsd < 0) throw new Error("Cash can't be below zero.");
  const facilities = input.facilities
    .map((f) => ({ name: f.name.trim(), limitUsd: round2(f.limitUsd || 0), drawnUsd: round2(f.drawnUsd || 0) }))
    .filter((f) => f.name || f.limitUsd || f.drawnUsd);
  for (const f of facilities) {
    if (!f.name) throw new Error("Give each facility a name.");
    if (f.limitUsd < 0 || f.drawnUsd < 0) throw new Error(`${f.name}: amounts can't be below zero.`);
    if (f.drawnUsd > f.limitUsd) throw new Error(`${f.name}: drawn is more than the limit.`);
  }
  await setSetting(db, "treasury", { cashUsd: round2(input.cashUsd), facilities });
}
