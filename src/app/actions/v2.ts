"use server";
import { getDb } from "@/db/client";
import { parsePayrollRates } from "@/domain/payroll";
import { parseLicences } from "@/domain/compliance";
import { getSetting, setSetting } from "@/services/settings";
import { requireUser } from "@/lib/auth";
import { addDays, todayIso } from "@/domain/dates";
import {
  approveBill,
  payBill,
  recordPayment,
  saveBill,
  setBillEtims,
  setInvoiceEtims,
} from "@/services/finance";
import { convertLead, ensureCompliancePeriod, markComplianceDone, reopenCompliance, saveLead, setLeadStage, type LeadStage } from "@/services/leads";
import { addApplicant, recordMuster, saveEmployee, saveVacancy, setApplicantStage } from "@/services/people";
import { createPo, markPoOrdered, receivePo, receivePoLine, savePackagingItem, saveSupplier, setBomLine, setItemPhoto } from "@/services/procurement";
import { storeUploadedPhoto } from "@/lib/photo-upload";
import {
  createShopOrders,
  logDowntime,
  logProduction,
  moveShopOrder,
  refreshMaterials,
  releaseShopOrder,
  saveMachine,
  startShopOrder,
} from "@/services/production";
import {
  addOrderToShipment,
  createShipment,
  markShipped,
  recordDoc,
  removeOrderFromShipment,
  setShipmentStatus,
  updateShipment,
} from "@/services/shipping";
import { createBlendBalance } from "@/services/stock";
import { finishWithPhoto, setCrewSize } from "@/services/factory";
import { attempt, num, optStr, str } from "./util";
import { checkImport, setImportDetails, type ImportDetails } from "@/services/inbound";

const id = (fd: FormData, k = "id") => {
  const n = num(fd, k);
  if (!n) throw new Error("Missing record.");
  return n;
};
const back = (fd: FormData, fallback: string) => {
  const b = str(fd, "back");
  return b.startsWith("/") ? b : fallback;
};

/* ---------- production ---------- */

export async function planProductionAction(fd: FormData) {
  const u = await requireUser("editProduction");
  const orderId = num(fd, "orderId") ?? 0;
  await attempt(`/orders/${orderId}`, async () => {
    const made = await createShopOrders(await getDb(), orderId, u.email);
    if (!made.length) throw new Error("Every line already has a shop order.");
  }, "Production planned. See the production plan for dates.");
}

export async function shopOrderAction(fd: FormData) {
  const u = await requireUser("editProduction");
  const sid = num(fd, "id") ?? 0;
  const go = back(fd, `/production/${sid}`);
  const step = str(fd, "step");
  await attempt(go, async () => {
    const db = await getDb();
    if (step === "release") await releaseShopOrder(db, sid, u.email);
    else if (step === "start") await startShopOrder(db, sid, u.email);
    else if (step === "finish") await finishWithPhoto(db, { id: sid, kgOut: num(fd, "kgOut") ?? 0, photoKey: await storePhoto(fd, ["jobs", `job-${sid}`]), by: u.email });
    else if (step === "move") await moveShopOrder(db, sid, id(fd, "machineId"));
    else throw new Error("Unknown step.");
  }, { release: "Released to the floor; packaging issued.", start: "Started.", finish: "Finished and booked.", move: "Moved and re-planned." }[step] ?? "Saved.");
}

export async function logProductionAction(fd: FormData) {
  const u = await requireUser("editProduction");
  const sid = num(fd, "id") ?? 0;
  await attempt(`/production/${sid}`, async () => {
    const day = str(fd, "workDate");
    const shift = str(fd, "shift") === "night" ? "night" : "day";
    const endDay = shift === "night" && str(fd, "end") < str(fd, "start") ? addDays(day, 1) : day;
    await logProduction(await getDb(), {
      shopOrderId: sid,
      workDate: day,
      shift,
      startedAt: `${day}T${str(fd, "start")}`,
      endedAt: `${endDay}T${str(fd, "end")}`,
      kgDone: num(fd, "kgDone") ?? Number.NaN,
      downtimeMinutes: num(fd, "downtimeMinutes") ?? 0,
      downtimeReason: str(fd, "downtimeReason"),
      notes: str(fd, "notes"),
      by: u.email,
      photoKey: await storePhoto(fd, ["jobs", `job-${sid}`]),
    });
  }, "Shift logged.");
}

export async function saveMachineAction(fd: FormData) {
  await requireUser("editProduction");
  await attempt("/production/machines", async () => {
    const rateUnit = str(fd, "rateUnit") === "bags_min" ? "bags_min" : "kg_h";
    await saveMachine(await getDb(), {
      id: num(fd, "id"),
      code: str(fd, "code").toUpperCase(),
      name: str(fd, "name"),
      workCentre: str(fd, "workCentre") || "bulk_blending",
      rateUnit,
      ratedSpeed: num(fd, "ratedSpeed") ?? 0,
      bagGrams: rateUnit === "bags_min" ? num(fd, "bagGrams") ?? null : null,
      hoursPerDay: num(fd, "hoursPerDay") ?? 20.5,
      efficiencyPct: num(fd, "efficiencyPct") ?? 80,
      crewSize: num(fd, "crewSize") ?? 4,
      active: fd.get("active") !== "off",
    });
  }, "Machine saved and the plan updated.");
}

/** The crew a machine needs per shift, set from the factory floor. */
export async function crewSizeAction(fd: FormData) {
  await requireUser("editProduction");
  await attempt(back(fd, "/factory"), async () => {
    await setCrewSize(await getDb(), id(fd, "machineId"), num(fd, "crewSize") ?? Number.NaN);
  }, "Crew size saved.");
}

export async function logDowntimeAction(fd: FormData) {
  const u = await requireUser("editProduction");
  await attempt(back(fd, "/production/machines"), async () => {
    await logDowntime(await getDb(), {
      machineId: id(fd, "machineId"),
      startsOn: str(fd, "startsOn") || todayIso(),
      endsOn: optStr(fd, "endsOn"),
      hoursPerDay: num(fd, "hoursPerDay"),
      reason: str(fd, "reason"),
      notes: optStr(fd, "notes"),
      by: u.email,
    });
  }, "Downtime logged. The plan has been worked out again.");
}

/* ---------- procurement ---------- */

export async function saveSupplierAction(fd: FormData) {
  await requireUser("editProcurement");
  await attempt("/procurement?tab=suppliers", async () => {
    await saveSupplier(await getDb(), {
      id: num(fd, "id"),
      code: str(fd, "code").toUpperCase(),
      name: str(fd, "name"),
      kind: str(fd, "kind") || "other",
      kraPin: optStr(fd, "kraPin") ?? null,
      etimsStatus: str(fd, "etimsStatus") || "pending",
      contact: optStr(fd, "contact") ?? null,
      phone: optStr(fd, "phone") ?? null,
    });
  }, "Supplier saved.");
}

export async function savePackagingAction(fd: FormData) {
  await requireUser("editProcurement");
  await attempt("/procurement", async () => {
    await savePackagingItem(await getDb(), {
      id: num(fd, "id"),
      code: str(fd, "code").toUpperCase(),
      name: str(fd, "name"),
      kind: str(fd, "kind"),
      unit: str(fd, "unit") || "pcs",
      onHand: num(fd, "onHand") ?? 0,
      reorderLevel: num(fd, "reorderLevel") ?? 0,
      unitCost: num(fd, "unitCost") ?? 0,
      supplierId: num(fd, "supplierId") ?? null,
    });
  }, "Packaging item saved.");
}

export async function setBomAction(fd: FormData) {
  await requireUser("editProcurement");
  await attempt("/procurement?tab=bom", async () => {
    await setBomLine(await getDb(), id(fd, "packSizeId"), id(fd, "itemId"), num(fd, "qtyPerUnit") ?? 0);
  }, "Bill of materials updated.");
}

export async function createPoAction(fd: FormData) {
  const u = await requireUser("editProcurement");
  await attempt("/procurement?tab=pos", async () => {
    const lines = [0, 1, 2]
      .map((i) => ({ itemId: num(fd, `item${i}`) ?? 0, qty: num(fd, `qty${i}`) ?? 0, unitCost: num(fd, `cost${i}`) ?? 0 }))
      .filter((l) => l.itemId && l.qty > 0);
    const db = await getDb();
    const ship = importDetails(fd);
    if (ship.sourcing === "import") checkImport(ship); // before the PO exists, so a bad import saves nothing
    const po = await createPo(db, { supplierId: id(fd, "supplierId"), expectedOn: optStr(fd, "expectedOn"), notes: optStr(fd, "notes"), lines, by: u.email });
    if (ship.sourcing === "import") await setImportDetails(db, po.id, ship);
  }, "Purchase order drafted.");
}

function importDetails(fd: FormData): ImportDetails {
  return {
    sourcing: str(fd, "sourcing") === "import" ? "import" : "local",
    origin: optStr(fd, "origin") ?? null,
    port: optStr(fd, "port") ?? null,
    shipDate: optStr(fd, "shipDate") ?? null,
    eta: optStr(fd, "eta") ?? null,
    clearance: (str(fd, "clearance") || "pending") as ImportDetails["clearance"],
  };
}

/** Local or import, and an import's shipping: origin, ship date, ETA, port and customs. */
export async function poShippingAction(fd: FormData) {
  await requireUser("editProcurement");
  await attempt("/procurement?tab=pos", async () => {
    const db = await getDb();
    await setImportDetails(db, id(fd), importDetails(fd));
    await refreshMaterials(db);
  }, "Shipping details saved.");
}

export async function poStepAction(fd: FormData) {
  await requireUser("editProcurement");
  await attempt("/procurement?tab=pos", async () => {
    const db = await getDb();
    const step = str(fd, "step");
    if (step === "ordered") await markPoOrdered(db, id(fd), str(fd, "on") || todayIso());
    else if (step === "received") {
      await receivePo(db, id(fd), str(fd, "on") || todayIso());
      await refreshMaterials(db); // shop orders waiting on these goods unblock now
    } else throw new Error("Unknown step.");
  }, "Purchase order updated.");
}

/* ---------- shipping ---------- */

export async function createShipmentAction(fd: FormData) {
  await requireUser("editShipping");
  let made = 0;
  await attempt("/shipments", async () => {
    const s = await createShipment(await getDb(), {
      containerSize: str(fd, "containerSize") === "20" ? "20" : "40",
      forwarderId: num(fd, "forwarderId") ?? null,
      destination: optStr(fd, "destination"),
      cutoffOn: optStr(fd, "cutoffOn"),
      etd: optStr(fd, "etd"),
      eta: optStr(fd, "eta"),
      vessel: optStr(fd, "vessel"),
    });
    made = s.id;
    return `/shipments/${made}`;
  }, "Shipment created.");
}

export async function updateShipmentAction(fd: FormData) {
  await requireUser("editShipping");
  const sid = num(fd, "id") ?? 0;
  await attempt(`/shipments/${sid}`, async () => {
    await updateShipment(await getDb(), sid, {
      containerNo: optStr(fd, "containerNo") ?? null,
      vessel: optStr(fd, "vessel") ?? null,
      blNo: optStr(fd, "blNo") ?? null,
      cutoffOn: optStr(fd, "cutoffOn") ?? null,
      etd: optStr(fd, "etd") ?? null,
      eta: optStr(fd, "eta") ?? null,
      destination: optStr(fd, "destination") ?? null,
      forwarderId: num(fd, "forwarderId") ?? null,
    });
  }, "Shipment details saved.");
}

export async function shipmentOrderAction(fd: FormData) {
  const u = await requireUser("editShipping");
  const sid = num(fd, "id") ?? 0;
  await attempt(`/shipments/${sid}`, async () => {
    const db = await getDb();
    if (str(fd, "step") === "remove") await removeOrderFromShipment(db, sid, id(fd, "orderId"));
    else await addOrderToShipment(db, sid, id(fd, "orderId"), u.email);
  }, "Shipment orders updated.");
}

export async function recordDocAction(fd: FormData) {
  const u = await requireUser("editShipping");
  const sid = num(fd, "id") ?? 0;
  await attempt(`/shipments/${sid}`, async () => {
    await recordDoc(await getDb(), sid, str(fd, "code"), str(fd, "ref"), u.email, str(fd, "on") || todayIso());
  }, "Document recorded.");
}

export async function shipmentStatusAction(fd: FormData) {
  const u = await requireUser("editShipping");
  const sid = num(fd, "id") ?? 0;
  const next = str(fd, "next");
  await attempt(`/shipments/${sid}`, async () => {
    const db = await getDb();
    if (next === "shipped") {
      const invs = await markShipped(db, sid, u.email);
      return `/shipments/${sid}?ok=${encodeURIComponent(`Marked shipped. Invoices raised: ${invs.map((i) => i.invoiceNo).join(", ")}.`)}`;
    }
    if (!["booked", "loaded", "arrived"].includes(next)) throw new Error("Unknown status.");
    await setShipmentStatus(db, sid, next as "booked" | "loaded" | "arrived");
  }, next === "shipped" ? undefined : "Status updated.");
}

/* ---------- finance ---------- */

export async function invoiceEtimsAction(fd: FormData) {
  await requireUser("editFinance");
  await attempt("/finance", async () => setInvoiceEtims(await getDb(), id(fd), str(fd, "ref")), "eTIMS reference saved.");
}

export async function recordPaymentAction(fd: FormData) {
  const u = await requireUser("editFinance");
  await attempt("/finance", async () => {
    const r = await recordPayment(await getDb(), {
      invoiceId: id(fd, "invoiceId"),
      amount: num(fd, "amount") ?? 0,
      method: str(fd, "method") === "mpesa" ? "mpesa" : "bank",
      ref: optStr(fd, "ref"),
      paidOn: str(fd, "paidOn") || todayIso(),
      by: u.email,
    });
    return `/finance?ok=${encodeURIComponent(r.settled ? "Payment recorded; the invoice is paid." : "Payment recorded.")}`;
  });
}

export async function saveBillAction(fd: FormData) {
  await requireUser("editFinance");
  await attempt("/finance?tab=bills", async () => {
    await saveBill(await getDb(), {
      billNo: str(fd, "billNo"),
      supplierId: id(fd, "supplierId"),
      kind: str(fd, "kind") || "other",
      issuedOn: str(fd, "issuedOn") || todayIso(),
      dueOn: str(fd, "dueOn") || todayIso(),
      currency: str(fd, "currency") || "KES",
      amount: num(fd, "amount") ?? 0,
      etimsNo: optStr(fd, "etimsNo") ?? null,
    });
  }, "Bill entered as a draft.");
}

export async function billStepAction(fd: FormData) {
  const u = await requireUser("editFinance");
  await attempt("/finance?tab=bills", async () => {
    const db = await getDb();
    const step = str(fd, "step");
    if (step === "etims") await setBillEtims(db, id(fd), str(fd, "etimsNo"));
    else if (step === "approve") await approveBill(db, id(fd), u.email);
    else if (step === "pay") await payBill(db, id(fd));
    else throw new Error("Unknown step.");
  }, "Bill updated.");
}

/* ---------- people ---------- */

export async function saveEmployeeAction(fd: FormData) {
  await requireUser("editPeople");
  await attempt("/people", async () => {
    const kind = str(fd, "kind") || "permanent";
    await saveEmployee(await getDb(), {
      id: num(fd, "id"),
      staffNo: str(fd, "staffNo"),
      name: str(fd, "name"),
      kind,
      department: str(fd, "department"),
      jobTitle: optStr(fd, "jobTitle") ?? null,
      payBasis: kind === "casual" ? "daily" : str(fd, "payBasis") || "monthly",
      rate: num(fd, "rate") ?? 0,
      payMethod: str(fd, "payMethod") === "mpesa" ? "mpesa" : "bank",
      phone: optStr(fd, "phone") ?? null,
      startedOn: optStr(fd, "startedOn") ?? null,
      active: fd.get("active") !== "off",
    });
  }, "Employee saved.");
}

export async function recordMusterAction(fd: FormData) {
  const u = await requireUser("recordMuster");
  const day = str(fd, "workDate") || todayIso();
  await attempt(`/people/muster?day=${day}`, async () => {
    await recordMuster(await getDb(), {
      workDate: day,
      shift: str(fd, "shift") === "night" ? "night" : "day",
      employeeIds: fd.getAll("employeeId").map(Number).filter(Boolean),
      shopOrderId: num(fd, "shopOrderId") ?? null,
      days: num(fd, "days") ?? 1,
      by: u.email,
    });
  }, "Muster saved.");
}

export async function vacancyAction(fd: FormData) {
  await requireUser("editPeople");
  await attempt("/people?tab=hiring", async () => {
    const db = await getDb();
    const step = str(fd, "step");
    if (step === "vacancy") await saveVacancy(db, { title: str(fd, "title"), department: str(fd, "department"), openedOn: str(fd, "openedOn") || todayIso() });
    else if (step === "applicant") await addApplicant(db, { vacancyId: id(fd, "vacancyId"), name: str(fd, "name"), phone: optStr(fd, "phone") });
    else if (step === "stage") await setApplicantStage(db, id(fd), str(fd, "stage"));
    else throw new Error("Unknown step.");
  }, "Hiring updated.");
}

/* ---------- leads ---------- */

export async function saveLeadAction(fd: FormData) {
  await requireUser("editLeads");
  await attempt("/leads", async () => {
    await saveLead(await getDb(), {
      company: str(fd, "company"),
      contact: optStr(fd, "contact") ?? null,
      country: optStr(fd, "country") ?? null,
      email: optStr(fd, "email") ?? null,
      source: str(fd, "source"),
      owner: optStr(fd, "owner") ?? null,
      estKgMonth: num(fd, "estKgMonth") ?? null,
      estValue: num(fd, "estValue") ?? null,
      nextStep: optStr(fd, "nextStep") ?? null,
      nextOn: optStr(fd, "nextOn") ?? null,
    });
  }, "Lead added.");
}

export async function leadStepAction(fd: FormData) {
  await requireUser("editLeads");
  await attempt("/leads", async () => {
    const db = await getDb();
    if (str(fd, "step") === "convert") {
      const c = await convertLead(db, id(fd));
      return `/customers?ok=${encodeURIComponent(`${c.name} is now customer ${c.code}. Set the credit limit and terms below.`)}`;
    }
    await setLeadStage(db, id(fd), str(fd, "stage") as LeadStage, optStr(fd, "nextStep"), optStr(fd, "nextOn"));
  }, "Lead updated.");
}

/* ---------- compliance ---------- */

export async function complianceAction(fd: FormData) {
  const u = await requireUser("editCompliance");
  await attempt("/compliance", async () => {
    const db = await getDb();
    const step = str(fd, "step");
    if (step === "done") await markComplianceDone(db, id(fd), u.email, optStr(fd, "ref"));
    else if (step === "reopen") await reopenCompliance(db, id(fd));
    else if (step === "period") await ensureCompliancePeriod(db, str(fd, "period"));
    else throw new Error("Unknown step.");
  }, "Checklist updated.");
}

/* ---------- settings tables: levy, exchange rate, payroll rates, licences ---------- */

export async function saveTablesAction(fd: FormData) {
  await requireUser("editSettings");
  await attempt("/settings?tab=tables", async () => {
    const db = await getDb();
    const levy = await getSetting(db, "levy");
    await setSetting(db, "levy", {
      tbkLevyPct: num(fd, "tbkLevyPct") ?? levy.tbkLevyPct,
      exemptMaxPackKg: num(fd, "exemptMaxPackKg") ?? levy.exemptMaxPackKg,
    });
    const fx = num(fd, "kesPerUsd");
    if (fx !== undefined) {
      if (!(fx > 0)) throw new Error("The exchange rate must be above zero.");
      await setSetting(db, "kesPerUsd", { rate: fx });
    }
    const rates = optStr(fd, "payrollRates");
    if (rates) await setSetting(db, "payrollRates", parsePayrollRates(rates));
    const lic = optStr(fd, "licences");
    if (lic !== undefined) await setSetting(db, "licences", parseLicences(lic));
  }, "Settings saved.");
}

export async function keepBalancerAction(fd: FormData) {
  const u = await requireUser("allocateStock");
  await attempt("/lots/standards", async () => {
    await createBlendBalance(await getDb(), {
      orderId: num(fd, "orderId") ?? 0,
      kg: num(fd, "kg") ?? Number.NaN,
      location: optStr(fd, "location"),
      notes: optStr(fd, "notes"),
      by: u.email,
      today: todayIso(),
    });
  }, "Balancer kept back.");
}

/** Reads the uploaded "photo" field, checks it is a real image, and stores it under the key parts. */
const storePhoto = (fd: FormData, parts: string[]) => storeUploadedPhoto(fd, "photo", parts);

export async function receiveLineAction(fd: FormData) {
  const u = await requireUser("editProcurement");
  const lineId = num(fd, "lineId") ?? 0;
  const poId = num(fd, "poId") ?? 0;
  await attempt(`/procurement?tab=pos&po=${poId}`, async () => {
    const db = await getDb();
    const photoKey = await storePhoto(fd, ["po", String(poId), `line-${lineId}`]);
    await receivePoLine(db, lineId, { qty: num(fd, "qty") ?? Number.NaN, photoKey, on: str(fd, "on") || todayIso(), by: u.name || u.email });
    await refreshMaterials(db); // shop orders waiting on these goods unblock now
  }, "Line received.");
}

export async function itemPhotoAction(fd: FormData) {
  await requireUser("editProcurement");
  const itemId = num(fd, "itemId") ?? 0;
  await attempt("/procurement", async () => {
    const key = await storePhoto(fd, ["items", `item-${itemId}`]);
    if (!key) throw new Error("Choose a photo to upload.");
    await setItemPhoto(await getDb(), itemId, key);
  }, "Reference photo saved.");
}
