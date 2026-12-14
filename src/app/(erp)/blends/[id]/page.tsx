import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash, fmt } from "@/app/_ui/flash";
import { num, PageHead, Panel, Pill, Table } from "@/app/_ui/ui";
import { costBlendById, getBlend, listStandards } from "@/services/blends";
import { decideBlendAction, submitBlendAction } from "@/app/actions/erp";
import { BlendForm } from "../blend-form";

const BLEND_TONE = { approved: "good", rejected: "bad", pending_approval: "warn", draft: "" } as const;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return { title: `Blend ${(await params).id}` };
}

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
      <PageHead
        title={`${blend.code}, ${blend.name}`}
        lede={
          <>
            <Pill tone={BLEND_TONE[blend.status as keyof typeof BLEND_TONE] ?? ""}>{blend.status.replace("_", " ")}</Pill> {blend.productType === "teabag" ? "Tea bags" : "Bulk"}, version {blend.version}
            {blend.approvedBy && `, approved by ${blend.approvedBy}`}
            {blend.tasterNotes && `. Taster: ${blend.tasterNotes}`}
          </>
        }
      />
      <Flash sp={sp} />
      <Panel
        title={`Cost from stock, ${fmt(cost.costPerKg, 3)} a kg`}
        more={undefined}
      >
        <form className="inline noprint" style={{ marginBottom: 10 }}>
          <label>
            Cost it for kg
            <input name="kg" defaultValue={kg} style={{ width: 100 }} />
          </label>
          <button className="small secondary">Recost</button>
        </form>
        <Table>
          <thead>
            <tr>
              <th>Standard</th>
              <th className="n">Share</th>
              <th className="n">Kg</th>
              <th className="n">Cost a kg</th>
              <th>From stock</th>
            </tr>
          </thead>
          <tbody>
            {cost.components.map((c) => {
              const s = components.find((x) => x.c.standardId === c.standardId)?.s;
              return (
                <tr key={c.standardId}>
                  <td>
                    {s?.code}
                    <div className="small muted">{s?.name}</div>
                  </td>
                  <td className="n">{c.percent}%</td>
                  <td className="n">{num(c.kgNeeded)}</td>
                  <td className="n">{fmt(c.costPerKg, 3)}</td>
                  <td>
                    {c.allocations.length} lots
                    {c.shortfallKg > 0 && (
                      <div>
                        <Pill tone="warn">
                          Short {num(c.shortfallKg)} kg{c.estimated ? ", estimated" : ", no estimate"}
                        </Pill>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
        <p className="hint" style={{ marginBottom: 0 }}>
          Costed from the oldest lots first{cost.usesEstimates ? ", partly from standard estimates where stock runs short" : ""}.
        </p>
      </Panel>
      <div className="row noprint" style={{ margin: "12px 0" }}>
        {can(u.role, "editBlends") && (blend.status === "draft" || blend.status === "rejected") && (
          <form action={submitBlendAction}>
            <input type="hidden" name="id" value={blend.id} />
            <button>Send to the taster</button>
          </form>
        )}
        {can(u.role, "approveBlends") && blend.status === "pending_approval" && (
          <form action={decideBlendAction} className="inline">
            <input type="hidden" name="id" value={blend.id} />
            <label>
              Taster notes
              <input name="notes" size={40} />
            </label>
            <button name="decision" value="approve">
              Approve
            </button>
            <button name="decision" value="reject" className="danger">
              Reject
            </button>
          </form>
        )}
      </div>
      {can(u.role, "editBlends") && (
        <Panel title="Change the recipe">
          <BlendForm standards={standards} blend={blend} components={components.map((c) => ({ standardId: c.c.standardId, percent: c.c.percent }))} />
        </Panel>
      )}
    </>
  );
}
