import { and, asc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import type { Db } from "@/db/client";
import { orderLines, packSizes, shipmentOrders, shipments } from "@/db/schema";
import { containerFill, isContainerCode, type ContainerCode, type FillResult } from "@/domain/containers";
import { addDays, daysBetween } from "@/domain/dates";

export interface PackedDay {
  day: string;
  containers: number;
  shipments: string[];
}

/** Containers stuffed per day (a shipment's loaded date), every day of the range included. */
export async function containersPackedByDay(db: Db, from: string, to: string): Promise<PackedDay[]> {
  const rows = await db
    .select({ no: shipments.shipmentNo, on: shipments.loadedOn })
    .from(shipments)
    .where(and(isNotNull(shipments.loadedOn), gte(shipments.loadedOn, from), lte(shipments.loadedOn, to)))
    .orderBy(asc(shipments.loadedOn));
  const out: PackedDay[] = [];
  const n = daysBetween(from, to);
  for (let i = 0; i <= n; i++) out.push({ day: addDays(from, i), containers: 0, shipments: [] });
  const byDay = new Map(out.map((d) => [d.day, d]));
  for (const r of rows) {
    const d = byDay.get(r.on!);
    if (d) {
      d.containers++;
      d.shipments.push(r.no);
    }
  }
  return out;
}

/** How much of a container an order's lines fill. Defaults to the shipment's size, else a 20 ft box. */
export async function orderFill(db: Db, orderId: number, type?: ContainerCode): Promise<FillResult & { type: ContainerCode }> {
  const lines = await db
    .select({ units: orderLines.units, cbm: packSizes.cbmPerUnit, gross: packSizes.grossKg, net: packSizes.netKg })
    .from(orderLines)
    .innerJoin(packSizes, eq(orderLines.packSizeId, packSizes.id))
    .where(eq(orderLines.orderId, orderId));
  let t: ContainerCode = type ?? "20";
  if (!type) {
    const [s] = await db
      .select({ size: shipments.containerSize })
      .from(shipmentOrders)
      .innerJoin(shipments, eq(shipmentOrders.shipmentId, shipments.id))
      .where(inArray(shipmentOrders.orderId, [orderId]));
    if (s && isContainerCode(s.size)) t = s.size;
  }
  const fill = containerFill(
    lines.map((l) => ({ units: l.units, cbmPerUnit: l.cbm, grossKgPerUnit: l.gross ?? l.net })),
    t,
  );
  return { ...fill, type: t };
}
