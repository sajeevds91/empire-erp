import { getDb } from "@/db/client";
import { auctionImports } from "@/db/schema";
import { desc } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { Flash } from "@/app/_ui/flash";
import { getSetting } from "@/services/settings";
import { importAuctionAction } from "@/app/actions/erp";

export default async function ImportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  await requireUser("importAuction");
  const db = await getDb();
  const history = await db.select().from(auctionImports).orderBy(desc(auctionImports.id)).limit(20);
  const buyers = await getSetting(db, "ourBuyers");
  return (
    <>
      <h1>Import OKLO auction results</h1>
      <Flash sp={sp} />
      <div className="card">
        <p>
          Export the <strong>General Report</strong> from OKLO Smart Auction as Excel or CSV and upload it here. Every row
          goes into the price history. Rows bought by {buyers.join(" or ")} become stock lots at landed cost (price +
          0.8% TBK levy + brokerage + handling, set in Settings) and wait for QC. Importing the same file twice adds nothing.
        </p>
        <form action={importAuctionAction} className="inline">
          <label>File (.xlsx or .csv)<input type="file" name="file" accept=".xlsx,.csv" required /></label>
          <label>Sale date, if the file has none<input type="date" name="saleDate" /></label>
          <label>Row count OKLO shows<input name="expectedRows" inputMode="numeric" size={8} /></label>
          <button>Import</button>
        </form>
      </div>
      <h2>Previous imports</h2>
      <table>
        <thead><tr><th>When</th><th>File</th><th>Sale</th><th className="n">Rows</th><th className="n">New prices</th><th className="n">Our lots</th><th className="n">Duplicates</th><th>Rejected</th></tr></thead>
        <tbody>
          {history.map((h) => (
            <tr key={h.id}>
              <td>{h.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td><td>{h.fileName}</td><td>{h.saleNo}</td>
              <td className="n">{h.rowsRead}</td><td className="n">{h.pricesAdded}</td><td className="n">{h.lotsAdded}</td><td className="n">{h.duplicates}</td>
              <td className="muted">{h.rejected.slice(0, 5).map((r) => `${r.row ? `row ${r.row}: ` : ""}${r.reason}`).join("; ")}{h.rejected.length > 5 ? ` and ${h.rejected.length - 5} more` : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
