import ExcelJS from "exceljs";
import type { Db } from "@/db/client";
import { auctionImports, auctionPrices, lots, stockMovements } from "@/db/schema";
import { isOurBuyer, landedCost, parseGeneralReport } from "@/domain/auction";
import { getSetting } from "./settings";

/** Reads the first sheet of an .xlsx, or a .csv, into rows of cells. */
export async function readTable(fileName: string, data: ArrayBuffer): Promise<unknown[][]> {
  if (fileName.toLowerCase().endsWith(".csv")) return parseCsv(new TextDecoder().decode(data));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("The workbook has no sheets.");
  const out: unknown[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const cells: unknown[] = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      const v = cell.value as unknown;
      cells[col - 1] =
        v && typeof v === "object" && !(v instanceof Date)
          ? ((v as { result?: unknown; text?: unknown }).result ?? (v as { text?: unknown }).text ?? null)
          : v;
    });
    out.push(cells);
  });
  return out;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export interface ImportReport {
  rowsRead: number;
  pricesAdded: number;
  lotsAdded: number;
  duplicates: number;
  ourLotsSeen: number;
  rejected: { row: number; reason: string }[];
  saleNos: string[];
  /** Filled in when the person gives the row count OKLO shows on screen. */
  expectedRows?: number;
  countMatches?: boolean;
}

/**
 * Imports an OKLO General Report.
 * - every row goes into the weekly price history (all buyers);
 * - rows bought by us become stock lots, costed at landed cost, waiting for QC;
 * - the key sale no + broker + broker lot stops the same lot coming in twice.
 */
export async function importGeneralReport(
  db: Db,
  input: { fileName: string; table: unknown[][]; defaultSaleDate?: string; expectedRows?: number; by: string; companyId: number },
): Promise<ImportReport> {
  const { rows, rejected } = parseGeneralReport(input.table, input.defaultSaleDate);
  const ourBuyers = await getSetting(db, "ourBuyers");
  const lc = await getSetting(db, "landedCost");
  const report: ImportReport = {
    rowsRead: rows.length + rejected.length,
    pricesAdded: 0,
    lotsAdded: 0,
    duplicates: 0,
    ourLotsSeen: 0,
    rejected: [...rejected],
    saleNos: [...new Set(rows.map((r) => r.saleNo))],
  };

  await db.transaction(async (tx) => {
    for (const r of rows) {
      const added = await tx
        .insert(auctionPrices)
        .values({
          saleNo: r.saleNo,
          saleDate: r.saleDate,
          broker: r.broker,
          brokerLot: r.brokerLot,
          garden: r.garden,
          grade: r.grade,
          buyer: r.buyer,
          kg: r.kg,
          pricePerKg: r.pricePerKg,
          status: r.status,
        })
        .onConflictDoNothing()
        .returning({ id: auctionPrices.id });
      if (added.length) report.pricesAdded++;
      else report.duplicates++;

      if (r.status !== "sold" || !isOurBuyer(r.buyer, ourBuyers)) continue;
      report.ourLotsSeen++;
      if (!r.kg || !r.pricePerKg) {
        report.rejected.push({ row: 0, reason: `Our lot ${r.broker}/${r.brokerLot} has no kg or price; not added to stock.` });
        continue;
      }
      const { levyPerKg, costPerKg } = landedCost(r.pricePerKg, lc);
      const lot = await tx
        .insert(lots)
        .values({
          companyId: input.companyId,
          source: "auction",
          saleNo: r.saleNo,
          saleDate: r.saleDate,
          broker: r.broker,
          brokerLot: r.brokerLot,
          garden: r.garden,
          grade: r.grade,
          invoiceNo: r.invoiceNo,
          packages: r.packages,
          totalKg: r.kg,
          remainingKg: r.kg,
          auctionPricePerKg: r.pricePerKg,
          levyPerKg,
          costPerKg,
          warehouse: r.warehouse,
          qcStatus: "pending",
        })
        .onConflictDoNothing()
        .returning({ id: lots.id });
      if (lot.length) {
        report.lotsAdded++;
        await tx.insert(stockMovements).values({ lotId: lot[0].id, kind: "receipt", kg: r.kg, by: input.by, reason: `Auction sale ${r.saleNo}` });
      }
    }
    if (input.expectedRows !== undefined) {
      report.expectedRows = input.expectedRows;
      report.countMatches = input.expectedRows === report.rowsRead;
    }
    await tx.insert(auctionImports).values({
      fileName: input.fileName,
      saleNo: report.saleNos.join(", ") || null,
      rowsRead: report.rowsRead,
      pricesAdded: report.pricesAdded,
      lotsAdded: report.lotsAdded,
      duplicates: report.duplicates,
      rejected: report.rejected,
      by: input.by,
    });
  });
  return report;
}
