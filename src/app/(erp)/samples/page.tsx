import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { listBlends } from "@/services/blends";
import { listCustomers, listSamples } from "@/services/customers";
import { newSampleAction, updateSampleAction } from "@/app/actions/erp";

export default async function SamplesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const [rows, customers, blends] = await Promise.all([listSamples(db), listCustomers(db), listBlends(db)]);
  const editable = can(u.role, "editCustomers");
  return (
    <>
      <h1>Samples</h1>
      <Flash sp={sp} />
      <table>
        <thead><tr><th>Logged</th><th>Customer</th><th>Sample</th><th>Status and courier</th></tr></thead>
        <tbody>
          {rows.map(({ sample: s, customer, blend }) => (
            <tr key={s.id}>
              <td>{s.createdAt.toISOString().slice(0, 10)}</td>
              <td>{customer.name}</td>
              <td>{s.description}{blend && <div className="muted">{blend.code}</div>}</td>
              <td>
                {editable ? (
                  <form action={updateSampleAction} className="inline">
                    <input type="hidden" name="id" value={s.id} />
                    <select name="status" defaultValue={s.status}><option>requested</option><option>sent</option><option>approved</option><option>rejected</option></select>
                    <input name="courierRef" placeholder="Courier ref" defaultValue={s.courierRef ?? ""} size={12} />
                    <input name="sentOn" type="date" defaultValue={s.sentOn ?? ""} />
                    <input name="feedback" placeholder="Feedback" defaultValue={s.feedback ?? ""} />
                    <button className="secondary">Save</button>
                  </form>
                ) : (
                  <>{s.status} {s.courierRef}</>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editable && (
        <form action={newSampleAction} className="inline card" style={{ marginTop: 16 }}>
          <label>Customer<select name="customerId">{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label>Blend<select name="blendId"><option value="">–</option>{blends.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}</select></label>
          <label>Description<input name="description" required size={40} /></label>
          <button>Log sample</button>
        </form>
      )}
    </>
  );
}
