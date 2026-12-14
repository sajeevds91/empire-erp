import { describe, expect, it } from "vitest";
import { addDays, monthEnd, weekStart } from "@/domain/dates";
import {
  ageing,
  ageingBucket,
  cashFlowWeeks,
  checkBillApproval,
  checkPayment,
  dueDate,
  missingDocs,
  postCosting,
  promptPayments,
  tbkLevy,
  termsDays,
} from "@/domain/finance";
import { DEFAULT_PAYROLL_RATES, payeOnTaxable, payslip, ratesOn } from "@/domain/payroll";
import { complianceForPeriod } from "@/domain/compliance";

const rates = DEFAULT_PAYROLL_RATES[0];

describe("dates", () => {
  it("adds days, finds month ends and Mondays", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(monthEnd("2026-02-10")).toBe("2026-02-28");
    expect(weekStart("2026-12-05")).toBe("2026-11-30"); // a Saturday
  });
});

describe("TBK levy", () => {
  it("charges 0.8% of auction value on bulk and on large packs", () => {
    expect(tbkLevy({ productType: "bulk", packNetKg: 50, auctionValue: 10_000 })).toEqual({ exempt: false, levy: 80 });
    expect(tbkLevy({ productType: "teabag", packNetKg: 12, auctionValue: 10_000 }).levy).toBe(80);
  });
  it("exempts tea-bag packs of 10 kg or less", () => {
    expect(tbkLevy({ productType: "teabag", packNetKg: 4.8, auctionValue: 10_000 })).toEqual({ exempt: true, levy: 0 });
    expect(tbkLevy({ productType: "teabag", packNetKg: 10, auctionValue: 10_000 }).exempt).toBe(true);
  });
});

describe("export documents", () => {
  it("lists what is missing before a shipment can go", () => {
    expect(missingDocs({}).map((d) => d.code)).toHaveLength(5);
    expect(missingDocs({ commercial_invoice: {}, packing_list: {}, certificate_of_origin: {}, phytosanitary: {} }).map((d) => d.code)).toEqual(["tbk_export_permit"]);
  });
});

describe("receivables", () => {
  it("reads credit days from payment terms", () => {
    expect(termsDays("CAD")).toBe(0);
    expect(termsDays("LC 60")).toBe(60);
    expect(termsDays("Net 30 days")).toBe(30);
    expect(dueDate("2026-12-01", "LC 60")).toBe("2027-01-30");
  });
  it("ages open balances into the five buckets", () => {
    const today = "2026-12-05";
    expect(ageingBucket("2026-12-05", today)).toBe("current");
    expect(ageingBucket("2026-12-04", today)).toBe("1-30");
    expect(ageingBucket("2026-10-06", today)).toBe("31-60");
    expect(ageingBucket("2026-09-06", today)).toBe("61-90");
    expect(ageingBucket("2026-08-01", today)).toBe("90+");
    const a = ageing([{ dueOn: "2026-12-20", amount: 100 }, { dueOn: "2026-11-20", amount: 500, paid: 200 }, { dueOn: "2026-07-01", amount: 50, paid: 50 }], today);
    expect(a).toEqual({ current: 100, "1-30": 300, "31-60": 0, "61-90": 0, "90+": 0 });
  });
  it("takes part payments and refuses over-payment", () => {
    expect(checkPayment({ dueOn: "2026-12-01", amount: 1000, paid: 400 }, 600)).toEqual({ paid: 1000, settled: true });
    expect(checkPayment({ dueOn: "2026-12-01", amount: 1000 }, 300)).toEqual({ paid: 300, settled: false });
    expect(() => checkPayment({ dueOn: "2026-12-01", amount: 1000, paid: 900 }, 200)).toThrow(/more than the 100.00/);
    expect(() => checkPayment({ dueOn: "2026-12-01", amount: 1000 }, 0)).toThrow(/above 0/);
  });
});

describe("payables", () => {
  it("won't approve a bill without an eTIMS number", () => {
    expect(() => checkBillApproval({ etimsNo: "", amount: 100 })).toThrow(/eTIMS/);
    expect(() => checkBillApproval({ etimsNo: "  ", amount: 100 })).toThrow(/eTIMS/);
    expect(() => checkBillApproval({ etimsNo: "KRAMW0123", amount: 100 })).not.toThrow();
  });
  it("groups auction prompt payments by sale and broker, due 14 days after the sale", () => {
    const p = promptPayments([
      { saleNo: "48", saleDate: "2026-11-24", broker: "B1", totalKg: 1000, auctionPricePerKg: 3, levyPerKg: 0.024 },
      { saleNo: "48", saleDate: "2026-11-24", broker: "B1", totalKg: 500, auctionPricePerKg: 2, levyPerKg: 0.016 },
      { saleNo: "48", saleDate: "2026-11-24", broker: "B2", totalKg: 100, auctionPricePerKg: 2, levyPerKg: 0 },
    ]);
    expect(p).toHaveLength(2);
    expect(p[0]).toMatchObject({ broker: "B1", dueOn: "2026-12-08", kg: 1500, amount: 4032 });
  });
});

describe("cash-flow plan", () => {
  it("puts overdue items in week one and runs a closing balance", () => {
    const w = cashFlowWeeks(
      [
        { date: "2026-11-01", amount: 100, kind: "in", label: "overdue invoice" },
        { date: "2026-12-09", amount: 40, kind: "out", label: "prompt" },
        { date: "2026-12-16", amount: 500, kind: "in", label: "invoice" },
        { date: "2027-06-01", amount: 999, kind: "in", label: "too far" },
      ],
      "2026-12-05",
      8,
      1000,
    );
    expect(w).toHaveLength(8);
    expect(w[0]).toMatchObject({ weekOf: "2026-11-30", inflow: 100, outflow: 0, closing: 1100 });
    expect(w[1]).toMatchObject({ weekOf: "2026-12-07", outflow: 40, closing: 1060 });
    expect(w[2].inflow).toBe(500);
    expect(w[7].closing).toBe(1560);
  });
});

describe("pre vs post costing", () => {
  it("shows the margin lost to dearer tea and more labour", () => {
    const r = postCosting({ kg: 1000, revenue: 4000, preTea: 3000, postTea: 3100, preOther: 400, preLabour: 50, postLabour: 80 });
    expect(r).toMatchObject({ preMarginPct: 13.75, postMarginPct: 10.5, teaVariance: 100, labourVariance: 30 });
  });
});

describe("Kenyan payroll", () => {
  it("charges PAYE on the bands less relief, never below zero", () => {
    expect(payeOnTaxable(20_000, rates)).toBe(0);
    expect(payeOnTaxable(24_000, rates)).toBe(0);
    expect(payeOnTaxable(44_875, rates)).toBe(5845.85);
  });
  it("deducts NSSF, SHIF and the housing levy before PAYE", () => {
    const p = payslip(50_000, rates);
    expect(p).toMatchObject({ nssf: 3000, shif: 1375, housing: 750, taxable: 44_875, paye: 5845.85, net: 39_029.15 });
    expect(p.employerCost).toBe(50_000 + 3000 + 750);
  });
  it("caps NSSF at KES 6,480 each side", () => {
    const p = payslip(200_000, rates);
    expect(p.nssf).toBe(6480);
    expect(p.employerNssf).toBe(6480);
  });
  it("applies the SHIF minimum and handles zero pay", () => {
    expect(payslip(8_000, rates).shif).toBe(300);
    expect(payslip(0, rates)).toMatchObject({ gross: 0, shif: 0, paye: 0, net: 0 });
  });
  it("picks the rate table in force on the date", () => {
    const older = { ...rates, validFrom: "2025-01-01", nssfMaxEach: 4320 };
    expect(ratesOn([older, rates], "2026-12-31").nssfMaxEach).toBe(6480);
    expect(ratesOn([older, rates], "2025-06-30").nssfMaxEach).toBe(4320);
  });
});

describe("compliance calendar", () => {
  it("lists the monthly returns due next month and licences coming up", () => {
    const items = complianceForPeriod("2026-11");
    const codes = items.map((i) => i.code);
    for (const c of ["etims", "vat", "paye", "nssf", "shif", "housing_levy", "tbk_levy", "epza_return"]) expect(codes).toContain(c);
    expect(items.find((i) => i.code === "paye")?.dueOn).toBe("2026-12-09");
    expect(codes).toContain("licence_epz"); // 31 Dec 2026, within 45 days of 30 Nov
    expect(codes).not.toContain("licence_tbk");
  });
});
