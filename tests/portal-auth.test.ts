import { beforeAll, describe, expect, it } from "vitest";
import { memoryDb, type Db } from "@/db/client";
import { signPortal, signSession, verifyPortal, verifySession } from "@/lib/session-token";
import { seedBasics } from "@/demo/basics";
import { customers } from "@/db/schema";
import { authenticateCustomer, createCustomerUser } from "@/services/customer-users";

describe("staff and portal tokens never stand in for each other", () => {
  it("a staff token passes verifySession and fails verifyPortal", async () => {
    const t = await signSession({ uid: 1, role: "director", name: "D", v: 1 });
    expect((await verifySession(t))?.uid).toBe(1);
    expect(await verifyPortal(t)).toBeNull();
  });
  it("a portal token passes verifyPortal and fails verifySession", async () => {
    const t = await signPortal({ cuid: 7, cid: 3, name: "Buyer", v: 1 });
    expect(await verifyPortal(t)).toMatchObject({ cuid: 7, cid: 3, aud: "portal" });
    expect(await verifySession(t)).toBeNull();
  });
  it("a tampered portal token fails", async () => {
    const t = await signPortal({ cuid: 7, cid: 3, name: "Buyer", v: 1 });
    const [body, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), cid: 4 })).toString("base64url");
    expect(await verifyPortal(`${forged}.${sig}`)).toBeNull();
  });
});

describe("customer logins", () => {
  let db: Db;
  beforeAll(async () => {
    db = await memoryDb();
    await seedBasics(db);
  }, 120_000);

  it("locks after five wrong passwords, even for the right one", async () => {
    const [c] = await db.select().from(customers).limit(1);
    const { password } = await createCustomerUser(db, { customerId: c.id, email: "lock@buyer.example", name: "Lock Test" });
    for (let i = 0; i < 4; i++) expect((await authenticateCustomer(db, "lock@buyer.example", "wrong-password-1")).ok).toBe(false);
    expect(await authenticateCustomer(db, "lock@buyer.example", "wrong-password-1")).toEqual({ ok: false, reason: "locked" });
    expect(await authenticateCustomer(db, "lock@buyer.example", password)).toEqual({ ok: false, reason: "locked" });
  });

  it("signs in with the right password, in any email case, and says nothing about unknown emails", async () => {
    const [c] = await db.select().from(customers).limit(1);
    const { password } = await createCustomerUser(db, { customerId: c.id, email: "ok@buyer.example", name: "OK" });
    const r = await authenticateCustomer(db, "OK@Buyer.example", password);
    expect(r.ok && r.user.customerId).toBe(c.id);
    expect(await authenticateCustomer(db, "nobody@buyer.example", password)).toEqual({ ok: false, reason: "invalid" });
  });
});
