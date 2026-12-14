import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { invoices, orders, shipmentOrders, shipments } from "@/db/schema";
import { todayIso } from "@/domain/dates";
import { EXPORT_DOCS } from "@/domain/finance";

/**
 * What a customer may see of their own shipments and invoices. Only their rows,
 * and only the fields a buyer needs: no costs, no margins, no internal notes.
 */
export async function customerAccount(db: Db, customerId: number, today = todayIso()) {
  const shipRows = await db
    .select({ s: shipments, orderNo: orders.orderNo })
    .from(shipmentOrders)
    .innerJoin(shipments, eq(shipmentOrders.shipmentId, shipments.id))
    .innerJoin(orders, eq(shipmentOrders.orderId, orders.id))
    .where(and(eq(orders.customerId, customerId), inArray(shipments.status, ["booked", "loaded", "shipped", "arrived"])))
    .orderBy(desc(shipments.etd));
  const byShipment = new Map<number, { shipmentNo: string; status: string; vessel: string | null; blNo: string | null; destination: string | null; etd: string | null; eta: string | null; orders: string[]; docsReady: number; docsTotal: number }>();
  for (const { s, orderNo } of shipRows) {
    const e = byShipment.get(s.id);
    if (e) e.orders.push(orderNo);
    else
      byShipment.set(s.id, {
        shipmentNo: s.shipmentNo,
        status: s.status,
        vessel: s.vessel,
        blNo: s.status === "shipped" || s.status === "arrived" ? s.blNo : null,
        destination: s.destination,
        etd: s.etd,
        eta: s.eta,
        orders: [orderNo],
        docsReady: EXPORT_DOCS.filter((d) => s.docs[d.code]).length,
        docsTotal: EXPORT_DOCS.length,
      });
  }
  const inv = await db.select().from(invoices).where(eq(invoices.customerId, customerId)).orderBy(desc(invoices.issuedOn));
  const invoiceRows = inv.map((i) => ({
    invoiceNo: i.invoiceNo,
    issuedOn: i.issuedOn,
    dueOn: i.dueOn,
    currency: i.currency,
    amount: i.amount,
    balance: Math.round((i.amount - i.paid) * 100) / 100,
    state: i.status === "paid" ? ("paid" as const) : i.dueOn < today ? ("overdue" as const) : ("open" as const),
  }));
  return {
    shipments: [...byShipment.values()],
    invoices: invoiceRows,
    balance: invoiceRows.reduce((s, i) => s + i.balance, 0),
    overdue: invoiceRows.filter((i) => i.state === "overdue").reduce((s, i) => s + i.balance, 0),
  };
}
