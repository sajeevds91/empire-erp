import { describe, expect, it } from "vitest";
import { pathAllowed, roleHome } from "@/lib/role-paths";
import { can, signPreview, signSession, verifyPortal, verifyPreview, verifySession } from "@/lib/session-token";
import { resolveView, VIEWS } from "@/lib/views";
import { assertNotPreview } from "@/lib/portal-preview";

describe("new roles", () => {
  it("each new role reaches only its own work", () => {
    expect(pathAllowed("buyer", "/lots")).toBe(true);
    expect(pathAllowed("buyer", "/procurement/3")).toBe(true);
    expect(pathAllowed("buyer", "/orders")).toBe(false);
    expect(pathAllowed("planner", "/production")).toBe(true);
    expect(pathAllowed("planner", "/finance")).toBe(false);
    expect(pathAllowed("factory", "/production/actuals")).toBe(true);
    expect(pathAllowed("factory", "/people/muster")).toBe(true);
    expect(pathAllowed("factory", "/settings")).toBe(false);
    expect(pathAllowed("quality", "/lots/12")).toBe(true);
    expect(pathAllowed("quality", "/customers")).toBe(false);
    for (const r of ["buyer", "planner", "factory", "quality"] as const) {
      expect(pathAllowed(r, "/account"), r).toBe(true);
      expect(pathAllowed(r, roleHome(r)), r).toBe(true);
      expect(pathAllowed(r, "/"), r).toBe(false);
    }
  });

  it("new roles get only the permissions for their work", () => {
    expect(can("quality", "recordQc")).toBe(true);
    expect(can("buyer", "importAuction")).toBe(false); // it posts lots at cost, so a buyer goes through approval
    expect(can("planner", "editProduction")).toBe(true);
    expect(can("factory", "recordMuster")).toBe(true);
    for (const r of ["buyer", "planner", "factory", "quality"] as const) {
      expect(can(r, "editSettings"), r).toBe(false);
      expect(can(r, "viewFinance"), r).toBe(false);
    }
  });
});

describe("view as", () => {
  it("lists the nine views", () => {
    expect(VIEWS.map((v) => v.label)).toEqual(["Director", "Finance", "Sales", "Tea buyer", "Production planner", "Factory", "Quality", "Warehouse", "Customer"]);
  });

  it("a preview token is its own kind of token", async () => {
    const t = await signPreview({ uid: 1, view: "sales" });
    expect(await verifyPreview(t)).toMatchObject({ uid: 1, view: "sales" });
    expect(await verifySession(t)).toBeNull();
    expect(await verifyPortal(t)).toBeNull();
    expect(await verifyPreview(await signSession({ uid: 1, role: "director", name: "D", v: 1 }))).toBeNull();
  });

  it("only a director's own preview changes the view", () => {
    expect(resolveView({ id: 1, role: "director" }, { uid: 1, view: "sales" })).toEqual({ kind: "role", role: "sales", preview: true });
    expect(resolveView({ id: 1, role: "director" }, { uid: 1, view: "customer:7" })).toEqual({ kind: "customer", customerId: 7, preview: true });
    // Someone else's cookie, a non-director, or nonsense: the user's own role.
    expect(resolveView({ id: 2, role: "director" }, { uid: 1, view: "sales" })).toEqual({ kind: "role", role: "director", preview: false });
    expect(resolveView({ id: 3, role: "sales" }, { uid: 3, view: "director" })).toEqual({ kind: "role", role: "sales", preview: false });
    expect(resolveView({ id: 1, role: "director" }, { uid: 1, view: "root" })).toEqual({ kind: "role", role: "director", preview: false });
    expect(resolveView({ id: 1, role: "director" }, { uid: 1, view: "customer:x" })).toEqual({ kind: "role", role: "director", preview: false });
    expect(resolveView({ id: 1, role: "director" }, null)).toEqual({ kind: "role", role: "director", preview: false });
  });

  it("the customer preview is read-only", () => {
    expect(() => assertNotPreview({ preview: true })).toThrow("This is a preview, so nothing can be changed.");
    expect(() => assertNotPreview({ preview: false })).not.toThrow();
  });
});
