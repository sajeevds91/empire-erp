import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash, fmt, fmtKg } from "@/app/_ui/flash";
import { costBlendById, getBlend, listStandards } from "@/services/blends";
import { decideBlendAction, submitBlendAction } from "@/app/actions/erp";
import { BlendForm } from "../blend-form";

export default async function BlendPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const u = await requireUser();
  const db = await getDb();
  const data = await getBlend(db, Number(id));
  if (!data) notFound();
  const { blend, components } = data;
  const kg = Number(sp.kg) > 0 ? Number(sp.kg) : 10000;
  const cost = await costBlendById(db, blend.id, kg);
  const standards = await listStandards(db);
  return (
    <>
      <h1>{blend.code} · {blend.name} <span className="badge">{blend.status.replace("_", " ")}</span></h1>
      <Flash sp={sp} />
      <p className="muted">
        {blend.productType === "teabag" ? "Tea bags" : "Bulk"}, version {blend.version}
        {blend.approvedBy && `, approved by ${blend.approvedBy}`}
        {blend.tasterNotes && `. Taster: ${blend.tasterNotes}`}
      </p>
      <div className="card">
        <form className="inline noprint"><label>Cost for kg<input name="kg" defaultValue={kg} size={8} /></label><button className="secondary">Recost</button></form>
        <table>
          <thead><tr><th>Standard</th><th className="n">Share</th><th className="n">Kg</th><th className="n">Cost/kg</th><th>From stock</th></tr></thead>
          <tbody>
            {cost.components.map((c) => {
              const s = components.find((x) => x.c.standardId === c.standardId)?.s;
              return (
                <tr key={c.standardId}>
                  <td>{s?.code} · {s?.name}</td><td className="n">{c.percent}%</td><td className="n">{fmtKg(c.kgNeeded)}</td><td className="n">{fmt(c.costPerKg, 3)}</td>
                  <td>{c.allocations.length} lots{c.shortfallKg > 0 && <span className="badge warn"> short {fmtKg(c.shortfallKg)} kg{c.estimated ? ", estimated" : ", no estimate"}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p><strong>Blend cost {fmt(cost.costPerKg, 3)} per kg</strong> from FIFO lots{cost.usesEstimates && ", partly from estimates"}.</p>
      </div>
      <div className="noprint" style={{ display: "flex", gap: 8 }}>
        {can(u.role, "editBlends") && (blend.status === "draft" || blend.status === "rejected") && (
          <form action={submitBlendAction}><input type="hidden" name="id" value={blend.id} /><button>Send to taster</button></form>
        )}
        {can(u.role, "approveBlends") && blend.status === "pending_approval" && (
          <form action={decideBlendAction} className="inline">
            <input type="hidden" name="id" value={blend.id} />
            <label>Taster notes<input name="notes" size={40} /></label>
            <button name="decision" value="approve">Approve</button>
            <button name="decision" value="reject" className="danger">Reject</button>
          </form>
        )}
      </div>
      {can(u.role, "editBlends") && (
        <>
          <h2>Edit recipe</h2>
          <div className="card">
            <BlendForm standards={standards} blend={blend} components={components.map((c) => ({ standardId: c.c.standardId, percent: c.c.percent }))} />
          </div>
        </>
      )}
    </>
  );
}
