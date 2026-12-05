import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash, fmt } from "@/app/_ui/flash";
import { listBlends, listStandards } from "@/services/blends";
import { saveStandardAction } from "@/app/actions/erp";
import { BlendForm } from "./blend-form";

export default async function BlendsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const [blends, standards] = await Promise.all([listBlends(db), listStandards(db)]);
  return (
    <>
      <h1>Blends</h1>
      <Flash sp={sp} />
      <table>
        <thead><tr><th>Code</th><th>Name</th><th>Type</th><th>Version</th><th>Status</th></tr></thead>
        <tbody>
          {blends.map((b) => (
            <tr key={b.id}>
              <td><Link href={`/blends/${b.id}`}>{b.code}</Link></td><td>{b.name}</td><td>{b.productType}</td><td>{b.version}</td>
              <td><span className={`badge ${b.status === "approved" ? "good" : b.status === "rejected" ? "bad" : "warn"}`}>{b.status.replace("_", " ")}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      {can(u.role, "editBlends") && (
        <>
          <h2>New blend</h2>
          <div className="card"><BlendForm standards={standards} /></div>
          <h2>Tea standards</h2>
          <table>
            <thead><tr><th>Code</th><th>Name</th><th>Grade</th><th className="n">Estimate/kg</th></tr></thead>
            <tbody>{standards.map((s) => <tr key={s.id}><td>{s.code}</td><td>{s.name}</td><td>{s.grade}</td><td className="n">{fmt(s.estimatePerKg, 3)}</td></tr>)}</tbody>
          </table>
          <form action={saveStandardAction} className="inline card">
            <label>Code<input name="code" required /></label>
            <label>Name<input name="name" required /></label>
            <label>Grade<input name="grade" /></label>
            <label>Estimate per kg<input name="estimate" size={8} /></label>
            <button>Add standard</button>
          </form>
        </>
      )}
    </>
  );
}
