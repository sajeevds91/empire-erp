import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash, fmt } from "@/app/_ui/flash";
import { num, PageHead, Pill, shortDate, Table } from "@/app/_ui/ui";
import { listStandards } from "@/services/blends";
import { listLots } from "@/services/lots";
import { assignStandardAction, qcAction } from "@/app/actions/erp";

export const metadata = { title: "Auction and stock" };

const QC_TONE = { passed: "good", failed: "bad", hold: "warn", pending: "warn" } as const;

export default async function LotsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const all = sp.all === "1";
  const [rows, standards] = await Promise.all([listLots(db, { inStockOnly: !all }), listStandards(db)]);
  const canQc = can(u.role, "recordQc");
  const kgLeft = rows.reduce((s, r) => s + r.lot.remainingKg, 0);
  return (
    <>
      <PageHead
        title="Auction and stock"
        lede={`${num(kgLeft)} kg in ${rows.length} lots, oldest first: the order stock is issued in. Only lots that passed QC can be allocated.`}
        actions={
          <div className="row">
            <Link className="btn secondary small" href={all ? "/lots" : "/lots?all=1"}>
              {all ? "Only lots with stock" : "Include used-up lots"}
            </Link>
            {can(u.role, "importAuction") && (
              <Link className="btn small" href="/lots/import">
                Import a sale report
              </Link>
            )}
          </div>
        }
      />
      <Flash sp={sp} />
      <Table>
        <thead>
          <tr>
            <th>Sale</th>
            <th>Broker lot</th>
            <th>Garden and grade</th>
            <th>Standard</th>
            <th className="n">Kg left</th>
            <th className="n">Cost a kg</th>
            <th>QC</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ lot, standard }) => (
            <tr key={lot.id}>
              <td className="nowrap">
                {lot.saleNo ?? lot.source}
                <div className="small muted">{shortDate(lot.saleDate, true)}</div>
              </td>
              <td>
                {lot.broker} {lot.brokerLot}
              </td>
              <td>
                {lot.garden}
                <div className="small muted">{lot.grade}</div>
              </td>
              <td>
                {canQc ? (
                  <form action={assignStandardAction} className="inline">
                    <input type="hidden" name="lotId" value={lot.id} />
                    <select name="standardId" defaultValue={lot.standardId ?? ""} aria-label={`Standard for lot ${lot.brokerLot}`}>
                      <option value="">None</option>
                      {standards.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.code}
                        </option>
                      ))}
                    </select>
                    <button className="small secondary">Set</button>
                  </form>
                ) : (
                  (standard?.code ?? "–")
                )}
              </td>
              <td className="n">
                {num(lot.remainingKg)}
                <div className="small muted">of {num(lot.totalKg)}</div>
              </td>
              <td className="n">
                {fmt(lot.costPerKg, 3)}
                <div className="small muted">auction {fmt(lot.auctionPricePerKg, 2)}</div>
              </td>
              <td>
                <Pill tone={QC_TONE[lot.qcStatus as keyof typeof QC_TONE] ?? ""}>{lot.qcStatus}</Pill>
                {canQc && (
                  <form action={qcAction} className="inline" style={{ marginTop: 6 }}>
                    <input type="hidden" name="lotId" value={lot.id} />
                    <select name="result" defaultValue="passed" aria-label="QC result">
                      <option>passed</option>
                      <option>hold</option>
                      <option>failed</option>
                    </select>
                    <input name="moisture" placeholder="Moisture %" aria-label="Moisture %" style={{ width: 96 }} />
                    <button className="small secondary">Save</button>
                  </form>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </>
  );
}
