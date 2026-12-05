import { count, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { bills, blends, customers, lots, packSizes, shopOrders, stockMovements, teaStandards } from "@/db/schema";
import { DEFAULT_LANDED_COST, landedCost } from "@/domain/auction";
import { addDays, monthOf, todayIso } from "@/domain/dates";
import { decideBlend, saveBlend, submitBlend } from "@/services/blends";
import { kenyaCompanyId } from "@/services/company";
import { saveCustomer } from "@/services/customers";
import { approveBill, createInvoice, listBills, payBill, recordPayment, saveBill, setBillEtims, setInvoiceEtims } from "@/services/finance";
import { convertLead, ensureCompliancePeriod, listCompliance, markComplianceDone, saveLead } from "@/services/leads";
import { addLine, allocateOrder, createOrder, issuePi, setStatus } from "@/services/orders";
import { addApplicant, recordMuster, saveEmployee, saveVacancy, setApplicantStage } from "@/services/people";
import { createPo, markPoOrdered, receivePo, savePackagingItem, saveSupplier, setBomLine } from "@/services/procurement";
import { createShopOrders, finishShopOrder, logDowntime, releaseShopOrder, saveMachine, startShopOrder } from "@/services/production";
import { addOrderToShipment, createShipment, markShipped, recordDoc, setShipmentStatus, updateShipment } from "@/services/shipping";
import { GARDENS, seedBasics } from "./basics";
import { EXPORT_DOCS } from "@/domain/finance";
import { recordPreShipmentQc } from "@/services/quality";

const BY = "demo data";

/**
 * The full demo company: every screen has something on it. All names are made
 * up; every date is relative to today, so the demo never goes stale. It runs
 * through the same services the screens use, so the rules (FIFO, PI checks,
 * blockers, levy, eTIMS) shape the data exactly as they would in real use.
 */
export async function seedDemo(db: Db, today = todayIso()) {
  const [{ n }] = await db.select({ n: count() }).from(customers);
  if (n > 0) return { skipped: true };
  const T = (days: number) => addDays(today, days);
  await seedBasics(db, today);
  const companyId = await kenyaCompanyId(db);

  /* ---------- auction stock: a sixth standard and four more sales ---------- */
  const [bop] = await db.insert(teaStandards).values({ code: "STD-BOP", name: "BOP golden", grade: "BOP", estimatePerKg: 3.3 }).returning();
  const stds = await db.select().from(teaStandards);
  const std = (code: string) => stds.find((s) => s.code === code)!;
  const price: Record<string, number> = { "STD-BP1": 2.9, "STD-PF1": 3.1, "STD-PD": 2.6, "STD-D1": 2.4, "STD-FNGS": 2.2, "STD-BOP": 3.3 };
  const sales: { saleNo: string; day: number; lots: [string, number, string?][] }[] = [
    { saleNo: "2026/34", day: -102, lots: [["STD-BP1", 3000], ["STD-PF1", 2800], ["STD-PD", 3000], ["STD-BOP", 2400], ["STD-D1", 1800], ["STD-FNGS", 2200], ["STD-BP1", 2600]] },
    { saleNo: "2026/37", day: -81, lots: [["STD-BP1", 3200], ["STD-PF1", 2600], ["STD-PD", 2800], ["STD-BOP", 2600], ["STD-D1", 2000], ["STD-PF1", 2400], ["STD-PD", 2200], ["STD-FNGS", 2000]] },
    { saleNo: "2026/46", day: -18, lots: [["STD-BP1", 2800], ["STD-PF1", 2600], ["STD-PD", 2400], ["STD-BOP", 2200], ["STD-D1", 2100, "failed"], ["STD-FNGS", 2600], ["STD-BP1", 2500], ["STD-PF1", 2300]] },
    { saleNo: "2026/48", day: -4, lots: [["STD-BP1", 2900], ["STD-PF1", 2700, "pending"], ["STD-PD", 2600], ["STD-BOP", 2500, "pending"], ["STD-D1", 2200, "pending"], ["STD-FNGS", 2400], ["STD-BOP", 2000, "pending"]] },
  ];
  const brokers = ["Broker A", "Broker B", "Broker C"];
  let lotNo = 2000;
  for (const s of sales) {
    for (const [i, [code, kg, qc]] of s.lots.entries()) {
      lotNo += 7;
      const p = Math.round((price[code] + (((lotNo * 37) % 21) - 10) / 100) * 100) / 100;
      const { levyPerKg, costPerKg } = landedCost(p, DEFAULT_LANDED_COST);
      const [lot] = await db
        .insert(lots)
        .values({
          companyId,
          saleNo: s.saleNo,
          saleDate: T(s.day),
          broker: brokers[i % 3],
          brokerLot: String(lotNo),
          garden: GARDENS[lotNo % GARDENS.length],
          grade: std(code).grade,
          standardId: std(code).id,
          packages: Math.round(kg / 60),
          totalKg: kg,
          remainingKg: kg,
          auctionPricePerKg: p,
          levyPerKg,
          costPerKg,
          warehouse: i % 4 === 3 ? "Nairobi EPZ" : "Mombasa",
          qcStatus: qc ?? "passed",
        })
        .returning();
      await db.insert(stockMovements).values({ lotId: lot.id, kind: "receipt", kg, by: BY, reason: `Auction sale ${s.saleNo}` });
    }
  }

  /* ---------- blends: three bulk and two tea bag approved, one draft ---------- */
  const approve = async (input: Parameters<typeof saveBlend>[1]) => {
    const id = await saveBlend(db, input);
    await submitBlend(db, id);
    await decideBlend(db, id, true, "Head taster", "Approved against the reference sample");
    return id;
  };
  await approve({
    code: "EK-BOP-GOLD",
    name: "Golden BOP bulk",
    productType: "bulk",
    components: [
      { standardId: bop.id, percent: 50 },
      { standardId: std("STD-PF1").id, percent: 30 },
      { standardId: std("STD-BP1").id, percent: 20 },
    ],
  });
  await approve({
    code: "EK-PD-ECON",
    name: "Economy strong bulk",
    productType: "bulk",
    components: [
      { standardId: std("STD-PD").id, percent: 60 },
      { standardId: std("STD-D1").id, percent: 40 },
    ],
  });
  await approve({
    code: "EK-TB-BREAKFAST",
    name: "Breakfast tea bag blend",
    productType: "teabag",
    components: [
      { standardId: std("STD-FNGS").id, percent: 50 },
      { standardId: std("STD-D1").id, percent: 30 },
      { standardId: std("STD-PD").id, percent: 20 },
    ],
  });
  const blendId = async (code: string) => (await db.query.blends.findFirst({ where: eq(blends.code, code) }))!.id;
  const packId = async (code: string) => (await db.query.packSizes.findFirst({ where: eq(packSizes.code, code) }))!.id;

  /* ---------- customers: the four basics, two won leads and two more ---------- */
  const cust = async (code: string) => (await db.query.customers.findFirst({ where: eq(customers.code, code) }))!;
  const leadIds: Record<string, number> = {};
  const leadRows: Parameters<typeof saveLead>[1][] = [
    { company: "Anatolia Tea House", contact: "Selin K.", country: "Turkey", source: "trade_fair", stage: "quoted", owner: "Sales", estKgMonth: 8000, estValue: 30000, nextStep: "Convert to customer", nextOn: T(-30) },
    { company: "Gulf Leaf Trading", contact: "Omar H.", country: "United Arab Emirates", source: "website", stage: "quoted", owner: "Sales", estKgMonth: 3000, estValue: 21000, nextStep: "Convert to customer", nextOn: T(-20) },
    { company: "Kalahari Brew Co", contact: "Thandi M.", country: "South Africa", source: "trade_fair", stage: "sampling", owner: "Sales", estKgMonth: 6000, estValue: 24000, nextStep: "Chase sample feedback", nextOn: T(-1) },
    { company: "Baltic Cup Ltd", contact: "Jonas P.", country: "Poland", source: "website", stage: "contacted", owner: "Sales", estKgMonth: 4000, estValue: 17000, nextStep: "Send price list", nextOn: T(2) },
    { company: "Punjab Chai Distributors", contact: "Bilal R.", country: "Pakistan", source: "referral", stage: "quoted", owner: "Director", estKgMonth: 20000, estValue: 72000, nextStep: "Follow up on the quote", nextOn: T(0) },
    { company: "Red Sea Blenders", contact: "Mona A.", country: "Egypt", source: "voice_agent", stage: "new", owner: "Sales", estKgMonth: 10000, estValue: 36000, nextStep: "First call", nextOn: T(1) },
    { company: "Lagoon Foods", contact: "Kofi B.", country: "Ghana", source: "trade_fair", stage: "new", owner: "Sales", estKgMonth: 2500, estValue: 11000, nextStep: "Qualify volume", nextOn: T(4) },
    { company: "Steppe Tea Group", contact: "Aigerim S.", country: "Kazakhstan", source: "website", stage: "sampling", owner: "Sales", estKgMonth: 12000, estValue: 45000, nextStep: "Courier samples", nextOn: T(3) },
    { company: "Harbour Brands", contact: "Ella W.", country: "Ireland", source: "referral", stage: "contacted", owner: "Director", estKgMonth: 1500, estValue: 13000, nextStep: "Call about tea bag private label", nextOn: T(6) },
    { company: "Oasis Hospitality", contact: "Yusuf D.", country: "Oman", source: "voice_agent", stage: "lost", owner: "Sales", estKgMonth: 800, estValue: 5000, nextStep: "Lost on price", nextOn: null },
    { company: "Atlas Souk Traders", contact: "Karim Z.", country: "Morocco", source: "trade_fair", stage: "quoted", owner: "Sales", estKgMonth: 7000, estValue: 27000, nextStep: "Revise quote for green tea mix", nextOn: T(-3) },
    { company: "Cedar Valley Imports", contact: "Rami F.", country: "Lebanon", source: "website", stage: "new", owner: "Sales", estKgMonth: 3500, estValue: 14000, nextStep: "Reply to web enquiry", nextOn: T(0) },
  ];
  for (const l of leadRows) leadIds[l.company] = await saveLead(db, l);
  const anatolia = await convertLead(db, leadIds["Anatolia Tea House"], { code: "DEMO-TR", paymentTerms: "CAD", creditLimit: 120000 });
  const gulf = await convertLead(db, leadIds["Gulf Leaf Trading"], { code: "DEMO-AE", paymentTerms: "LC 30", creditLimit: 80000 });
  await saveCustomer(db, { code: "DEMO-AF", name: "Hindu Kush Traders", country: "Afghanistan", currency: "USD", paymentTerms: "LC 30", creditLimit: 90000 });
  await saveCustomer(db, { code: "DEMO-ZA", name: "Highveld Brands", country: "South Africa", currency: "USD", paymentTerms: "CAD 30", creditLimit: 60000 });
  const indus = await cust("DEMO-PK");
  const nile = await cust("DEMO-EG");
  const thames = await cust("DEMO-UK");
  const sahel = await cust("DEMO-SD");
  // Real balances come from invoices below; start from zero.
  await db.update(customers).set({ outstanding: 0, overdue: 0 });

  /* ---------- suppliers, packaging, bills of materials ---------- */
  const sup = async (v: Parameters<typeof saveSupplier>[1]) => {
    await saveSupplier(db, v);
    return (await db.query.suppliers.findFirst({ where: (s, { eq: e }) => e(s.code, v.code) }))!.id;
  };
  const sacks = await sup({ code: "SUP-SACK", name: "Rift Paper Sacks Ltd", kind: "packaging", kraPin: "P051234567A", etimsStatus: "registered", contact: "Accounts", phone: "+254 700 000101" });
  const tbm = await sup({ code: "SUP-TBMAT", name: "Highland Filter Materials", kind: "packaging", kraPin: "P051234568B", etimsStatus: "registered", contact: "Sales desk", phone: "+254 700 000102" });
  const cartons = await sup({ code: "SUP-CTN", name: "Coastline Cartons", kind: "packaging", kraPin: "P051234569C", etimsStatus: "pending", phone: "+254 700 000103" });
  const fwdA = await sup({ code: "FWD-A", name: "Kilindini Freight Forwarders", kind: "forwarder", kraPin: "P051234570D", etimsStatus: "registered", phone: "+254 700 000104" });
  const fwdB = await sup({ code: "FWD-B", name: "Savannah Logistics", kind: "forwarder", kraPin: "P051234571E", etimsStatus: "registered", phone: "+254 700 000105" });
  const truck = await sup({ code: "TRN-1", name: "Mombasa Road Hauliers", kind: "transport", etimsStatus: "not_registered", phone: "+254 700 000106" });
  const power = await sup({ code: "UTL-1", name: "Kenya Power (demo)", kind: "other", etimsStatus: "registered" });
  const guard = await sup({ code: "SEC-1", name: "Watchtower Security", kind: "other", etimsStatus: "registered" });
  for (const [i, b] of ["Broker A", "Broker B", "Broker C"].entries()) {
    await sup({ code: `BRK-${"ABC"[i]}`, name: `${b} (auction broker)`, kind: "broker", etimsStatus: "registered" });
  }

  const item = async (v: Parameters<typeof savePackagingItem>[1]) => {
    await savePackagingItem(db, v);
    return (await db.query.packagingItems.findFirst({ where: (p, { eq: e }) => e(p.code, v.code) }))!.id;
  };
  const sack25 = await item({ code: "PK-SACK25", name: "Paper sack 25 kg, 3-ply", kind: "sack", unit: "pcs", onHand: 1800, reorderLevel: 500, unitCost: 95, supplierId: sacks });
  const sack50 = await item({ code: "PK-SACK50", name: "Paper sack 50 kg, 4-ply", kind: "sack", unit: "pcs", onHand: 2600, reorderLevel: 800, unitCost: 140, supplierId: sacks });
  const sack60 = await item({ code: "PK-SACK60", name: "Paper sack 60 kg, 4-ply", kind: "sack", unit: "pcs", onHand: 1300, reorderLevel: 600, unitCost: 155, supplierId: sacks });
  const sack65 = await item({ code: "PK-SACK65", name: "Paper sack 65 kg, 4-ply", kind: "sack", unit: "pcs", onHand: 400, reorderLevel: 300, unitCost: 165, supplierId: sacks });
  const filter = await item({ code: "PK-FILTER", name: "Heat-seal filter paper", kind: "filter_paper", unit: "kg", onHand: 2400, reorderLevel: 600, unitCost: 1450, supplierId: tbm });
  const string = await item({ code: "PK-STRING", name: "Cotton string", kind: "string", unit: "m", onHand: 520000, reorderLevel: 150000, unitCost: 0.4, supplierId: tbm });
  const tags = await item({ code: "PK-TAG", name: "Printed tags", kind: "tag", unit: "pcs", onHand: 1400000, reorderLevel: 500000, unitCost: 0.12, supplierId: tbm });
  const envelopes = await item({ code: "PK-ENV", name: "Foil envelopes", kind: "envelope", unit: "pcs", onHand: 2100000, reorderLevel: 600000, unitCost: 0.35, supplierId: tbm });
  const inner = await item({ code: "PK-BOX100", name: "Box of 100 bags", kind: "inner_carton", unit: "pcs", onHand: 21000, reorderLevel: 6000, unitCost: 24, supplierId: cartons });
  const master = await item({ code: "PK-MASTER", name: "Master carton, 24 boxes", kind: "master_carton", unit: "pcs", onHand: 900, reorderLevel: 300, unitCost: 85, supplierId: cartons });
  const film = await item({ code: "PK-FILM", name: "Overwrap film", kind: "overwrap_film", unit: "kg", onHand: 140, reorderLevel: 60, unitCost: 620, supplierId: cartons });

  for (const [pack, sack] of [["SACK-25", sack25], ["SACK-50", sack50], ["SACK-60", sack60], ["SACK-65", sack65]] as const) {
    await setBomLine(db, await packId(pack), sack, 1);
  }
  const tb = await packId("TB-100x2G");
  // One carton: 24 boxes of 100 bags.
  for (const [it, q] of [[filter, 1.5], [string, 360], [tags, 2400], [envelopes, 2400], [inner, 24], [master, 1], [film, 0.05]] as const) {
    await setBomLine(db, tb, it, q);
  }

  /* ---------- machines and downtime ---------- */
  await saveMachine(db, { code: "BLD-1", name: "Blender 1", workCentre: "bulk_blending", rateUnit: "kg_h", ratedSpeed: 400, crewSize: 5 });
  await saveMachine(db, { code: "BLD-2", name: "Blender 2", workCentre: "bulk_blending", rateUnit: "kg_h", ratedSpeed: 300, crewSize: 4 });
  await saveMachine(db, { code: "TBM-1", name: "Tea bag machine 1", workCentre: "tea_bagging", rateUnit: "bags_min", ratedSpeed: 250, bagGrams: 2, crewSize: 3 });
  await saveMachine(db, { code: "TBM-2", name: "Tea bag machine 2", workCentre: "tea_bagging", rateUnit: "bags_min", ratedSpeed: 300, bagGrams: 2, crewSize: 3 });
  const machineId = async (code: string) => (await db.query.machines.findFirst({ where: (m, { eq: e }) => e(m.code, code) }))!.id;

  /* ---------- shipments ---------- */
  const shp1 = await createShipment(db, { containerSize: "20", forwarderId: fwdA, destination: "Felixstowe", cutoffOn: T(-42), etd: T(-40), eta: T(-8), vessel: "MSC Demo Aurora" });
  const shp2 = await createShipment(db, { containerSize: "40", forwarderId: fwdB, destination: "Karachi", cutoffOn: T(-14), etd: T(-12), eta: T(6), vessel: "Maersk Demo Kilimanjaro" });
  const shp3 = await createShipment(db, { containerSize: "20", forwarderId: fwdA, destination: "Alexandria", cutoffOn: T(2), etd: T(4), eta: T(19), vessel: "CMA CGM Demo Lamu" });
  const shp4 = await createShipment(db, { containerSize: "40", forwarderId: fwdB, destination: "Karachi", cutoffOn: T(9), etd: T(11), eta: T(24), vessel: "ONE Demo Tsavo" });
  const shp5 = await createShipment(db, { containerSize: "20", forwarderId: fwdA, destination: "Felixstowe", cutoffOn: T(18), etd: T(20) });

  /* ---------- orders: every stage of the flow ---------- */
  const make = async (customerId: number, lines: [string, string, number, number][], opts: { shipBy?: number; incoterm?: "FOB" | "CIF" | "CFR"; destination?: string } = {}) => {
    const o = await createOrder(db, {
      companyId,
      customerId,
      incoterm: opts.incoterm ?? "FOB",
      destination: opts.destination,
      shipBy: opts.shipBy !== undefined ? T(opts.shipBy) : undefined,
      requiredDelivery: T((opts.shipBy ?? 21) + 28),
      coordinator: "Logistics desk",
      by: BY,
    });
    for (const [blend, pack, units, p] of lines) {
      await addLine(db, { orderId: o.id, blendId: await blendId(blend), packSizeId: await packId(pack), units, pricePerKg: p, by: BY });
    }
    return o.id;
  };
  const pi = (id: number) => issuePi(db, { orderId: id, by: BY, canOverride: true, overrideReason: "Demo data: approved by a director" });
  const toAllocated = async (id: number) => {
    await pi(id);
    await allocateOrder(db, id, BY);
  };
  const shopIds = async (orderId: number) => (await db.select().from(shopOrders).where(eq(shopOrders.orderId, orderId))).map((s) => s.id);
  const run = async (orderId: number) => {
    await createShopOrders(db, orderId, BY, today);
    for (const id of await shopIds(orderId)) {
      await releaseShopOrder(db, id, BY, today);
      await startShopOrder(db, id, BY, today);
    }
  };
  const finish = async (orderId: number) => {
    await run(orderId);
    for (const id of await shopIds(orderId)) {
      const s = (await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, id) }))!;
      await finishShopOrder(db, id, Math.round(s.kg * 0.993), BY, today);
    }
  };
  // The quality team's pre-shipment check on each packed job, with photo keys the extras step fills in.
  let reading = 0;
  const cleared = async (orderId: number) => {
    for (const id of await shopIds(orderId)) {
      const s = (await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, id) }))!;
      const key = (kind: string) => `qc/${s.shopOrderNo.toLowerCase()}/${kind}`;
      await recordPreShipmentQc(db, {
        shopOrderId: id,
        result: "passed",
        moisturePct: [5.8, 6.1, 5.6, 6.4, 6.0][reading++ % 5],
        appearance: "Black, even and well made; little fibre",
        liquor: "Bright and coppery, brisk, good body",
        photos: { cup: key("cup"), infused: key("infused"), dry: key("dry") },
        by: "Quality team",
      });
    }
  };
  const docs = async (shipmentId: number, skip: string[] = [], on = today) => {
    for (const d of EXPORT_DOCS) if (!skip.includes(d.code)) await recordDoc(db, shipmentId, d.code, `${d.code.slice(0, 3).toUpperCase()}-${shipmentId}${d.code.length}`, BY, on);
  };

  // Closed: shipped five weeks ago, arrived, paid.
  const o15 = await make(thames.id, [["EK-BOP-GOLD", "SACK-50", 80, 4.35]], { shipBy: -42, destination: "Felixstowe" });
  await toAllocated(o15);
  await addOrderToShipment(db, shp1.id, o15, BY);
  await finish(o15);
  await cleared(o15);
  await updateShipment(db, shp1.id, { containerNo: "MSDU 104221-7", blNo: "BL-DEMO-0411" });
  await setShipmentStatus(db, shp1.id, "booked");
  await setShipmentStatus(db, shp1.id, "loaded", T(-41));
  await docs(shp1.id, [], T(-41));
  const [inv15] = await markShipped(db, shp1.id, BY, T(-40));
  await setShipmentStatus(db, shp1.id, "arrived");
  await setStatus(db, o15, "closed", BY);

  // Shipped: in transit to Karachi.
  const o13 = await make(indus.id, [["EK-STRONG", "SACK-60", 150, 3.95]], { shipBy: -14, destination: "Karachi" });
  const o14 = await make(nile.id, [["EK-PD-ECON", "SACK-50", 120, 3.45]], { shipBy: -14, destination: "Karachi" });
  for (const o of [o13, o14]) {
    await toAllocated(o);
    await addOrderToShipment(db, shp2.id, o, BY);
    await finish(o);
    await cleared(o);
  }
  await updateShipment(db, shp2.id, { containerNo: "MRKU 558190-3", blNo: "BL-DEMO-0587" });
  await setShipmentStatus(db, shp2.id, "booked");
  await setShipmentStatus(db, shp2.id, "loaded", T(-13));
  await docs(shp2.id, [], T(-13));
  const [inv13, inv14] = await markShipped(db, shp2.id, BY, T(-12));

  // Packed and loaded, waiting on the KEPHIS certificate.
  const o11 = await make(nile.id, [["EK-STRONG", "SACK-60", 84, 4.05]], { shipBy: 2, destination: "Alexandria" });
  const o12 = await make(anatolia.id, [["EK-TB-CLASSIC", "TB-100x2G", 200, 6.6]], { shipBy: 2, destination: "Alexandria", incoterm: "CFR" });
  for (const o of [o11, o12]) {
    await toAllocated(o);
    await addOrderToShipment(db, shp3.id, o, BY);
    await finish(o);
    await cleared(o);
  }
  await updateShipment(db, shp3.id, { containerNo: "CMAU 220877-1" });
  await setShipmentStatus(db, shp3.id, "booked");
  await setShipmentStatus(db, shp3.id, "loaded", today);
  await docs(shp3.id, ["phytosanitary"]);

  // In production: one bulk order running for the Karachi box, one tea bag order running late.
  const o9 = await make(indus.id, [["EK-STRONG", "SACK-60", 100, 3.98]], { shipBy: 9, destination: "Karachi" });
  await toAllocated(o9);
  await addOrderToShipment(db, shp4.id, o9, BY);
  await run(o9);
  const o10 = await make(gulf.id, [["EK-TB-BREAKFAST", "TB-100x2G", 250, 6.9]], { shipBy: 3, destination: "Jebel Ali" });
  await toAllocated(o10);
  await run(o10);

  // Allocated and planned: two on the booked Karachi box, one tea bag order short of tags.
  const o6 = await make(indus.id, [["EK-STRONG", "SACK-60", 90, 3.98]], { shipBy: 9, destination: "Karachi" });
  const o7 = await make(anatolia.id, [["EK-BOP-GOLD", "SACK-50", 80, 4.4]], { shipBy: 9, destination: "Mersin" });
  for (const o of [o6, o7]) {
    await toAllocated(o);
    await addOrderToShipment(db, shp4.id, o, BY);
    await createShopOrders(db, o, BY, today);
  }
  await setShipmentStatus(db, shp4.id, "booked");
  const o8 = await make(thames.id, [["EK-TB-CLASSIC", "TB-100x2G", 300, 6.75]], { shipBy: 18, destination: "Felixstowe", incoterm: "CIF" });
  await toAllocated(o8);
  await addOrderToShipment(db, shp5.id, o8, BY);
  await createShopOrders(db, o8, BY, today);

  // PI issued, waiting for confirmation of payment terms.
  const o4 = await make(indus.id, [["EK-STRONG", "SACK-60", 100, 4.0]], { shipBy: 30, destination: "Karachi" });
  const o5 = await make(nile.id, [["EK-PD-ECON", "SACK-50", 100, 3.5]], { shipBy: 26, destination: "Alexandria" });
  await pi(o4);
  await pi(o5);
  // Confirmed, but the customer is on credit hold, so the PI waits.
  const o3 = await make(sahel.id, [["EK-PD-ECON", "SACK-50", 120, 3.4]], { shipBy: 35, destination: "Port Sudan" });
  await setStatus(db, o3, "confirmed", BY);
  // Fresh enquiries.
  await make(thames.id, [["EK-BOP-GOLD", "SACK-50", 40, 4.45]], { shipBy: 40, destination: "Felixstowe" });
  await make(gulf.id, [["EK-TB-BREAKFAST", "TB-100x2G", 200, 6.85]], { shipBy: 45, destination: "Jebel Ali" });

  /* ---------- downtime: a breakdown today, a service and a changeover ahead ---------- */
  await logDowntime(db, { machineId: await machineId("TBM-2"), startsOn: T(0), endsOn: T(2), hoursPerDay: 20.5, reason: "breakdown", notes: "Heat-seal jaw failed; spare part due from Nairobi", by: "Production supervisor" }, today);
  await logDowntime(db, { machineId: await machineId("BLD-2"), startsOn: T(5), hoursPerDay: 8, reason: "service", notes: "Quarterly service", by: "Production supervisor" }, today);
  await logDowntime(db, { machineId: await machineId("TBM-1"), startsOn: T(3), hoursPerDay: 3, reason: "changeover", notes: "Tag print change", by: "Production supervisor" }, today);
  await logDowntime(db, { machineId: await machineId("BLD-1"), startsOn: T(-6), hoursPerDay: 4, reason: "cleaning", notes: "Deep clean after PD run", by: "Production supervisor" }, today);

  /* ---------- invoices and payments ---------- */
  await recordPayment(db, { invoiceId: inv15.id, amount: inv15.amount, method: "bank", ref: "SWIFT-DEMO-2231", paidOn: T(-6), by: BY });
  await recordPayment(db, { invoiceId: inv13.id, amount: Math.round(inv13.amount * 0.6), method: "bank", ref: "SWIFT-DEMO-2310", paidOn: T(-3), by: BY });
  await setInvoiceEtims(db, inv15.id, "KRA-ETIMS-DEMO-00915");
  await setInvoiceEtims(db, inv13.id, "KRA-ETIMS-DEMO-01013");
  await setInvoiceEtims(db, inv14.id, "KRA-ETIMS-DEMO-01014");
  const old1 = await createInvoice(db, { customerId: nile.id, issuedOn: T(-95), amount: 48000, etimsRef: "KRA-ETIMS-DEMO-00702" });
  const old2 = await createInvoice(db, { customerId: indus.id, issuedOn: T(-130), amount: 22000, etimsRef: "KRA-ETIMS-DEMO-00611" });
  await recordPayment(db, { invoiceId: old2.id, amount: 9000, method: "bank", ref: "SWIFT-DEMO-1984", paidOn: T(-60), by: BY });
  const af = await cust("DEMO-AF");
  await createInvoice(db, { customerId: af.id, issuedOn: T(-100), amount: 15500, etimsRef: "KRA-ETIMS-DEMO-00655" });
  const tr = await createInvoice(db, { customerId: anatolia.id, issuedOn: T(-10), amount: 12400 });
  await recordPayment(db, { invoiceId: tr.id, amount: 12400, method: "bank", ref: "SWIFT-DEMO-2299", paidOn: T(-2), by: BY });
  await createInvoice(db, { customerId: gulf.id, issuedOn: T(-8), amount: 9600 });
  void old1;

  /* ---------- purchase orders and supplier bills ---------- */
  const po1 = await createPo(db, { supplierId: sacks, expectedOn: T(-20), lines: [{ itemId: sack50, qty: 1200, unitCost: 140 }, { itemId: sack60, qty: 800, unitCost: 155 }], by: BY });
  await markPoOrdered(db, po1.id, T(-30));
  await receivePo(db, po1.id, T(-20), { photoFor: (l) => `demo/po-${po1.id}/line-${l}`, by: "Store clerk" });
  const po2 = await createPo(db, { supplierId: tbm, expectedOn: T(6), notes: "Urgent: tags for the Felixstowe tea bag order", lines: [{ itemId: tags, qty: 1000000, unitCost: 0.12 }, { itemId: envelopes, qty: 500000, unitCost: 0.35 }], by: BY });
  await markPoOrdered(db, po2.id, T(-3));
  await createPo(db, { supplierId: tbm, expectedOn: T(14), lines: [{ itemId: filter, qty: 800, unitCost: 1450 }, { itemId: string, qty: 300000, unitCost: 0.4 }], by: BY });
  const po4 = await createPo(db, { supplierId: cartons, expectedOn: T(-8), lines: [{ itemId: inner, qty: 8000, unitCost: 24 }, { itemId: master, qty: 400, unitCost: 85 }], by: BY });
  await markPoOrdered(db, po4.id, T(-15));
  await receivePo(db, po4.id, T(-8), { photoFor: (l) => `demo/po-${po4.id}/line-${l}`, by: "Store clerk" });
  const drafts = await listBills(db, { unpaidOnly: true });
  const sackBill = drafts.find((b) => b.bill.poId === po1.id)!;
  await db.update(bills).set({ dueOn: T(10) }).where(eq(bills.id, sackBill.bill.id));
  await setBillEtims(db, sackBill.bill.id, "KRA-ETIMS-SUP-88120");
  await approveBill(db, sackBill.bill.id, "Finance manager");

  const freight = await saveBill(db, { billNo: "KFF-7781", supplierId: fwdB, kind: "freight", issuedOn: T(-12), dueOn: T(3), currency: "USD", amount: 2850, etimsNo: "KRA-ETIMS-SUP-77810" });
  await approveBill(db, freight, "Finance manager");
  await saveBill(db, { billNo: "MRH-0442", supplierId: truck, kind: "transport", issuedOn: T(-9), dueOn: T(5), currency: "KES", amount: 185000 });
  const kplc = await saveBill(db, { billNo: "KPLC-1125", supplierId: power, kind: "utilities", issuedOn: T(-4), dueOn: T(6), currency: "KES", amount: 420000, etimsNo: "KRA-ETIMS-SUP-11250" });
  await approveBill(db, kplc, "Finance manager");
  const sec = await saveBill(db, { billNo: "WTS-311", supplierId: guard, kind: "other", issuedOn: T(-25), dueOn: T(-10), currency: "KES", amount: 90000, etimsNo: "KRA-ETIMS-SUP-03110" });
  await approveBill(db, sec, "Finance manager");
  await payBill(db, sec);
  await saveBill(db, { billNo: "SAV-2290", supplierId: fwdA, kind: "freight", issuedOn: T(-1), dueOn: T(20), currency: "USD", amount: 1980 });

  /* ---------- people: 25 staff, two weeks of casual muster ---------- */
  const staff: Omit<Parameters<typeof saveEmployee>[1], "startedOn">[] = [
    { staffNo: "EK-001", name: "Grace Wanjiru", kind: "permanent", department: "Admin", jobTitle: "General manager", payBasis: "monthly", rate: 480000, payMethod: "bank" },
    { staffNo: "EK-002", name: "Peter Otieno", kind: "permanent", department: "Finance", jobTitle: "Finance manager", payBasis: "monthly", rate: 320000, payMethod: "bank" },
    { staffNo: "EK-003", name: "Faith Chebet", kind: "permanent", department: "Finance", jobTitle: "Accountant", payBasis: "monthly", rate: 140000, payMethod: "bank" },
    { staffNo: "EK-004", name: "Samuel Kiprono", kind: "permanent", department: "Quality", jobTitle: "Head taster", payBasis: "monthly", rate: 260000, payMethod: "bank" },
    { staffNo: "EK-005", name: "Lucy Achieng", kind: "permanent", department: "Warehouse", jobTitle: "Warehouse supervisor", payBasis: "monthly", rate: 95000, payMethod: "bank" },
    { staffNo: "EK-006", name: "David Mwangi", kind: "permanent", department: "Production", jobTitle: "Production supervisor", payBasis: "monthly", rate: 120000, payMethod: "bank" },
    { staffNo: "EK-007", name: "Aisha Hassan", kind: "permanent", department: "Sales", jobTitle: "Export sales executive", payBasis: "monthly", rate: 150000, payMethod: "bank" },
    { staffNo: "EK-008", name: "John Kamau", kind: "permanent", department: "Logistics", jobTitle: "Shipping coordinator", payBasis: "monthly", rate: 110000, payMethod: "bank" },
    { staffNo: "EK-009", name: "Brian Ouma", kind: "contract", department: "Production", jobTitle: "Machine operator", payBasis: "monthly", rate: 55000, payMethod: "mpesa" },
    { staffNo: "EK-010", name: "Mercy Njeri", kind: "contract", department: "Production", jobTitle: "Machine operator", payBasis: "monthly", rate: 55000, payMethod: "mpesa" },
    { staffNo: "EK-011", name: "Kevin Mutua", kind: "contract", department: "Production", jobTitle: "Maintenance technician", payBasis: "monthly", rate: 70000, payMethod: "bank" },
    { staffNo: "EK-012", name: "Ruth Wairimu", kind: "contract", department: "Warehouse", jobTitle: "Forklift driver", payBasis: "monthly", rate: 48000, payMethod: "mpesa" },
    { staffNo: "EK-013", name: "Hassan Abdi", kind: "contract", department: "Logistics", jobTitle: "Driver", payBasis: "monthly", rate: 45000, payMethod: "mpesa" },
  ];
  const casualNames = ["Joyce Atieno", "Daniel Kiplagat", "Esther Moraa", "Michael Odhiambo", "Ann Wambui", "Joseph Kibet", "Caroline Akinyi", "Stephen Mwiti", "Purity Jeptoo", "Collins Barasa", "Nancy Kerubo", "Tom Wekesa"];
  casualNames.forEach((name, i) =>
    staff.push({ staffNo: `EK-C${String(i + 1).padStart(2, "0")}`, name, kind: "casual", department: i < 9 ? "Production" : "Warehouse", jobTitle: i < 9 ? "Packer" : "Loader", payBasis: "daily", rate: 700 + (i % 3) * 50, payMethod: "mpesa" }),
  );
  const empIds: number[] = [];
  for (const [i, e] of staff.entries()) empIds.push(await saveEmployee(db, { ...e, startedOn: T(-900 + i * 37) }));
  const casualIds = empIds.slice(13);

  const done = await db.select().from(shopOrders);
  const running = done.filter((s) => s.status === "running");
  const finished = done.filter((s) => s.status === "done");
  for (let d = -13; d <= 0; d++) {
    const day = T(d);
    if (new Date(`${day}T00:00:00Z`).getUTCDay() === 0) continue; // Sundays off
    const pool = d >= -3 ? running : finished;
    const so = pool.length ? pool[(d + 13) % pool.length] : null;
    const present = casualIds.filter((_, i) => (i + d) % 6 !== 0); // a couple absent each day
    await recordMuster(db, { workDate: day, shift: "day", employeeIds: present.slice(0, 8), shopOrderId: so?.id ?? null, by: "Production supervisor" });
    if (d >= -6) await recordMuster(db, { workDate: day, shift: "night", employeeIds: present.slice(8), shopOrderId: so?.id ?? null, by: "Production supervisor" });
  }

  const v1 = await saveVacancy(db, { title: "Maintenance technician (tea bag lines)", department: "Production", openedOn: T(-21) });
  const v2 = await saveVacancy(db, { title: "Export documentation officer", department: "Logistics", openedOn: T(-9) });
  for (const [v, name, phone] of [[v1, "Isaac Langat", "+254 711 000201"], [v1, "Rose Nyambura", "+254 711 000202"], [v1, "Victor Ochieng", "+254 711 000203"], [v2, "Halima Yusuf", "+254 711 000204"], [v2, "George Muriuki", "+254 711 000205"]] as const) {
    await addApplicant(db, { vacancyId: v, name, phone });
  }
  const apps = await db.query.applicants.findMany();
  await setApplicantStage(db, apps[0].id, "interview");
  await setApplicantStage(db, apps[1].id, "screened");
  await setApplicantStage(db, apps[2].id, "rejected");
  await setApplicantStage(db, apps[3].id, "screened");

  /* ---------- compliance: last two months' checklists ---------- */
  const prev2 = monthOf(addDays(`${monthOf(today)}-01`, -40));
  const prev1 = monthOf(addDays(`${monthOf(today)}-01`, -1));
  await ensureCompliancePeriod(db, prev2);
  await ensureCompliancePeriod(db, prev1);
  await ensureCompliancePeriod(db, monthOf(today));
  for (const c of await listCompliance(db, "2000-01-01", today)) {
    if (c.code === "epza_return" && c.period === prev2) continue; // one left overdue
    await markComplianceDone(db, c.id, "Finance manager", `REF-${c.code.toUpperCase()}-${c.period}`, c.dueOn);
  }

  return { skipped: false };
}
