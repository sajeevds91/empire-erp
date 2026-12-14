import { describe, expect, it } from "vitest";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/password";
import { can, cookieSecure, signSession, verifySession } from "@/lib/session-token";

describe("passwords", () => {
  it("hashes and verifies", async () => {
    const h = await hashPassword("correct horse battery");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("correct horse battery", h)).toBe(true);
    expect(await verifyPassword("wrong horse battery", h)).toBe(false);
    expect(passwordProblem("short")).not.toBeNull();
  });
});

describe("session tokens", () => {
  it("signs, verifies and rejects tampering or expiry", async () => {
    const t = await signSession({ uid: 1, role: "sales", name: "A", v: 1 });
    expect((await verifySession(t))?.uid).toBe(1);
    const [body, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ uid: 1, role: "director", name: "A", v: 1, exp: 9e9 })).toString("base64url");
    expect(await verifySession(`${forged}.${sig}`)).toBeNull();
    expect(await verifySession(`${body}.x${sig}`)).toBeNull();
    expect(await verifySession(await signSession({ uid: 1, role: "sales", name: "A", v: 1 }, -1))).toBeNull();
  });
  it("limits roles", () => {
    expect(can("sales", "overridePi")).toBe(false);
    expect(can("director", "overridePi")).toBe(true);
    expect(can("taster", "approveBlends")).toBe(true);
  });
});

describe("sign-in cookie Secure flag", () => {
  it("is Secure on https and on Vercel, not on plain http", () => {
    expect(cookieSecure({ forwardedProto: "https" })).toBe(true);
    expect(cookieSecure({ forwardedProto: "https,http" })).toBe(true);
    expect(cookieSecure({ forwardedProto: "http" })).toBe(false);
    expect(cookieSecure({ forwardedProto: null })).toBe(false);
    expect(cookieSecure({ forwardedProto: "http", onVercel: true })).toBe(true);
  });
  it("follows COOKIE_SECURE when set", () => {
    expect(cookieSecure({ forwardedProto: "http", override: "1" })).toBe(true);
    expect(cookieSecure({ forwardedProto: "https", override: "0" })).toBe(false);
    expect(cookieSecure({ forwardedProto: "https", override: "false", onVercel: true })).toBe(false);
  });
});
