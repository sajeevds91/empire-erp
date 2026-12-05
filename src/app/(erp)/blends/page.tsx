import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash, fmt } from "@/app/_ui/flash";
import { PageHead, Panel, Pill, Table } from "@/app/_ui/ui";
import { listBlends, listStandards } from "@/services/blends";
import { saveStandardAction } from "@/app/actions/erp";
import { BlendForm } from "./blend-form";

export const metadata = { title: "Blends" };

const BLEND_TONE = { approved: "good", rejected: "bad", pending_approval: "warn", draft: "" } as const;

export default async function BlendsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const [blends, standards] = await Promise.all([listBlends(db), listStandards(db)]);
  return (
    <>
      <PageHead title="Blends" lede="Recipes built from tea standards. A blend can be sold and produced only once it is approved." />
      <Flash sp={sp} />
      <Table>
        <thead>
          <tr>
            <th>Code</th>
            <th>Name</th>
            <th>Type</th>
            <th className="n">Version</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {blends.map((b) => (
            <tr key={b.id}>
              <td>
                <Link href={`/blends/${b.id}`}>{b.code}</Link>
              </td>
              <td>{b.name}</td>
              <td>{b.productType === "teabag" ? "Tea bags" : "Bulk"}</td>
              <td className="n">{b.version}</td>
              <td>
                <Pill tone={BLEND_TONE[b.status as keyof typeof BLEND_TONE] ?? ""}>{b.status.replace("_", " ")}</Pill>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      {can(u.role, "editBlends") && (
        <>
          <Panel title="New blend">
            <BlendForm standards={standards} />
          </Panel>
          <h2>Tea standards</h2>
          <Table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Grade</th>
                <th className="n">Estimate a kg</th>
              </tr>
            </thead>
            <tbody>
              {standards.map((s) => (
                <tr key={s.id}>
                  <td>{s.code}</td>
                  <td>{s.name}</td>
                  <td>{s.grade}</td>
                  <td className="n">{fmt(s.estimatePerKg, 3)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Panel title="Add a standard">
            <form action={saveStandardAction} className="inline">
              <label>
                Code
                <input name="code" required />
              </label>
              <label>
                Name
                <input name="name" required />
              </label>
              <label>
                Grade
                <input name="grade" />
              </label>
              <label>
                Estimate a kg
                <input name="estimate" style={{ width: 90 }} />
              </label>
              <button>Add standard</button>
            </form>
          </Panel>
        </>
      )}
    </>
  );
}
