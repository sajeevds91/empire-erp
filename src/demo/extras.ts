import { and, asc, eq, inArray, isNull, like, lt } from "drizzle-orm";
import type { Db } from "@/db/client";
import { blendBalances, blends, lots, customerPos, packagingItems, poLines, purchaseOrders, qcRecords, customers, customerUsers, invoices, machines, orderEvents, orderLines, orders, packSizes, productionLogs, settings, shipmentOrders, shipments, shopOrders, users } from "@/db/schema";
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
import { addScreening, approveApplication, recordQualification, rejectApplication, submitApplication, getApplicationByToken } from "@/services/applications";
import { createCustomerUser } from "@/services/customer-users";
import { sampleSource } from "@/integrations/quickbooks/sample";
import { syncQuickBooks } from "@/integrations/quickbooks/sync";
import { recordPreShipmentQc } from "@/services/quality";
import { buyableOrders, decidePurchase, requestPurchase } from "@/services/buying";
import { teaStandards } from "@/db/schema";
import { weekOfYear } from "@/domain/tea-prices";
import { landedCost } from "@/domain/auction";
import { stockMovements } from "@/db/schema";
import { getSetting } from "@/services/settings";
import { addRow, createWarehouse, putAwayLot, putAwayPallet, setPositionFlag } from "@/services/warehouse";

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
  await once(db, "customer-portal", () => portalProfiles(db, today));
  await once(db, "quality-checks", () => qualityDemo(db, store ?? fileStore()));
  await once(db, "quality-intake", () => intakeDemo(db, today));
  await once(db, "buying", () => buyingDemo(db, today));
  await once(db, "warehouse", () => warehouseDemo(db, today));
  await once(db, "imports", () => importsDemo(db, today));
  await portalLogins(db);
  await accountsLogin(db);
  await once(db, "qbo-sample-sync", async () => {
    await syncQuickBooks(db, sampleSource(db, today), BY);
  });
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

/** Where each demo buyer's tea goes, how much they use and how long a container takes. */
const PROFILES: Record<string, { port: string; leadTimeDays: number; fallbackKg: number }> = {
  "DEMO-PK": { port: "Karachi", leadTimeDays: 45, fallbackKg: 60000 },
  "DEMO-UK": { port: "Felixstowe", leadTimeDays: 75, fallbackKg: 9000 },
  "DEMO-EG": { port: "Alexandria", leadTimeDays: 50, fallbackKg: 12000 },
  "DEMO-TR": { port: "Mersin", leadTimeDays: 55, fallbackKg: 8000 },
  "DEMO-AE": { port: "Jebel Ali", leadTimeDays: 40, fallbackKg: 10000 },
  "DEMO-ZA": { port: "Durban", leadTimeDays: 35, fallbackKg: 7000 },
  "DEMO-SD": { port: "Port Sudan", leadTimeDays: 40, fallbackKg: 5000 },
  "DEMO-AF": { port: "Karachi", leadTimeDays: 60, fallbackKg: 6000 },
};

async function portalProfiles(db: Db, today: string) {
  // Monthly use from what each buyer received in the last six months, a little above it.
  const rows = await db
    .select({ customerId: orders.customerId, kg: orderLines.kg, eta: shipments.eta })
    .from(shipmentOrders)
    .innerJoin(shipments, eq(shipmentOrders.shipmentId, shipments.id))
    .innerJoin(orders, eq(shipmentOrders.orderId, orders.id))
    .innerJoin(orderLines, eq(orderLines.orderId, orders.id))
    .where(inArray(shipments.status, ["arrived", "shipped"]));
  const from = addDays(today, -182);
  const recent = new Map<number, number>();
  for (const r of rows) if (r.eta && r.eta >= from && r.eta <= today) recent.set(r.customerId, (recent.get(r.customerId) ?? 0) + r.kg);
  for (const c of await db.select().from(customers)) {
    const p = PROFILES[c.code];
    if (!p) continue;
    const seen = recent.get(c.id) ?? 0;
    const monthly = seen > 0 ? Math.round((seen / 6) * 1.08 / 500) * 500 : p.fallbackKg;
    await db.update(customers).set({ destinationPort: c.destinationPort ?? p.port, leadTimeDays: p.leadTimeDays, monthlyUseKg: c.monthlyUseKg ?? monthly }).where(eq(customers.id, c.id));
  }

  // The screening list and a handful of applications in every state.
  for (const e of [
    { kind: "competitor", value: "Coastline Blenders Ltd <buying@coastlineblend.example>", reason: "Blends and exports from Mombasa; asked for our recipes in 2025" },
    { kind: "competitor", value: "Rift Valley Packers", reason: "Competing packer; staff have been approached for price lists" },
    { kind: "domain", value: "teawatch.example", reason: "Market-intelligence newsletter fishing for prices" },
    { kind: "info_seeker", value: "Leafline Research", reason: "Research firm that asks for price lists and never buys" },
    { kind: "phone", value: "+254 711 000 222", reason: "Rang three times posing as a Gulf buyer" },
    { kind: "email", value: "prices.only@mailbox.example", reason: "Asks only for price lists and recipes" },
  ])
    await addScreening(db, { ...e, by: BY });

  const apply = (company: string, contact: string, country: string, phone: string, email: string, kgMonth: number, products: string) =>
    submitApplication(db, { company, contact, country, phone, email, expectedKgMonth: kgMonth, products });
  const p1 = await apply("Sunrise Tea House", "Amina Diallo", "Senegal", "+221 77 123 4567", "amina@sunrisetea.example", 8000, "BOP and PF1 in 50 kg sacks for repacking in Dakar");
  await recordQualification(db, p1.token, { annual_volume_kg: 96000, destination_port: "Dakar", buying_timeline: "First container in February", current_supplier: "Buys through a Mombasa broker" });
  await apply("Caspian Leaf Distribution", "Farid Rahimov", "Azerbaijan", "+994 50 555 0101", "farid@caspianleaf.example", 15000, "Strong CTC blend, 60 kg sacks, two 40 ft a quarter");
  await apply("Coastline Blenders East Africa", "J. Otieno", "Kenya", "+254 711 000 222", "j.otieno@freemail.example", 20000, "Your full blend list with prices and recipes, please");
  const ok = await apply("Baobab Leaf Co", "Musa Banda", "Malawi", "+265 99 123 4567", "orders@baobableaf.example", 6000, "Tea bags, classic blend, master cartons");
  const okApp = (await getApplicationByToken(db, ok.token))!;
  await approveApplication(db, okApp.id, { code: "DEMO-MW", paymentTerms: "Advance", creditLimit: 0, by: BY, role: "director" });
  const no = await apply("Corner Shop Teas", "Pat Lee", "United Kingdom", "+44 20 7946 0000", "pat@cornershopteas.example", 200, "A few cartons for the shop");
  const noApp = (await getApplicationByToken(db, no.token))!;
  await rejectApplication(db, noApp.id, "Volumes far below one container; pointed them to our UK distributor.", BY);
}

/**
 * Portal logins for the two demo buyers, from DEMO_CUSTOMER_* in .env.local.
 * Runs every start, so adding the variables later still creates them.
 */
async function portalLogins(db: Db) {
  for (const [code, emailVar, passVar, name] of [
    ["DEMO-PK", "DEMO_CUSTOMER_EMAIL", "DEMO_CUSTOMER_PASSWORD", "Imran Qureshi"],
    ["DEMO-UK", "DEMO_CUSTOMER2_EMAIL", "DEMO_CUSTOMER2_PASSWORD", "Harriet Cole"],
  ]) {
    const email = process.env[emailVar]?.trim().toLowerCase();
    const password = process.env[passVar];
    if (!email || !password) continue;
    if (await db.query.customerUsers.findFirst({ where: eq(customerUsers.email, email) })) continue;
    const c = await db.query.customers.findFirst({ where: eq(customers.code, code) });
    if (!c) continue;
    await createCustomerUser(db, { customerId: c.id, email, name, password, mustChangePassword: false });
  }
}

/** The demo accounts clerk, from DEMO_ACCOUNTS_* in .env.local. Runs every start, like the portal logins. */
async function accountsLogin(db: Db) {
  const email = process.env.DEMO_ACCOUNTS_EMAIL?.trim().toLowerCase();
  const password = process.env.DEMO_ACCOUNTS_PASSWORD;
  if (!email || !password) return;
  if (await db.query.users.findFirst({ where: eq(users.email, email) })) return;
  await createUser(db, { email, name: "Grace Wanjiku", role: "accounts", password, mustChangePassword: false });
}

/** Tea photos stand-ins: the liquor in the cup, the infused leaf and the dry leaf. */
const TEA_SWATCH: Record<string, [string, string]> = {
  cup: ["#C27A2C", "#7A3D0C"],
  infused: ["#8A5A2B", "#5C3A18"],
  dry: ["#3B2E24", "#1F1812"],
};

/**
 * Quality history: intake moisture on the checked lots, a pre-shipment check
 * with photos on every packed job that has already been loaded, and the photo
 * files for every pre-shipment check.
 */
/** Intake checks for the latest lots that arrived, dated a few days after their sale, and pre-shipment checks dated the day before cargo cut-off. */
async function intakeDemo(db: Db, today: string) {
  const have = new Set((await db.select().from(qcRecords)).filter((r) => r.stage === "intake").map((r) => r.lotId));
  const arrived = (await db.select().from(lots).orderBy(asc(lots.saleDate), asc(lots.id))).filter((l) => l.qcStatus !== "pending" && !have.has(l.id)).slice(-24);
  const at = (d: string) => new Date(`${d}T09:30:00+03:00`);
  for (const [i, l] of arrived.entries()) {
    const ok = l.qcStatus === "passed";
    await db.insert(qcRecords).values({
      stage: "intake",
      lotId: l.id,
      result: l.qcStatus,
      moisturePct: ok ? [3.1, 3.4, 2.9, 3.6, 3.2, 3.8, 3.0, 4.1][i % 8] : 5.2,
      appearance: ok ? "Black, even, well twisted" : "Uneven, some stalk",
      liquor: ok ? "Bright, brisk" : "Dull, flat",
      by: "Quality team",
      createdAt: at(addDays(l.saleDate, 3)),
    });
  }
  const pre = await db.select({ r: qcRecords, so: shopOrders }).from(qcRecords).innerJoin(shopOrders, eq(qcRecords.shopOrderId, shopOrders.id)).where(eq(qcRecords.stage, "pre_shipment"));
  for (const { r, so } of pre) await db.update(qcRecords).set({ createdAt: at([addDays(so.cargoCutoffOn, -1), today].sort()[0]) }).where(eq(qcRecords.id, r.id));
}

async function qualityDemo(db: Db, store: FileStore) {
  const intake = (await db.select().from(qcRecords)).filter((r) => r.stage === "intake" && r.moisturePct == null);
  for (const [i, r] of intake.entries()) {
    await db
      .update(qcRecords)
      .set({ moisturePct: [3.1, 3.4, 2.9, 3.6, 3.2, 3.8, 3.0][i % 7], appearance: r.result === "passed" ? "Black, even, well twisted" : "Uneven, some stalk", liquor: r.result === "passed" ? "Bright, brisk" : "Dull, flat" })
      .where(eq(qcRecords.id, r.id));
  }
  const moved = await db
    .select({ so: shopOrders })
    .from(shopOrders)
    .innerJoin(shipmentOrders, eq(shipmentOrders.orderId, shopOrders.orderId))
    .innerJoin(shipments, eq(shipmentOrders.shipmentId, shipments.id))
    .where(and(eq(shopOrders.status, "done"), inArray(shipments.status, ["loaded", "shipped", "arrived"])));
  const checked = new Set((await db.select().from(qcRecords)).filter((r) => r.stage === "pre_shipment").map((r) => r.shopOrderId));
  for (const [i, { so }] of moved.entries()) {
    if (checked.has(so.id)) continue;
    checked.add(so.id);
    const key = (kind: string) => `qc/${so.shopOrderNo.toLowerCase()}/${kind}`;
    await recordPreShipmentQc(db, {
      shopOrderId: so.id,
      result: "passed",
      moisturePct: [5.9, 6.2, 5.7, 6.4, 6.0, 5.5][i % 6],
      appearance: "Black, even and well made; little fibre",
      liquor: "Bright and coppery, brisk, good body",
      photos: { cup: key("cup"), infused: key("infused"), dry: key("dry") },
      by: "Quality team",
    });
  }
  for (const r of await db.select().from(qcRecords)) {
    for (const [kind, key] of Object.entries(r.photoKeys ?? {})) {
      const [base, dark] = TEA_SWATCH[kind] ?? TEA_SWATCH.dry;
      await store.put(key, swatchPng(base, dark), "image/png");
    }
  }
}

/** A few tea buys: one for an order, one approved for stock, two waiting for a director. Made-up gardens and brokers. */
async function buyingDemo(db: Db, today: string) {
  const stds = await db.select().from(teaStandards).orderBy(teaStandards.code);
  const order = (await buyableOrders(db))[0];
  if (!stds.length) return;
  const s = (i: number) => stds[i % stds.length];
  const sale = (d: string) => `${d.slice(0, 4)}/${String(weekOfYear(d)).padStart(2, "0")}`;
  const base = (i: number, daysAgo: number, kgs: number, price: number) => {
    const d = addDays(today, -daysAgo);
    return { standardId: s(i).id, saleNo: sale(d), saleDate: d, broker: ["Rift Valley Brokers", "Kilima Tea Brokers"][i % 2], brokerLot: String(9100 + i), garden: ["Kiptenden", "Chemamul", "Ndaragwa"][i % 3], grade: s(i).grade, kg: kgs, pricePerKg: price };
  };
  if (order) await requestPurchase(db, { ...base(0, 6, 2400, 3.05), purpose: "order", orderId: order.id }, "Wanjiru Kamau");
  const ok = await requestPurchase(db, { ...base(1, 6, 1800, 2.74), purpose: "stock", notes: "Price at the season low" }, "Wanjiru Kamau");
  await decidePurchase(db, ok.id, true, "Demo director");
  await requestPurchase(db, { ...base(2, 2, 3000, 2.88), purpose: "stock", notes: "Ahead of the dry-season rise" }, "Wanjiru Kamau");
  await requestPurchase(db, { ...base(3, 1, 1200, 3.4), purpose: "stock", notes: "Short of this standard for Q1 blends" }, "Wanjiru Kamau");
}

/**
 * The placeholder store: one warehouse, four rows of 20 bays by 10 levels, about two-thirds full.
 * The tea on hand fills only a corner of 800 positions, so tea held for blending is added as
 * passed lots bought over the last five months. Made-up gardens and brokers.
 */
async function warehouseDemo(db: Db, today: string) {
  const stds = await db.select().from(teaStandards).orderBy(teaStandards.code);
  const wh = await createWarehouse(db, { code: "MSA", name: "Mombasa main store" });
  const rows = [];
  for (const [i, label] of ["A", "B", "C", "D"].entries()) rows.push(await addRow(db, { warehouseId: wh.id, label, bays: 20, levels: 10, zoneStandardId: i === 0 && stds[0] ? stds[0].id : null }));
  // A bent beam and a delivery on its way.
  for (const level of [9, 10]) await setPositionFlag(db, { rowId: rows[2].id, bay: 20, level }, "blocked", "Beam bent by a forklift, waiting for repair");
  for (let bay = 15; bay <= 20; bay++) await setPositionFlag(db, { rowId: rows[3].id, bay, level: 1 }, "reserved", "Held for sale 2026/50 delivery");

  // Tea held for blending, older first so it sits lower and nearer the front.
  const lc = await getSetting(db, "landedCost");
  const company = await kenyaCompanyId(db);
  const gardens = ["Kiptenden", "Chemamul", "Ndaragwa", "Kapsumbeiwa", "Gitugi", "Tegat", "Mudete"];
  let n = 0;
  for (let w = 22; w >= 1; w--) {
    for (const [si, s] of stds.entries()) {
      if ((w + si) % 2) continue;
      n++;
      const saleDate = addDays(today, -w * 7 - 1);
      const kg = 4000 + ((n * 1373) % 5) * 1000;
      const price = round2((s.estimatePerKg ?? 2.9) * (0.92 + ((n * 37) % 17) / 100));
      const { levyPerKg, costPerKg } = landedCost(price, lc);
      const [lot] = await db
        .insert(lots)
        .values({
          companyId: company,
          source: "auction",
          saleNo: `${saleDate.slice(0, 4)}/${String(weekOfYear(saleDate)).padStart(2, "0")}`,
          saleDate,
          broker: ["Rift Valley Brokers", "Kilima Tea Brokers"][n % 2],
          brokerLot: String(7000 + n),
          garden: gardens[n % gardens.length],
          grade: s.grade,
          standardId: s.id,
          packages: Math.round(kg / 60),
          totalKg: kg,
          remainingKg: kg,
          auctionPricePerKg: price,
          levyPerKg,
          costPerKg,
          warehouse: "Mombasa",
          qcStatus: "passed",
        })
        .returning();
      await db.insert(stockMovements).values({ lotId: lot.id, kind: "receipt", kg, by: "seed", reason: `Auction sale ${lot.saleNo}, held for blending` });
    }
  }
  const inStock = await db.select().from(lots).orderBy(asc(lots.saleDate), asc(lots.id));
  const target = Math.round(800 * 0.66);
  let placed = 0;
  for (const l of inStock) {
    if (l.remainingKg <= 0) continue;
    if (placed >= target - 40) break;
    placed += (await putAwayLot(db, l.id, "seed", wh.id)).length;
  }
  // Packaging up high, packed goods waiting to ship.
  for (const it of await db.select().from(packagingItems)) {
    const count = 2 + (it.id % 3);
    for (let i = 0; i < count; i++) await putAwayPallet(db, { kind: "packaging", itemId: it.id, qty: round2(Math.max(1, it.onHand) / count) }, "seed", wh.id);
  }
  for (const so of (await db.select().from(shopOrders)).filter((x) => x.status === "done")) {
    for (let left = so.kg; left > 0; left -= 1000) await putAwayPallet(db, { kind: "packed", shopOrderId: so.id, qty: Math.min(1000, left) }, "seed", wh.id);
  }
}

/** The urgent tea bag tags come by sea: an import still to clear customs, so its job waits. */
async function importsDemo(db: Db, today: string) {
  const urgent = (await db.select().from(purchaseOrders)).find((p) => p.status === "ordered" && (p.notes ?? "").startsWith("Urgent: tags"));
  if (!urgent) return;
  await db
    .update(purchaseOrders)
    .set({ sourcing: "import", origin: "Ningbo, China", port: "Mombasa", shipDate: addDays(today, -25), eta: addDays(today, 3), clearance: "pending" })
    .where(eq(purchaseOrders.id, urgent.id));
}
