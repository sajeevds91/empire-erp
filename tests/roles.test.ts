import { describe, expect, it } from "vitest";
import { pathAllowed, roleHome } from "@/lib/role-paths";
import { can } from "@/lib/session-token";

describe("the accounts role", () => {
  it("only reaches finance, its own account and files", () => {
    for (const p of ["/orders", "/", "/settings", "/customers/3", "/lots/standards", "/api/agent/catalog", "/financex"]) expect(pathAllowed("accounts", p), p).toBe(false);
    for (const p of ["/finance", "/finance/quickbooks", "/account", "/api/files/demo/x"]) expect(pathAllowed("accounts", p), p).toBe(true);
    expect(roleHome("accounts")).toBe("/finance");
  });
  it("leaves every other role alone", () => {
    for (const r of ["director", "sales", "coordinator", "taster", "warehouse"] as const) {
      expect(pathAllowed(r, "/orders")).toBe(true);
      expect(pathAllowed(r, "/finance/quickbooks")).toBe(true);
      expect(roleHome(r)).toBe(r === "warehouse" ? "/warehouse" : r === "sales" ? "/sales/my" : "/");
    }
  });
  it("can see finance and sync QuickBooks, but not manage the connection", () => {
    expect(can("accounts", "viewFinance")).toBe(true);
    expect(can("accounts", "syncQuickBooks")).toBe(true);
    expect(can("accounts", "manageQuickBooks")).toBe(false);
    expect(can("director", "manageQuickBooks")).toBe(true);
    expect(can("sales", "viewQuickBooks")).toBe(false);
  });
});
