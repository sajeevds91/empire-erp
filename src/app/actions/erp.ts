"use server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { customers, packSizes, teaStandards } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { can, ROLES, type Role } from "@/lib/session-token";
import type { Incoterm } from "@/domain/pricing";
import { newPortalToken } from "@/services/agent";
import { importGeneralReport, readTable } from "@/services/auction-import";
import { decideBlend, saveBlend, submitBlend } from "@/services/blends";
import { kenyaCompanyId } from "@/services/company";
import { saveCustomer, saveSample, updateSample } from "@/services/customers";
import { completeFollowUp, scheduleFollowUp, type FollowUpOwner } from "@/services/follow-ups";
import { assignStandard, recordQc } from "@/services/lots";
import {
  addLine,
  addNote,
  allocateOrder,
  createOrder,
  issuePi,
  releaseAllocation,
  removeLine,
  setDeliveryDate,
  setLineMachine,
  setOwner,
  setStatus,
  type OrderStatus,
} from "@/services/orders";
import { parsePnlCsv, savePnl } from "@/services/pnl";
import { getSetting, setSetting } from "@/services/settings";
import { createUser, resetPassword, setActive } from "@/services/users";
import { attempt, num, optStr, str } from "./util";

/* ---------- stock ---------- */

export async function importAuctionAction(fd: FormData) {
  const u = await requireUser("importAuction");
  await attempt("/lots/import", async () => {
    const file = fd.get("file");
    if (!(file instanceof File) || file.size === 0) throw new Error("Choose the OKLO General Report file.");
    if (file.size > 20 * 1024 * 1024) throw new Error("The file is larger than 20 MB.");
    const db = await getDb();
    const table = await readTable(file.name, await file.arrayBuffer());
    const r = await importGeneralReport(db, {
      fileName: file.name,
      table,
      defaultSaleDate: optStr(fd, "saleDate"),
      expectedRows: num(fd, "expectedRows"),
      by: u.email,
      companyId: await kenyaCompanyId(db),
    });
    const check =
      r.expectedRows === undefined ? "" : r.countMatches ? " Row count matches OKLO." : ` Row count does NOT match OKLO (${r.expectedRows}).`;
    return `/lots/import?ok=${encodeURIComponent(
      `Read ${r.rowsRead} rows: ${r.pricesAdded} new prices, ${r.duplicates} already imported, ${r.lotsAdded} new lots of ours, ${r.rejected.length} rejected.${check}`,
    )}`;
  });
}

export async function qcAction(fd: FormData) {
  const u = await requireUser("recordQc");
  await attempt("/lots", async () => {
    const result = str(fd, "result") as "passed" | "failed" | "hold";
    if (!["passed", "failed", "hold"].includes(result)) throw new Error("Choose a QC result.");
    await recordQc(await getDb(), { lotId: Number(str(fd, "lotId")), result, moisturePct: num(fd, "moisture"), notes: optStr(fd, "notes"), by: u.email });
  }, "QC saved.");
}

export async function assignStandardAction(fd: FormData) {
  await requireUser("recordQc");
  await attempt("/lots", async () => {
    const s = num(fd, "standardId");
    await assignStandard(await getDb(), Number(str(fd, "lotId")), s ?? null);
  }, "Standard set.");
}

export async function saveStandardAction(fd: FormData) {
  await requireUser("editBlends");
  await attempt("/blends", async () => {
    const code = str(fd, "code");
    const name = str(fd, "name");
    if (!code || !name) throw new Error("Give the standard a code and a name.");
    await (await getDb()).insert(teaStandards).values({ code, name, grade: optStr(fd, "grade"), estimatePerKg: num(fd, "estimate") });
  }, "Standard added.");
}

/* ---------- blends ---------- */

export async function saveBlendAction(fd: FormData) {
  await requireUser("editBlends");
  const id = num(fd, "id");
  await attempt(id ? `/blends/${id}` : "/blends", async () => {
    const standardIds = fd.getAll("standardId").map((v) => Number(v));
    const percents = fd.getAll("percent").map((v) => Number(v));
    const components = standardIds
      .map((s, i) => ({ standardId: s, percent: percents[i] }))
      .filter((c) => c.standardId > 0 && c.percent > 0);
    const newId = await saveBlend(await getDb(), {
      id,
      code: str(fd, "code"),
      name: str(fd, "name"),
      productType: str(fd, "productType") === "teabag" ? "teabag" : "bulk",
      components,
    });
    return `/blends/${newId}`;
  }, "Blend saved. Send it to the taster when ready.");
}

export async function submitBlendAction(fd: FormData) {
  await requireUser("editBlends");
  const id = Number(str(fd, "id"));
  await attempt(`/blends/${id}`, async () => submitBlend(await getDb(), id), "Sent for tasting.");
}

export async function decideBlendAction(fd: FormData) {
  const u = await requireUser("approveBlends");
  const id = Number(str(fd, "id"));
  await attempt(`/blends/${id}`, async () => decideBlend(await getDb(), id, str(fd, "decision") === "approve", u.email, optStr(fd, "notes")), "Decision saved.");
}

/* ---------- customers and samples ---------- */

export async function saveCustomerAction(fd: FormData) {
  await requireUser("editCustomers");
  await attempt("/customers", async () => {
    const code = str(fd, "code").toUpperCase();
    const name = str(fd, "name");
    if (!code || !name) throw new Error("Give the customer a code and a name.");
    await saveCustomer(await getDb(), {
      id: num(fd, "id"),
      code,
      name,
      country: optStr(fd, "country"),
      contactEmail: optStr(fd, "email"),
      phone: optStr(fd, "phone"),
      currency: str(fd, "currency") || "USD",
      paymentTerms: str(fd, "terms") || "CAD",
      creditLimit: num(fd, "creditLimit") ?? 0,
      outstanding: num(fd, "outstanding") ?? 0,
      overdue: num(fd, "overdue") ?? 0,
      creditHold: fd.get("creditHold") === "on",
    });
  }, "Customer saved.");
}

export async function portalLinkAction(fd: FormData) {
  await requireUser("editCustomers");
  await attempt("/customers", async () => {
    const id = Number(str(fd, "id"));
    const revoke = str(fd, "revoke") === "1";
    await (await getDb()).update(customers).set({ portalToken: revoke ? null : newPortalToken() }).where(eq(customers.id, id));
  }, "Ordering link updated.");
}

export async function newSampleAction(fd: FormData) {
  await requireUser("editCustomers");
  await attempt("/samples", async () => {
    const description = str(fd, "description");
    if (!description) throw new Error("Describe the sample.");
    await saveSample(await getDb(), { customerId: Number(str(fd, "customerId")), blendId: num(fd, "blendId") ?? null, description });
  }, "Sample logged.");
}

export async function updateSampleAction(fd: FormData) {
  await requireUser("editCustomers");
  await attempt("/samples", async () => {
    await updateSample(await getDb(), Number(str(fd, "id")), {
      status: str(fd, "status"),
      courierRef: optStr(fd, "courierRef") ?? null,
      sentOn: optStr(fd, "sentOn") ?? null,
      feedback: optStr(fd, "feedback") ?? null,
    });
  }, "Sample updated.");
}

/* ---------- orders ---------- */

export async function newOrderAction(fd: FormData) {
  const u = await requireUser("editOrders");
  await attempt("/orders", async () => {
    const db = await getDb();
    const o = await createOrder(db, {
      companyId: await kenyaCompanyId(db),
      customerId: Number(str(fd, "customerId")),
      incoterm: (str(fd, "incoterm") || "FOB") as Incoterm,
      destination: optStr(fd, "destination"),
      shipBy: optStr(fd, "shipBy"),
      requiredDelivery: optStr(fd, "requiredDelivery"),
      coordinator: optStr(fd, "coordinator"),
      notes: optStr(fd, "notes"),
      by: u.email,
    });
    return `/orders/${o.id}`;
  });
}

export async function addLineAction(fd: FormData) {
  const u = await requireUser("editOrders");
  const id = Number(str(fd, "orderId"));
  await attempt(`/orders/${id}`, async () => {
    await addLine(await getDb(), {
      orderId: id,
      blendId: Number(str(fd, "blendId")),
      packSizeId: Number(str(fd, "packSizeId")),
      units: num(fd, "units"),
      kg: num(fd, "kg"),
      pricePerKg: num(fd, "price") ?? 0,
      machineId: num(fd, "machineId") ?? null,
      by: u.email,
    });
  }, "Line added.");
}

export async function setDeliveryAction(fd: FormData) {
  const u = await requireUser("editOrders");
  const id = Number(str(fd, "orderId"));
  await attempt(`/orders/${id}`, async () => setDeliveryDate(await getDb(), id, str(fd, "requiredDelivery"), u.email), "Delivery date saved.");
}

export async function setLineMachineAction(fd: FormData) {
  const u = await requireUser("editOrders");
  const id = Number(str(fd, "orderId"));
  await attempt(`/orders/${id}`, async () => setLineMachine(await getDb(), Number(str(fd, "lineId")), num(fd, "machineId") ?? null, u.email), "Machine saved.");
}

export async function setOwnerAction(fd: FormData) {
  const u = await requireUser("editOrders");
  const id = Number(str(fd, "orderId"));
  await attempt(`/orders/${id}`, async () => setOwner(await getDb(), id, num(fd, "ownerId") ?? null, u.email), "Owner saved.");
}

export async function removeLineAction(fd: FormData) {
  const u = await requireUser("editOrders");
  const id = Number(str(fd, "orderId"));
  await attempt(`/orders/${id}`, async () => removeLine(await getDb(), id, Number(str(fd, "lineId")), u.email), "Line removed.");
}

export async function issuePiAction(fd: FormData) {
  const u = await requireUser("issuePi");
  const id = Number(str(fd, "orderId"));
  await attempt(`/orders/${id}`, async () => {
    await issuePi(await getDb(), { orderId: id, by: u.email, canOverride: can(u.role, "overridePi"), overrideReason: optStr(fd, "overrideReason") });
  }, "PI issued.");
}

export async function allocateAction(fd: FormData) {
  const u = await requireUser("allocateStock");
  const id = Number(str(fd, "orderId"));
  await attempt(`/orders/${id}`, async () => void (await allocateOrder(await getDb(), id, u.email)), "Stock allocated, oldest lots first.");
}

export async function releaseAction(fd: FormData) {
  const u = await requireUser("allocateStock");
  const id = Number(str(fd, "orderId"));
  await attempt(`/orders/${id}`, async () => releaseAllocation(await getDb(), id, u.email), "Stock released.");
}

export async function statusAction(fd: FormData) {
  const u = await requireUser("editOrders");
  const id = Number(str(fd, "orderId"));
  await attempt(`/orders/${id}`, async () => setStatus(await getDb(), id, str(fd, "status") as OrderStatus, u.email), "Status updated.");
}

export async function noteAction(fd: FormData) {
  const u = await requireUser("workOrders");
  const id = Number(str(fd, "orderId"));
  await attempt(`/orders/${id}`, async () => addNote(await getDb(), id, str(fd, "message"), u.email), "Note added.");
}

/* ---------- follow-ups ---------- */

export async function scheduleFollowUpAction(fd: FormData) {
  const u = await requireUser("workOrders");
  const back = str(fd, "back") || "/follow-ups";
  await attempt(back, async () => {
    const reason = str(fd, "reason");
    if (!reason) throw new Error("Say what the follow-up is for.");
    await scheduleFollowUp(await getDb(), {
      customerId: Number(str(fd, "customerId")),
      orderId: num(fd, "orderId") ?? null,
      inDays: num(fd, "inDays") ?? 1,
      reason,
      owner: (str(fd, "owner") || "sales") as FollowUpOwner,
      by: u.email,
    });
  }, "Follow-up booked.");
}

export async function completeFollowUpAction(fd: FormData) {
  const u = await requireUser("workOrders");
  const back = str(fd, "back") || "/follow-ups";
  await attempt(back, async () => {
    const outcome = str(fd, "outcome");
    if (!outcome) throw new Error("Write what happened.");
    await completeFollowUp(await getDb(), Number(str(fd, "id")), {
      outcome,
      by: u.email,
      nextInDays: num(fd, "nextInDays"),
      nextOwner: (optStr(fd, "nextOwner") as FollowUpOwner | undefined) ?? undefined,
    });
  }, "Follow-up closed.");
}

/* ---------- directors ---------- */

export async function uploadPnlAction(fd: FormData) {
  await requireUser("uploadPnl");
  await attempt("/directors", async () => {
    const file = fd.get("file");
    const text = file instanceof File && file.size > 0 ? await file.text() : str(fd, "csv");
    if (!text) throw new Error("Paste the P&L lines or choose a CSV file.");
    const parsed = parsePnlCsv(text);
    if (Object.keys(parsed.lines).length === 0) throw new Error("No known P&L lines found. See the line codes below.");
    await savePnl(await getDb(), {
      companyCode: str(fd, "company") === "ETL" ? "ETL" : "EKL",
      period: str(fd, "period"),
      currency: str(fd, "currency") || "USD",
      lines: parsed.lines,
      ytdLines: Object.keys(parsed.ytdLines).length ? parsed.ytdLines : undefined,
      source: optStr(fd, "source"),
    });
    return parsed.unknown.length ? `/directors?error=${encodeURIComponent("Saved, but these lines were not recognised: " + parsed.unknown.join(", "))}` : undefined;
  }, "P&L saved.");
}

/* ---------- settings and users ---------- */

export async function saveCostSettingsAction(fd: FormData) {
  await requireUser("editSettings");
  await attempt("/settings", async () => {
    const db = await getDb();
    const cost = await getSetting(db, "cost");
    const lc = await getSetting(db, "landedCost");
    await setSetting(db, "cost", {
      overheadPerKg: num(fd, "overheadPerKg") ?? cost.overheadPerKg,
      financeCostPct: num(fd, "financeCostPct") ?? cost.financeCostPct,
      minMarginPct: num(fd, "minMarginPct") ?? cost.minMarginPct,
      freightPerKg: num(fd, "freightPerKg") ?? cost.freightPerKg,
      containerKg: num(fd, "containerKg") ?? cost.containerKg,
      labourPerKg: num(fd, "labourPerKg") ?? cost.labourPerKg,
    });
    await setSetting(db, "landedCost", {
      levyPct: num(fd, "levyPct") ?? lc.levyPct,
      brokeragePct: num(fd, "brokeragePct") ?? lc.brokeragePct,
      handlingPerKg: num(fd, "handlingPerKg") ?? lc.handlingPerKg,
    });
    const buyers = str(fd, "ourBuyers").split("\n").map((s) => s.trim()).filter(Boolean);
    if (buyers.length) await setSetting(db, "ourBuyers", buyers);
  }, "Settings saved.");
}

export async function savePackAction(fd: FormData) {
  await requireUser("editSettings");
  await attempt("/settings", async () => {
    const db = await getDb();
    const values = {
      code: str(fd, "code").toUpperCase(),
      name: str(fd, "name"),
      productType: str(fd, "productType") === "teabag" ? "teabag" : "bulk",
      netKg: num(fd, "netKg") ?? 0,
      costPerUnit: num(fd, "costPerUnit") ?? 0,
      cbmPerUnit: num(fd, "cbmPerUnit") ?? 0,
      grossKg: num(fd, "grossKg") ?? null,
      active: fd.get("active") !== null,
    };
    if (!values.code || !values.name || values.netKg <= 0) throw new Error("A pack needs a code, a name and kg above 0.");
    if (!(values.cbmPerUnit > 0)) throw new Error("Enter the pack's volume in m³, so container fill can be worked out.");
    if (values.grossKg !== null && values.grossKg < values.netKg) throw new Error("Gross kg can't be less than net kg.");
    const id = num(fd, "id");
    if (id) await db.update(packSizes).set(values).where(eq(packSizes.id, id));
    else await db.insert(packSizes).values(values);
  }, "Pack saved.");
}

export async function addUserAction(fd: FormData) {
  await requireUser("manageUsers");
  await attempt("/settings", async () => {
    const role = str(fd, "role") as Role;
    if (!ROLES.includes(role)) throw new Error("Choose a role.");
    const { user, password } = await createUser(await getDb(), { email: str(fd, "email"), name: str(fd, "name"), role });
    return `/settings?ok=${encodeURIComponent(`User ${user.email} added. One-time password: ${password} (they must change it at first sign-in; it is not shown again).`)}`;
  });
}

export async function resetUserAction(fd: FormData) {
  await requireUser("manageUsers");
  await attempt("/settings", async () => {
    const { user, password } = await resetPassword(await getDb(), Number(str(fd, "id")));
    return `/settings?ok=${encodeURIComponent(`New one-time password for ${user.email}: ${password} (shown once).`)}`;
  });
}

export async function toggleUserAction(fd: FormData) {
  const me = await requireUser("manageUsers");
  await attempt("/settings", async () => {
    const id = Number(str(fd, "id"));
    if (id === me.id) throw new Error("You can't switch off your own account.");
    await setActive(await getDb(), id, str(fd, "active") === "1");
  }, "User updated.");
}

