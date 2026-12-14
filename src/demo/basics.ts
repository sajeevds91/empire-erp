import { count } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customers, lots, packSizes, stockMovements, teaStandards } from "@/db/schema";
import { landedCost, DEFAULT_LANDED_COST } from "@/domain/auction";
import { addDays, daysBetween } from "@/domain/dates";
import { DEFAULT_PACK_SIZES } from "@/domain/packs";
import { newPortalToken } from "@/services/agent";
import { decideBlend, saveBlend, submitBlend } from "@/services/blends";
import { kenyaCompanyId } from "@/services/company";
import { savePnl } from "@/services/pnl";

export const GARDENS = ["Kericho Hills", "Nandi Ridge", "Kisii Highlands", "Meru Slopes", "Nyambene Estate", "Sotik Valley"];

/** The day the fixed demo dates were written for; other days shift every date. */
export const BASE_DAY = "2026-12-05";

/**
 * The small demo set the service tests rely on: 5 standards, 10 lots over four
 * sales, three blends and four customers. Names and prices are made up. The
 * P&L figures are the May 2026 numbers from the operating reviews (see README),
 * entered as the starting benchmark. Pass today to move every date with it.
 */
export async function seedBasics(db: Db, today = BASE_DAY) {
  const shift = (d: string) => addDays(d, daysBetween(BASE_DAY, today));
  const [{ n }] = await db.select({ n: count() }).from(customers);
  if (n > 0) return { skipped: true };
  const companyId = await kenyaCompanyId(db);

  await db.insert(packSizes).values(DEFAULT_PACK_SIZES).onConflictDoNothing();

  const stds = await db
    .insert(teaStandards)
    .values([
      { code: "STD-BP1", name: "BP1 bright", grade: "BP1", estimatePerKg: 2.9 },
      { code: "STD-PF1", name: "PF1 coloury", grade: "PF1", estimatePerKg: 3.1 },
      { code: "STD-PD", name: "PD strong", grade: "PD", estimatePerKg: 2.6 },
      { code: "STD-D1", name: "Dust 1", grade: "D1", estimatePerKg: 2.4 },
      { code: "STD-FNGS", name: "Fannings (tea bag)", grade: "FNGS1", estimatePerKg: 2.2 },
    ])
    .returning();
  const sid = (code: string) => stds.find((s) => s.code === code)!.id;

  // Made-up auction lots over three sales, oldest first, priced in USD/kg.
  const lotRows: [string, string, string, string, string, number, number][] = [
    ["2026/40", "2026-10-06", "Broker A", "1021", "STD-BP1", 2400, 3.05],
    ["2026/40", "2026-10-06", "Broker A", "1022", "STD-PF1", 2100, 3.25],
    ["2026/40", "2026-10-06", "Broker B", "3310", "STD-PD", 3000, 2.7],
    ["2026/42", "2026-10-20", "Broker A", "1180", "STD-BP1", 2600, 2.85],
    ["2026/42", "2026-10-20", "Broker C", "5402", "STD-D1", 2800, 2.45],
    ["2026/42", "2026-10-20", "Broker B", "3388", "STD-FNGS", 3200, 2.2],
    ["2026/45", "2026-11-10", "Broker A", "1255", "STD-PF1", 2500, 3.0],
    ["2026/45", "2026-11-10", "Broker C", "5480", "STD-PD", 2900, 2.55],
    ["2026/45", "2026-11-10", "Broker B", "3420", "STD-FNGS", 3000, 2.1],
    ["2026/47", "2026-11-24", "Broker A", "1302", "STD-BP1", 2700, 2.75],
  ];
  for (const [saleNo, fixedDate, broker, brokerLot, std, kg, price] of lotRows) {
    const saleDate = shift(fixedDate);
    const { levyPerKg, costPerKg } = landedCost(price, DEFAULT_LANDED_COST);
    const [lot] = await db
      .insert(lots)
      .values({
        companyId,
        saleNo,
        saleDate,
        broker,
        brokerLot,
        garden: GARDENS[Number(brokerLot) % GARDENS.length],
        grade: stds.find((s) => s.code === std)!.grade,
        standardId: sid(std),
        packages: Math.round(kg / 60),
        totalKg: kg,
        remainingKg: kg,
        auctionPricePerKg: price,
        levyPerKg,
        costPerKg,
        warehouse: "Mombasa",
        qcStatus: saleNo === "2026/47" ? "pending" : "passed",
      })
      .returning();
    await db.insert(stockMovements).values({ lotId: lot.id, kind: "receipt", kg, by: "seed", reason: `Auction sale ${saleNo}` });
  }

  const bulk = await saveBlend(db, {
    code: "EK-STRONG",
    name: "Kenya strong bulk",
    productType: "bulk",
    components: [
      { standardId: sid("STD-BP1"), percent: 40 },
      { standardId: sid("STD-PF1"), percent: 30 },
      { standardId: sid("STD-PD"), percent: 30 },
    ],
  });
  const tb = await saveBlend(db, {
    code: "EK-TB-CLASSIC",
    name: "Classic tea bag blend",
    productType: "teabag",
    components: [
      { standardId: sid("STD-FNGS"), percent: 70 },
      { standardId: sid("STD-D1"), percent: 30 },
    ],
  });
  for (const id of [bulk, tb]) {
    await submitBlend(db, id);
    await decideBlend(db, id, true, "seed taster", "Demo approval");
  }
  await saveBlend(db, {
    code: "EK-BRIGHT",
    name: "Bright liquor bulk (draft)",
    productType: "bulk",
    components: [
      { standardId: sid("STD-BP1"), percent: 60 },
      { standardId: sid("STD-PF1"), percent: 40 },
    ],
  });

  await db.insert(customers).values([
    { code: "DEMO-PK", name: "Indus Leaf Traders", country: "Pakistan", currency: "USD", paymentTerms: "CAD", creditLimit: 250000, outstanding: 60000, phone: "+92 300 0000000", portalToken: newPortalToken() },
    { code: "DEMO-EG", name: "Nile Delta Packers", country: "Egypt", currency: "USD", paymentTerms: "LC 60", creditLimit: 150000, outstanding: 20000, overdue: 12000 },
    { code: "DEMO-UK", name: "Thamesbrook Tea Co", country: "United Kingdom", currency: "USD", paymentTerms: "CAD", creditLimit: 100000 },
    { code: "DEMO-SD", name: "Sahel Commodities", country: "Sudan", currency: "USD", paymentTerms: "Advance", creditHold: true },
  ]);

  // Kenya, May 2026, USD. Finance cost for the month = operating profit less net profit.
  await savePnl(db, {
    companyCode: "EKL",
    period: "2026-05",
    currency: "USD",
    source: "May 2026 EKL operating review",
    lines: {
      revenue: 1_750_000,
      gross_profit: 236_250,
      operating_profit: 98_000,
      finance_cost: 65_100,
      net_profit: 32_900,
      bulk_gp_per_kg: 0.56,
      teabag_gp_per_kg: 1.79,
      bulk_gp_pct: 16.9,
      teabag_gp_pct: 30.5,
      teabag_kg_share_pct: 10,
      receivables_provision_pct: 25.1,
      equity_to_assets_pct: 1.6,
      intercompany_payable: 1_330_000,
      break_even_revenue_annual: 24_000_000,
      revenue_run_rate_annual: 15_300_000,
    },
    ytdLines: { operating_profit: 51_000, finance_cost: 331_000, net_profit: -279_000 },
  });
  // Empire Teas (Sri Lanka), May 2026, LKR millions.
  await savePnl(db, {
    companyCode: "ETL",
    period: "2026-05",
    currency: "LKR m",
    source: "May 2026 Empire Teas management accounts review",
    lines: {
      revenue: 2510,
      gross_profit: 321.28,
      operating_profit: 266.06,
      forex: 173.19,
      net_profit: 323.79,
      bulk_gp_pct: 9.2,
      teabag_gp_pct: 19.9,
    },
    ytdLines: { finance_cost_to_gp_pct: 36.5 },
  });
  return { skipped: false };
}
