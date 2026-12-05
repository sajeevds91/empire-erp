import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { customerApplications, customers, customerUsers } from "@/db/schema";
import { normaliseCompany, pendingCopy, screen } from "@/domain/screening";
import { seedBasics } from "@/demo/basics";
import { addScreening, applicantView, approveApplication, getApplicationByToken, recordQualification, rejectApplication, submitApplication } from "@/services/applications";

const list = [
  { kind: "competitor", value: "Rival Blenders Ltd <buying@rivalblend.co.ke>", reason: "Competing blender in Mombasa" },
  { kind: "domain", value: "teaspy.example", reason: "Known price fishing" },
  { kind: "company", value: "Copycat Tea Trading", reason: "Asked for recipes last year" },
  { kind: "phone", value: "+254 722 000 111", reason: "Called pretending to be a buyer" },
  { kind: "email", value: "Info.Seeker@Gmail.com", reason: "Asks for price lists only" },
  { kind: "info_seeker", value: "Leaf Intel", reason: "Market research firm" },
];
const base = { company: "Sunrise Tea House", contact: "Amina Diallo", country: "Senegal", phone: "+221 77 123 4567", email: "amina@sunrisetea.example", expectedKgMonth: 8000, products: "BOP, PF1 in 50 kg sacks" };

describe("screening", () => {
  it("normalises company names", () => {
    expect(normaliseCompany("Copycat Tea Trading Co. Ltd")).toBe("copycat tea");
    expect(normaliseCompany("  RIVAL-Blenders, LLC ")).toBe("rival blenders");
  });
  it("a clean applicant has no hits", () => expect(screen(base, list)).toEqual([]));
  it("matches an email in any case", () => {
    expect(screen({ ...base, email: "info.seeker@gmail.com" }, list).map((h) => h.kind)).toEqual(["email"]);
  });
  it("matches the email domain against domains and against competitors' email domains", () => {
    expect(screen({ ...base, email: "x@teaspy.example" }, list).map((h) => h.kind)).toEqual(["domain"]);
    expect(screen({ ...base, email: "someone@RivalBlend.co.ke" }, list).map((h) => h.kind)).toContain("competitor");
  });
  it("matches company names after normalising, by equality or containment", () => {
    expect(screen({ ...base, company: "COPYCAT TEA LIMITED" }, list).map((h) => h.kind)).toEqual(["company"]);
    expect(screen({ ...base, company: "Rival Blenders East Africa" }, list).map((h) => h.kind)).toEqual(["competitor"]);
    expect(screen({ ...base, company: "Leaf Intel Inc" }, list).map((h) => h.kind)).toEqual(["info_seeker"]);
  });
  it("matches phones on the last 9 digits", () => {
    expect(screen({ ...base, phone: "0722000111" }, list).map((h) => h.kind)).toEqual(["phone"]);
    expect(screen({ ...base, phone: "722-000-112" }, list)).toEqual([]);
  });
  it("the applicant's page says the same for pending and held", () => {
    expect(pendingCopy("held")).toEqual(pendingCopy("pending"));
    expect(pendingCopy("approved")).not.toEqual(pendingCopy("pending"));
  });
});

describe("applications", () => {
  let db: Db;
  beforeAll(async () => {
    db = await memoryDb();
    await seedBasics(db);
    for (const l of list) await addScreening(db, { ...l, by: "t" });
  }, 120_000);

  it("a held applicant gets exactly the same answer as a clean one", async () => {
    const clean = await submitApplication(db, base);
    const held = await submitApplication(db, { ...base, company: "Copycat Tea Trading", email: "buyer@copycat.example" });
    expect(Object.keys(held)).toEqual(Object.keys(clean));
    expect(Object.keys(clean)).toEqual(["token"]);
    expect((await getApplicationByToken(db, clean.token))!.status).toBe("pending");
    const h = (await getApplicationByToken(db, held.token))!;
    expect(h.status).toBe("held");
    expect(h.screening.map((x) => x.kind)).toEqual(["company"]);
  });

  it("refuses an application without a valid email or company", async () => {
    await expect(submitApplication(db, { ...base, email: "nope" })).rejects.toThrow();
    await expect(submitApplication(db, { ...base, company: "" })).rejects.toThrow();
  });

  it("records the voice agent's qualification answers on the application", async () => {
    const { token } = await submitApplication(db, { ...base, email: "q@sunrisetea.example" });
    await recordQualification(db, token, { annual_volume_kg: 96000, destination_port: "Dakar" });
    await recordQualification(db, token, { buying_timeline: "Next quarter" });
    const a = (await getApplicationByToken(db, token))!;
    expect(a.qualification).toMatchObject({ annual_volume_kg: 96000, destination_port: "Dakar", buying_timeline: "Next quarter" });
    expect(typeof a.qualification.answeredAt).toBe("string");
    await expect(recordQualification(db, "no-such-token-000", {})).rejects.toThrow();
  });

  it("only a director can approve a held application", async () => {
    const { token } = await submitApplication(db, { ...base, company: "Leaf Intel", email: "ops@leafintel.example" });
    const a = (await getApplicationByToken(db, token))!;
    await expect(approveApplication(db, a.id, { code: "LI-01", paymentTerms: "CAD", creditLimit: 0, by: "s", role: "sales" })).rejects.toThrow(/director/);
    const r = await approveApplication(db, a.id, { code: "LI-01", paymentTerms: "CAD", creditLimit: 0, by: "d", role: "director" });
    expect(r.customerId).toBeGreaterThan(0);
  });

  it("approving creates the customer and a customer login with a one-time password", async () => {
    const { token } = await submitApplication(db, { ...base, company: "Baobab Leaf Co", email: "Buyer@Baobab.example" });
    const a = (await getApplicationByToken(db, token))!;
    const r = await approveApplication(db, a.id, { code: "BB-01", paymentTerms: "LC 30", creditLimit: 50000, by: "s", role: "sales" });
    expect(r.email).toBe("buyer@baobab.example");
    expect(r.tempPassword.length).toBeGreaterThanOrEqual(10);
    const c = (await db.select().from(customers).where(eq(customers.id, r.customerId)))[0];
    expect(c).toMatchObject({ code: "BB-01", name: "Baobab Leaf Co", paymentTerms: "LC 30", creditLimit: 50000 });
    const cu = (await db.select().from(customerUsers).where(eq(customerUsers.customerId, r.customerId)))[0];
    expect(cu).toMatchObject({ email: "buyer@baobab.example", mustChangePassword: true, active: true });
    const after = (await db.select().from(customerApplications).where(eq(customerApplications.id, a.id)))[0];
    expect(after).toMatchObject({ status: "approved", customerId: r.customerId, reviewedBy: "s" });
    await expect(approveApplication(db, a.id, { code: "BB-02", paymentTerms: "CAD", creditLimit: 0, by: "s", role: "director" })).rejects.toThrow(/already/);
  });

  it("rejecting needs a note and closes the application", async () => {
    const { token } = await submitApplication(db, { ...base, company: "Maybe Later Ltd", email: "x@maybe.example" });
    const a = (await getApplicationByToken(db, token))!;
    await expect(rejectApplication(db, a.id, " ", "s")).rejects.toThrow();
    await rejectApplication(db, a.id, "Volumes too small for containers", "s");
    expect((await getApplicationByToken(db, token))!.status).toBe("rejected");
  });

  it("the voice agent sees a held application exactly as a pending one", async () => {
    const clean = (await getApplicationByToken(db, (await submitApplication(db, { ...base, email: "v1@sunrisetea.example" })).token))!;
    const held = (await getApplicationByToken(db, (await submitApplication(db, { ...base, email: "v2@sunrisetea.example", phone: "0722000111" })).token))!;
    expect(held.status).toBe("held");
    const strip = (v: ReturnType<typeof applicantView>) => ({ ...v, company: "", contact: "", country: "" });
    expect(strip(applicantView(held))).toEqual(strip(applicantView(clean)));
    expect(JSON.stringify(applicantView(held))).not.toMatch(/held|screen/i);
  });
});
