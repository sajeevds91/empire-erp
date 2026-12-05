import { round3, round4 } from "./money";

/**
 * OKLO Smart Auction "General Report" rows.
 *
 * The export is the main source: the API undercounts rows and leaves warehouse
 * fields empty, so V1 imports the exported file and reconciles row counts.
 * Column names vary between exports, so each field accepts several headers.
 */

export interface AuctionRow {
  saleNo: string;
  saleDate: string; // YYYY-MM-DD
  broker: string;
  brokerLot: string;
  garden?: string;
  grade?: string;
  invoiceNo?: string;
  packages?: number;
  kg?: number;
  pricePerKg?: number;
  buyer?: string;
  warehouse?: string;
  status: "sold" | "unsold" | "withdrawn";
}

const ALIASES: Record<keyof Omit<AuctionRow, "status">, string[]> = {
  saleNo: ["sale no", "sale number", "sale", "saleno"],
  saleDate: ["sale date", "auction date", "date"],
  broker: ["broker", "broker name", "broker code"],
  brokerLot: ["broker lot", "broker lot no", "lot no", "lot number", "lot"],
  garden: ["garden", "mark", "garden mark", "factory", "estate"],
  grade: ["grade"],
  invoiceNo: ["invoice", "invoice no", "inv no"],
  packages: ["packages", "pkgs", "no of packages", "bags"],
  kg: ["total kg", "net kg", "kg", "quantity", "qty kg", "total weight", "net weight"],
  pricePerKg: ["price", "price per kg", "price/kg", "rate", "sold price", "usd/kg"],
  buyer: ["buyer", "buyer name", "buyer code"],
  warehouse: ["warehouse", "ware house", "wh"],
};

const STATUS_HEADERS = ["status", "lot status", "sold/unsold"];

export const normHeader = (h: unknown) =>
  String(h ?? "")
    .toLowerCase()
    .replace(/[._\-()#]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Maps each field to a column index, or reports which required headers are missing. */
export function mapHeaders(headers: unknown[]) {
  const norm = headers.map(normHeader);
  const index: Partial<Record<keyof AuctionRow, number>> = {};
  for (const [field, names] of Object.entries(ALIASES)) {
    const i = names.map((n) => norm.indexOf(n)).find((x) => x >= 0);
    if (i !== undefined) index[field as keyof AuctionRow] = i;
  }
  const s = STATUS_HEADERS.map((n) => norm.indexOf(n)).find((x) => x >= 0);
  if (s !== undefined) index.status = s;
  const required: (keyof AuctionRow)[] = ["saleNo", "broker", "brokerLot"];
  const missing = required.filter((f) => index[f] === undefined);
  return { index, missing };
}

export function toNumber(v: unknown): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  const n = Number(String(v).replace(/[,\s$]/g, ""));
  return Number.isFinite(n) ? n : undefined;
}

export function toIsoDate(v: unknown): string | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  if (typeof v === "number" && v > 20000 && v < 80000) {
    // Excel serial date
    return new Date(Math.round((v - 25569) * 86400 * 1000)).toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); // day first, as in Kenya and Sri Lanka
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return undefined;
}

export interface ParseResult {
  rows: AuctionRow[];
  rejected: { row: number; reason: string }[];
}

/**
 * Turns raw sheet rows (first row = headers) into auction rows.
 * `defaultSaleDate` is used when the export has no date column.
 */
export function parseGeneralReport(table: unknown[][], defaultSaleDate?: string): ParseResult {
  const headerRow = table.findIndex((r) => mapHeaders(r).missing.length === 0);
  if (headerRow < 0) {
    const { missing } = mapHeaders(table[0] ?? []);
    throw new Error(`Could not find the header row. Missing columns: ${missing.join(", ")}.`);
  }
  const { index } = mapHeaders(table[headerRow]);
  const get = (r: unknown[], f: keyof AuctionRow) => (index[f] === undefined ? undefined : r[index[f]!]);
  const str = (v: unknown) => (v === null || v === undefined ? undefined : String(v).trim() || undefined);

  const rows: AuctionRow[] = [];
  const rejected: ParseResult["rejected"] = [];
  table.slice(headerRow + 1).forEach((r, i) => {
    const rowNo = headerRow + i + 2; // 1-based, as Excel shows it
    if (!r || r.every((c) => c === null || c === undefined || String(c).trim() === "")) return;
    const saleNo = str(get(r, "saleNo"));
    const broker = str(get(r, "broker"));
    const brokerLot = str(get(r, "brokerLot"));
    if (!saleNo || !broker || !brokerLot) {
      rejected.push({ row: rowNo, reason: "Missing sale no, broker or broker lot." });
      return;
    }
    const saleDate = toIsoDate(get(r, "saleDate")) ?? defaultSaleDate;
    if (!saleDate) {
      rejected.push({ row: rowNo, reason: "No sale date in the row and none given for the import." });
      return;
    }
    const price = toNumber(get(r, "pricePerKg"));
    const buyer = str(get(r, "buyer"));
    const rawStatus = normHeader(get(r, "status"));
    const status: AuctionRow["status"] = rawStatus.includes("withdr")
      ? "withdrawn"
      : rawStatus.includes("unsold") || rawStatus === "out" || (!price && !buyer)
        ? "unsold"
        : "sold";
    const kg = toNumber(get(r, "kg"));
    rows.push({
      saleNo,
      saleDate,
      broker,
      brokerLot,
      garden: str(get(r, "garden")),
      grade: str(get(r, "grade")),
      invoiceNo: str(get(r, "invoiceNo")),
      packages: toNumber(get(r, "packages")),
      kg: kg === undefined ? undefined : round3(kg),
      pricePerKg: price,
      buyer,
      warehouse: str(get(r, "warehouse")),
      status,
    });
  });
  return { rows, rejected };
}

export interface LandedCostSettings {
  /** Tea Board of Kenya export levy, % of auction value (0.8% from 1 May 2026). */
  levyPct: number;
  /** Buyer's brokerage, % of auction value. */
  brokeragePct: number;
  /** Warehouse handling and transport to the factory, per kg. */
  handlingPerKg: number;
}

export const DEFAULT_LANDED_COST: LandedCostSettings = {
  levyPct: 0.8,
  brokeragePct: 0.5,
  handlingPerKg: 0.02,
};

export function landedCost(pricePerKg: number, s: LandedCostSettings) {
  const levyPerKg = round4((pricePerKg * s.levyPct) / 100);
  const brokeragePerKg = (pricePerKg * s.brokeragePct) / 100;
  return { levyPerKg, costPerKg: round4(pricePerKg + levyPerKg + brokeragePerKg + s.handlingPerKg) };
}

/** True when the row's buyer is one of our buyer names or codes (case and spacing ignored). */
export function isOurBuyer(buyer: string | undefined, ourBuyers: string[]) {
  if (!buyer) return false;
  const b = normHeader(buyer);
  return ourBuyers.some((o) => normHeader(o) === b);
}
