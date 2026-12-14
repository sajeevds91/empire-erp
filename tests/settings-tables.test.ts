import { describe, expect, it } from "vitest";
import { DEFAULT_PAYROLL_RATES, parsePayrollRates } from "@/domain/payroll";
import { DEFAULT_LICENCES, parseLicences } from "@/domain/compliance";

describe("payroll rate table typed into Settings", () => {
  it("accepts the default table and sorts by date", () => {
    const later = { ...DEFAULT_PAYROLL_RATES[0], validFrom: "2027-07-01" };
    const out = parsePayrollRates(JSON.stringify([later, DEFAULT_PAYROLL_RATES[0]]));
    expect(out.map((r) => r.validFrom)).toEqual([DEFAULT_PAYROLL_RATES[0].validFrom, "2027-07-01"]);
  });
  it("rejects bands that do not rise or a missing top band", () => {
    const bad = { ...DEFAULT_PAYROLL_RATES[0], payeBands: [{ upTo: 30000, ratePct: 10 }, { upTo: 20000, ratePct: 25 }, { upTo: null, ratePct: 30 }] };
    expect(() => parsePayrollRates(JSON.stringify([bad]))).toThrow(/must rise/);
    const noTop = { ...DEFAULT_PAYROLL_RATES[0], payeBands: [{ upTo: 30000, ratePct: 10 }] };
    expect(() => parsePayrollRates(JSON.stringify([noTop]))).toThrow(/must rise/);
  });
  it("rejects bad JSON, empty tables and negative rates", () => {
    expect(() => parsePayrollRates("{")).toThrow(/not valid JSON/);
    expect(() => parsePayrollRates("[]")).toThrow(/at least one/);
    expect(() => parsePayrollRates(JSON.stringify([{ ...DEFAULT_PAYROLL_RATES[0], shifPct: -1 }]))).toThrow(/shifPct/);
  });
});

describe("licence renewals typed into Settings", () => {
  it("round-trips the defaults and keeps commas in the title", () => {
    const text = DEFAULT_LICENCES.map((l) => `${l.code}, ${l.title}, ${l.authority}, ${l.dueOn}`).join("\n");
    expect(parseLicences(text)).toEqual(DEFAULT_LICENCES);
  });
  it("names the line that is wrong", () => {
    expect(() => parseLicences("licence_x, Title, KRA, 31/12/2026")).toThrow(/line 1.*YYYY-MM-DD/);
    expect(() => parseLicences("ok_one, A, B, 2027-01-01\nBad Code, A, B, 2027-01-01")).toThrow(/line 2/);
  });
});
