import { and, asc, eq, inArray, isNull, like, lt } from "drizzle-orm";
import type { Db } from "@/db/client";
import { blendBalances, blends, customerPos, packagingItems, poLines, purchaseOrders, customers, invoices, machines, orderEvents, orderLines, orders, packSizes, productionLogs, settings, shipmentOrders, shipments, shopOrders, users } from "@/db/schema";
import { addDays, todayIso } from "@/domain/dates";
import { round2 } from "@/domain/money";
import { kenyaCompanyId } from "@/services/company";
import { createInvoice, recordPayment } from "@/services/finance";
import { nextNumber } from "@/services/settings";
import { createUser } from "@/services/users";
import { kgPerHour } from "@/domain/production";
import { replan } from "@/services/production";
import { createBlendBalance } from "@/services/stock";
import { fileStore, type FileStore } from "@/lib/files";
import { receivePoLine, setItemPhoto } from "@/services/procurement";
import { KIND_SWATCH, swatchPng } from "./swatch";

const BY = "demo data";

/** Runs fn once per database, remembered under a settings key. */
export async function once(db: Db, key: string, fn: () => Promise<void>) {
  const k = `demo:${key}`;
  const done = await db.query.settings.findFirst({ where: eq(settings.key, k) });
  if (done) return false;
  await fn();
  await db.insert(settings).values({ key: k, value: { on: new Date().toISOString() } }).onConflictDoNothing();
  return true;
}

/**
 * Demo data for the features added after the first demo company: each part
 * runs once, so an existing demo database gains them without a reset.
 */
export async function seedExtras(db: Db, today = todayIso(), store?: FileStore) {
  const [any] = await db.select({ id: customers.id }).from(customers).limit(1);
  if (!any) return;
  await once(db, "loaded-backfill", () => backfillLoaded(db));
  await once(db, "container-history", () => containerHistory(db, today));
  await once(db, "history-settle", () => settleHistory(db, today));
  await once(db, "sales-team", () => salesTeam(db, today));
  await once(db, "production-logs", () => productionHistory(db, today));
  await once(db, "blend-balancers", () => balancerHistory(db, today));
  await once(db, "po-photos", () => poPhotos(db, today, store ?? fileStore()));
}

/** Shipments loaded before the loaded date existed: a day before they sailed. */
async function backfillLoaded(db: Db) {
  const rows = await db
    .select()
    .from(shipments)
    .where(and(isNull(shipments.loadedOn), inArray(shipments.status, ["loaded", "shipped", "arrived"])));
  for (const s of rows) {
    const on = s.shippedOn ? addDays(s.shippedOn, -1) : s.etd ? addDays(s.etd, -2) : todayIso();
    await db.update(shipments).set({ loadedOn: on }).where(eq(shipments.id, s.id));
  }
}

/** Deterministic 0..1 noise, so every demo database gets the same history. */
const noise = (n: number) => {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

const LANES: Record<string, { port: string; transit: number; blend: string; pack: string; units: number; price: number; vessels: string[] }> = {
  "DEMO-PK": { port: "Karachi", transit: 13, blend: "EK-STRONG", pack: "SACK-60", units: 280, price: 3.96, vessels: ["Maersk Demo Kilimanjaro", "ONE Demo Tsavo", "MSC Demo Rufiji"] },
  "DEMO-EG": { port: "Alexandria", transit: 15, blend: "EK-PD-ECON", pack: "SACK-50", units: 330, price: 3.45, vessels: ["CMA CGM Demo Lamu", "MSC Demo Aurora"] },
  "DEMO-UK": { port: "Felixstowe", transit: 32, blend: "EK-BOP-GOLD", pack: "SACK-50", units: 330, price: 4.38, vessels: ["MSC Demo Aurora", "Hapag Demo Malindi"] },
  "DEMO-TR": { port: "Mersin", transit: 18, blend: "EK-BOP-GOLD", pack: "SACK-50", units: 330, price: 4.4, vessels: ["CMA CGM Demo Lamu"] },
  "DEMO-AE": { port: "Jebel Ali", transit: 10, blend: "EK-TB-BREAKFAST", pack: "TB-100x2G", units: 480, price: 6.85, vessels: ["ONE Demo Tsavo", "Maersk Demo Kilimanjaro"] },
  "DEMO-ZA": { port: "Durban", transit: 9, blend: "EK-STRONG", pack: "SACK-60", units: 280, price: 4.02, vessels: ["Safmarine Demo Amboseli"] },
};

/**
 * A year of containers already packed and shipped: one order, one 20 ft
 * container, one invoice each. Most belong to Indus Leaf Traders' 120-container
 * contract, which the customer portal tracks as shipped, on the way and pending.
 */
async function containerHistory(db: Db, today: string) {
  const companyId = await kenyaCompanyId(db);
  const custs = await db.select().from(customers);
  const byCode = new Map(custs.map((c) => [c.code, c]));
  const indus = byCode.get("DEMO-PK");
  if (!indus) return;
  const strong = await db.query.blends.findFirst({ where: eq(blends.code, "EK-STRONG") });
  // A weekly-container buyer needs a limit to match.
  await db.update(customers).set({ creditLimit: 900000 }).where(eq(customers.id, indus.id));
  const [po] = await db
    .insert(customerPos)
    .values({ customerId: indus.id, poNo: "ILT/PO/2026/014", containerType: "20", containers: 120, blendId: strong?.id ?? null, pricePerKg: 3.96, notes: "Annual contract, called off weekly to Karachi" })
    .returning();
  // Last year's contract, fully shipped; its size is set to what was called off.
  const [oldPo] = await db
    .insert(customerPos)
    .values({ customerId: indus.id, poNo: "ILT/PO/2025/031", containerType: "20", containers: 0, blendId: strong?.id ?? null, pricePerKg: 3.82, notes: "Previous annual contract, completed" })
    .returning();
  let oldCount = 0;
  // Open Indus orders are call-offs against the same contract.
  await db.update(orders).set({ customerPoId: po.id, customerPo: po.poNo }).where(eq(orders.customerId, indus.id));

  const others = ["DEMO-EG", "DEMO-UK", "DEMO-TR", "DEMO-AE", "DEMO-ZA"].filter((c) => byCode.has(c));
  const packs = new Map((await db.select().from(packSizes)).map((p) => [p.code, p]));
  const blendRows = new Map((await db.select().from(blends)).map((b) => [b.code, b]));

  let k = 0;
  for (let d = -364; d <= -2; d++) {
    const day = addDays(today, d);
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (dow === 0) continue; // the yard is closed on Sundays
    const r = noise(d + 400);
    // Busier mid-week, quieter on Saturdays; roughly 0.8 containers a working day.
    const n = dow === 6 ? (r > 0.8 ? 1 : 0) : r > 0.93 ? 3 : r > 0.7 ? 2 : r > 0.35 ? 1 : 0;
    for (let i = 0; i < n; i++) {
      k++;
      const code = noise(k * 7.3) < 0.55 ? "DEMO-PK" : others[Math.floor(noise(k * 3.1) * others.length)];
      const contract = d < -182 ? oldPo : po;
      if (code === "DEMO-PK" && contract === oldPo) oldCount++;
      const c = byCode.get(code)!;
      const lane = LANES[code];
      const blend = blendRows.get(lane.blend) ?? strong!;
      const pack = packs.get(lane.pack)!;
      const etd = addDays(day, 2);
      const eta = addDays(etd, lane.transit);
      const arrived = eta < today;
      const year = Number(day.slice(0, 4));
      const kg = round2(lane.units * pack.netKg);
      const [o] = await db
        .insert(orders)
        .values({
          companyId,
          orderNo: await nextNumber(db, "order", year),
          customerId: c.id,
          incoterm: "FOB",
          destination: lane.port,
          currency: c.currency,
          status: arrived ? "closed" : "shipped",
          shipBy: etd,
          coordinator: "Logistics desk",
          customerPoId: code === "DEMO-PK" ? contract.id : null,
          customerPo: code === "DEMO-PK" ? contract.poNo : `${code.slice(5)}-${year}-${String(k).padStart(3, "0")}`,
          createdAt: new Date(`${addDays(day, -21)}T08:00:00Z`),
        })
        .returning();
      await db.insert(orderLines).values({ orderId: o.id, blendId: blend.id, packSizeId: pack.id, units: lane.units, kg, pricePerKg: lane.price });
      await db.insert(orderEvents).values([
        { orderId: o.id, kind: "status", message: "Enquiry created", by: BY, createdAt: new Date(`${addDays(day, -21)}T08:00:00Z`) },
        { orderId: o.id, kind: "status", message: "Status: Packed", by: BY, createdAt: new Date(`${day}T15:00:00Z`) },
        { orderId: o.id, kind: "status", message: "Status: Shipped", by: BY, createdAt: new Date(`${etd}T09:00:00Z`) },
      ]);
      const [s] = await db
        .insert(shipments)
        .values({
          shipmentNo: await nextNumber(db, "shipment", year),
          containerNo: `${["MSDU", "MRKU", "CMAU", "ONEU", "HLBU"][k % 5]} ${String(300000 + k * 977).slice(0, 6)}-${k % 10}`,
          containerSize: "20",
          vessel: lane.vessels[k % lane.vessels.length],
          blNo: `BL-DEMO-${String(1000 + k)}`,
          destination: lane.port,
          cutoffOn: addDays(day, 1),
          etd,
          eta,
          status: arrived ? "arrived" : "shipped",
          docs: {},
          shippedOn: etd,
          loadedOn: day,
        })
        .returning();
      await db.insert(shipmentOrders).values({ shipmentId: s.id, orderId: o.id });
      const value = round2(kg * lane.price);
      const inv = await createInvoice(db, { customerId: c.id, orderId: o.id, shipmentId: s.id, issuedOn: etd, amount: value, currency: c.currency, etimsRef: `KRA-ETIMS-DEMO-H${k}` });
      // Paid about two weeks after sailing; the last three weeks are still open.
      if (etd < addDays(today, -21)) {
        const paidOn = addDays(etd, 10 + Math.floor(noise(k + 9) * 8));
        await recordPayment(db, { invoiceId: inv.id, amount: inv.amount, method: "bank", ref: `SWIFT-DEMO-H${k}`, paidOn: paidOn < today ? paidOn : today, by: BY });
      }
    }
  }
  await db.update(customerPos).set({ containers: oldCount }).where(eq(customerPos.id, oldPo.id));
}

/**
 * Customers pay their history invoices a few days either side of the due date;
 * two stay late so the ageing view has something to show.
 */
async function settleHistory(db: Db, today: string) {
  const late = await db
    .select()
    .from(invoices)
    .where(and(like(invoices.etimsRef, "KRA-ETIMS-DEMO-H%"), eq(invoices.status, "open"), lt(invoices.dueOn, addDays(today, -3))))
    .orderBy(asc(invoices.dueOn));
  const keepLate = new Set(late.slice(-2).map((i) => i.id));
  for (const inv of late) {
    if (keepLate.has(inv.id)) continue;
    const paidOn = addDays(inv.dueOn, Math.floor(noise(inv.id * 1.7) * 4));
    await recordPayment(db, { invoiceId: inv.id, amount: round2(inv.amount - inv.paid), method: "bank", ref: `SWIFT-DEMO-S${inv.id}`, paidOn: paidOn < today ? paidOn : today, by: BY });
  }
}

/**
 * Three made-up salespeople. Their passwords are random and never shown: a
 * director resets one from Settings to hand it over.
 */
async function salesTeam(db: Db, today: string) {
  const team: { id: number; name: string }[] = [];
  for (const [name, email] of [
    ["Aisha Hassan", "aisha.hassan@empire.local"],
    ["Brian Kiptoo", "brian.kiptoo@empire.local"],
    ["Zawadi Mutiso", "zawadi.mutiso@empire.local"],
  ]) {
    const existing = await db.query.users.findFirst({ where: eq(users.email, email) });
    team.push(existing ?? (await createUser(db, { email, name, role: "sales" })).user);
  }
  // Customers shared out by code, so each person has a book of accounts.
  const custs = await db.select().from(customers).orderBy(asc(customers.code));
  for (const [i, c] of custs.entries()) {
    if (c.ownerId) continue;
    const owner = c.code === "DEMO-PK" ? team[0] : team[i % team.length];
    await db.update(customers).set({ ownerId: owner.id }).where(eq(customers.id, c.id));
    await db.update(orders).set({ ownerId: owner.id }).where(and(eq(orders.customerId, c.id), isNull(orders.ownerId)));
  }
  // Delivery dates: four weeks after the ship-by date, or after the enquiry.
  const all = await db.select().from(orders);
  for (const o of all) {
    if (o.requiredDelivery || o.source !== "erp") continue;
    const from = o.shipBy ?? addDays(o.createdAt.toISOString().slice(0, 10), 35);
    await db.update(orders).set({ requiredDelivery: addDays(from, 28) }).where(eq(orders.id, o.id));
  }
  // Machines on lines: bulk on the blenders, tea bags on tea bag machine 1; one enquiry line left to set.
  const ms = await db.select().from(machines);
  const byCode = new Map(ms.map((m) => [m.code, m.id]));
  const lines = await db
    .select({ line: orderLines, productType: blends.productType, status: orders.status })
    .from(orderLines)
    .innerJoin(blends, eq(orderLines.blendId, blends.id))
    .innerJoin(orders, eq(orderLines.orderId, orders.id))
    .where(isNull(orderLines.machineId))
    .orderBy(asc(orderLines.id));
  let leftOne = false;
  for (const [i, l] of lines.entries()) {
    if (!leftOne && l.status === "enquiry") {
      leftOne = true;
      continue;
    }
    const code = l.productType === "teabag" ? "TBM-1" : i % 3 === 0 ? "BLD-2" : "BLD-1";
    const id = byCode.get(code);
    if (id) await db.update(orderLines).set({ machineId: id }).where(eq(orderLines.id, l.line.id));
  }
  // Two open orders nobody has touched for eight days.
  const quiet = (await db.select().from(orders).where(inArray(orders.status, ["confirmed", "pi_issued"])).orderBy(asc(orders.id))).slice(0, 2);
  for (const o of quiet) await db.update(orders).set({ lastActionAt: new Date(`${addDays(today, -8)}T10:00:00Z`) }).where(eq(orders.id, o.id));
}

/** How each machine really runs against its planning efficiency. Tea bag machine 1 is the slow one (about 62% against 80%). */
const RUN_FACTOR: Record<string, number> = { "BLD-1": 0.95, "BLD-2": 0.98, "TBM-1": 0.775, "TBM-2": 0.9 };

/**
 * Shift logs for the jobs that have run: each machine's work laid back to
 * back from yesterday's day shift, newest job first. Then the Felixstowe tea
 * bag job moves onto tea bag machine 1 (machine 2 is broken down) for the
 * earlier sailing, where the slow running pushes it past its cut-off.
 */
async function productionHistory(db: Db, today: string) {
  const ms = await db.select().from(machines);
  const jobs = await db.select().from(shopOrders).where(inArray(shopOrders.status, ["running", "done"]));
  for (const m of ms) {
    const mine = jobs
      .filter((j) => j.machineId === m.id)
      .sort((a, b) => (a.status === b.status ? b.id - a.id : a.status === "running" ? -1 : 1));
    // A cursor that walks back through shifts: day 06:00-16:00, night 16:00-02:00.
    let day = addDays(today, -1);
    let shift: "day" | "night" = "day";
    const back = () => {
      if (shift === "night") shift = "day";
      else {
        shift = "night";
        do day = addDays(day, -1);
        while (new Date(`${day}T00:00:00Z`).getUTCDay() === 0);
      }
    };
    const rated = kgPerHour({ ...m, efficiencyPct: 100 });
    let k = 0;
    for (const j of mine) {
      const target = j.status === "running" ? Math.min(j.kg * 0.5, rated * (m.efficiencyPct / 100) * 10) : (j.kgOut ?? j.kg);
      let left = target;
      const made: (typeof productionLogs.$inferInsert)[] = [];
      while (left > 0.5 && made.length < 40) {
        k++;
        const factor = (RUN_FACTOR[m.code] ?? 0.95) * (0.96 + noise(k * 2.3 + m.id) * 0.08);
        const down = 15 + Math.floor(noise(k * 5.1 + m.id) * 40);
        const perShift = rated * (m.efficiencyPct / 100) * factor * 10;
        const kgDone = Math.round(Math.min(left, perShift) * 10) / 10;
        const start = new Date(`${day}T${shift === "day" ? "06" : "16"}:00:00+03:00`);
        const hours = Math.max(1, Math.min(10, (kgDone / perShift) * 10));
        made.push({
          shopOrderId: j.id,
          machineId: m.id,
          workDate: day,
          shift,
          startedAt: start,
          endedAt: new Date(start.getTime() + hours * 3_600_000),
          kgDone,
          downtimeMinutes: Math.min(down, Math.floor(hours * 60) - 1),
          downtimeReason: ["changeover", "cleaning", "breakdown", "changeover"][k % 4],
          by: BY,
        });
        left -= kgDone;
        back();
      }
      if (!made.length) continue;
      await db.insert(productionLogs).values(made);
      const first = made[made.length - 1].startedAt as Date;
      const last = made[0].endedAt as Date;
      await db
        .update(shopOrders)
        .set(j.status === "done" ? { startedAt: first, finishedAt: last } : { startedAt: first })
        .where(eq(shopOrders.id, j.id));
    }
  }
  // Tea bag machine 2 is down, so the Felixstowe tea bag job goes on machine 1 for the earlier sailing.
  const tbm1 = ms.find((m) => m.code === "TBM-1");
  const tbm2 = ms.find((m) => m.code === "TBM-2");
  if (tbm1 && tbm2) {
    const uk = await db
      .select({ s: shopOrders })
      .from(shopOrders)
      .innerJoin(orders, eq(shopOrders.orderId, orders.id))
      .innerJoin(customers, eq(orders.customerId, customers.id))
      .where(and(eq(shopOrders.machineId, tbm2.id), eq(shopOrders.status, "planned"), eq(customers.code, "DEMO-UK")));
    for (const { s } of uk) {
      await db
        .update(shopOrders)
        .set({ machineId: tbm1.id, cargoCutoffOn: addDays(today, 6), inspectionOn: addDays(today, 5) })
        .where(eq(shopOrders.id, s.id));
      await db.update(orders).set({ shipBy: addDays(today, 7) }).where(eq(orders.id, s.orderId));
      if (s.orderLineId) await db.update(orderLines).set({ machineId: tbm1.id }).where(eq(orderLines.id, s.orderLineId));
    }
  }
  await replan(db, today);
}

/**
 * Two blend balancers: one kept back from the closed Felixstowe order, one
 * from a Karachi order now at sea, part of it already used on the next run.
 */
async function balancerHistory(db: Db, today: string) {
  const done = await db.select().from(shopOrders).where(eq(shopOrders.status, "done"));
  const packedIds = new Set(done.map((d) => d.orderId));
  const os = (await db.select().from(orders).orderBy(asc(orders.orderNo))).filter((o) => packedIds.has(o.id));
  const uk = os.find((o) => o.status === "closed" && o.destination === "Felixstowe");
  const pk = os.find((o) => o.status === "shipped" && o.destination === "Karachi");
  if (uk) {
    await createBlendBalance(db, {
      orderId: uk.id,
      kg: 160,
      location: "Blending hall, bay 4",
      notes: "Kept for the next BOP gold run so Thamesbrook's cup matches.",
      by: "demo@empire.local",
      today: addDays(today, -41),
    });
  }
  if (pk) {
    const b = await createBlendBalance(db, {
      orderId: pk.id,
      kg: 240,
      location: "Warehouse B, pallet 12",
      notes: "60 kg went into the next EK-STRONG run to match the Karachi cup.",
      by: "demo@empire.local",
      today: addDays(today, -13),
    });
    await db.update(blendBalances).set({ remainingKg: 180 }).where(eq(blendBalances.id, b.id));
  }
}

/**
 * Photos for packaging: a reference picture for every item, a photo on every
 * received PO line, and the urgent tag PO half in, envelopes received, tags still due.
 */
async function poPhotos(db: Db, today: string, store: FileStore) {
  const items = await db.select().from(packagingItems);
  const kindOf = new Map(items.map((i) => [i.id, i.kind]));
  const png = (kind: string, alt = false) => {
    const [base, dark] = KIND_SWATCH[kind] ?? ["#DCE3DE", "#76827B"];
    return alt ? swatchPng(dark, base) : swatchPng(base, dark);
  };
  for (const i of items) {
    if (i.photoKey) continue;
    const key = `demo/item-${i.id}`;
    await store.put(key, png(i.kind), "image/png");
    await setItemPhoto(db, i.id, key);
  }
  const received = (await db.select().from(poLines)).filter((l) => l.receivedQty !== null);
  for (const l of received) {
    const key = l.photoKey ?? `demo/po-${l.poId}/line-${l.id}`;
    await store.put(key, png(kindOf.get(l.itemId) ?? ""), "image/png");
    if (!l.photoKey) await db.update(poLines).set({ photoKey: key }).where(eq(poLines.id, l.id));
  }
  const urgent = (await db.select().from(purchaseOrders)).find((p) => p.status === "ordered" && (p.notes ?? "").startsWith("Urgent: tags"));
  if (urgent) {
    const lines = await db.select().from(poLines).where(eq(poLines.poId, urgent.id));
    const env = lines.find((l) => kindOf.get(l.itemId) === "envelope" && l.receivedQty === null);
    if (env) {
      const key = `demo/po-${urgent.id}/line-${env.id}`;
      await store.put(key, png("envelope", true), "image/png");
      await receivePoLine(db, env.id, { qty: env.qty, photoKey: key, on: addDays(today, -1), by: "Store clerk" });
    }
  }
}
