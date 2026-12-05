import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { PageHead, Panel, Pill, shortDate, Table, type Tone } from "@/app/_ui/ui";
import { listBlends } from "@/services/blends";
import { listCustomers, listSamples } from "@/services/customers";
import { newSampleAction, updateSampleAction } from "@/app/actions/erp";

export const metadata = { title: "Samples" };

const SAMPLE_TONE: Record<string, Tone> = { requested: "warn", sent: "info", approved: "good", rejected: "bad" };

export default async function SamplesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const [rows, customers, blends] = await Promise.all([listSamples(db), listCustomers(db), listBlends(db)]);
  const editable = can(u.role, "editCustomers");
  return (
    <>
      <PageHead title="Samples" lede="Samples sent to buyers, with the courier reference and what they said." />
      <Flash sp={sp} />
      <Table>
        <thead>
          <tr>
            <th>Logged</th>
            <th>Customer</th>
            <th>Sample</th>
            <th>Status</th>
            {editable && <th>Update</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ sample: s, customer, blend }) => (
            <tr key={s.id}>
              <td className="nowrap">{shortDate(s.createdAt.toISOString().slice(0, 10))}</td>
              <td>{customer.name}</td>
              <td>
                {s.description}
                {blend && <div className="small muted">{blend.code}</div>}
                {s.feedback && <div className="small">&ldquo;{s.feedback}&rdquo;</div>}
              </td>
              <td>
                <Pill tone={SAMPLE_TONE[s.status]}>{s.status}</Pill>
                {s.courierRef && <div className="small muted">{s.courierRef}</div>}
              </td>
              {editable && (
                <td>
                  <form action={updateSampleAction} className="inline">
                    <input type="hidden" name="id" value={s.id} />
                    <select name="status" defaultValue={s.status} aria-label="Status">
                      <option>requested</option>
                      <option>sent</option>
                      <option>approved</option>
                      <option>rejected</option>
                    </select>
                    <input name="courierRef" placeholder="Courier ref" aria-label="Courier ref" defaultValue={s.courierRef ?? ""} style={{ width: 110 }} />
                    <input name="sentOn" type="date" aria-label="Sent on" defaultValue={s.sentOn ?? ""} />
                    <input name="feedback" placeholder="Feedback" aria-label="Feedback" defaultValue={s.feedback ?? ""} />
                    <button className="small secondary">Save</button>
                  </form>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
      {editable && (
        <Panel title="Log a sample">
          <form action={newSampleAction} className="inline">
            <label>
              Customer
              <select name="customerId">
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Blend
              <select name="blendId">
                <option value="">None</option>
                {blends.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ flex: 1 }}>
              Description
              <input name="description" required />
            </label>
            <button>Log sample</button>
          </form>
        </Panel>
      )}
    </>
  );
}
