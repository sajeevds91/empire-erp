import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash, fmt, fmtKg } from "@/app/_ui/flash";
import { listStandards } from "@/services/blends";
import { listLots } from "@/services/lots";
import { assignStandardAction, qcAction } from "@/app/actions/erp";

export default async function LotsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const all = sp.all === "1";
  const [rows, standards] = await Promise.all([listLots(db, { inStockOnly: !all }), listStandards(db)]);
  const canQc = can(u.role, "recordQc");
  return (
    <>
      <h1>Stock lots</h1>
      <Flash sp={sp} />
      <p>
        Oldest first: this is the order stock is issued in. Only lots that passed QC can be allocated.{" "}
        {can(u.role, "importAuction") && <Link href="/lots/import">Import an OKLO General Report</Link>} ·{" "}
        <Link href={all ? "/lots" : "/lots?all=1"}>{all ? "Only lots with stock" : "Show used-up lots too"}</Link>
      </p>
      <table>
        <thead>
          <tr><th>Sale / date</th><th>Broker lot</th><th>Garden · grade</th><th>Standard</th><th className="n">Kg left</th><th className="n">Cost/kg</th><th>QC</th></tr>
        </thead>
        <tbody>
          {rows.map(({ lot, standard }) => (
            <tr key={lot.id}>
              <td>{lot.saleNo ?? lot.source}<div className="muted">{lot.saleDate}</div></td>
              <td>{lot.broker} {lot.brokerLot}</td>
              <td>{lot.garden} · {lot.grade}</td>
              <td>
                {canQc ? (
                  <form action={assignStandardAction} className="inline">
                    <input type="hidden" name="lotId" value={lot.id} />
                    <select name="standardId" defaultValue={lot.standardId ?? ""}>
                      <option value="">–</option>
                      {standards.map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}
                    </select>
                    <button className="secondary">Set</button>
                  </form>
                ) : (standard?.code ?? "–")}
              </td>
              <td className="n">{fmtKg(lot.remainingKg)}<div className="muted">of {fmtKg(lot.totalKg)}</div></td>
              <td className="n">{fmt(lot.costPerKg, 3)}<div className="muted">auction {fmt(lot.auctionPricePerKg, 2)}</div></td>
              <td>
                <span className={`badge ${lot.qcStatus === "passed" ? "good" : lot.qcStatus === "failed" ? "bad" : "warn"}`}>{lot.qcStatus}</span>
                {canQc && (
                  <form action={qcAction} className="inline" style={{ marginTop: 4 }}>
                    <input type="hidden" name="lotId" value={lot.id} />
                    <select name="result" defaultValue="passed"><option>passed</option><option>hold</option><option>failed</option></select>
                    <input name="moisture" placeholder="Moisture %" size={8} />
                    <button className="secondary">Save</button>
                  </form>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
