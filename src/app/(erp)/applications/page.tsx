import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { num, PageHead, Pill, shortDate, Table } from "@/app/_ui/ui";
import { listApplications } from "@/services/applications";
import { approveApplicationAction, rejectApplicationAction } from "@/app/actions/portal";

export const metadata = { title: "Applications" };

const KIND_LABEL: Record<string, string> = {
  competitor: "Competitor",
  info_seeker: "Information seeker",
  domain: "Email domain",
  company: "Company name",
  phone: "Phone number",
  email: "Email address",
};

const QUAL_LABEL: Record<string, string> = {
  annual_volume_kg: "Volume a year",
  destination_port: "Destination port",
  buying_timeline: "When they buy",
  current_supplier: "Buys from today",
  products: "Products",
  pack_sizes: "Pack sizes",
};

function qualRows(q: Record<string, unknown>) {
  return Object.entries(q)
    .filter(([k]) => k !== "answeredAt")
    .map(([k, v]) => [QUAL_LABEL[k] ?? k.replace(/_/g, " "), k === "annual_volume_kg" && typeof v === "number" ? `${num(v)} kg` : String(v)] as const);
}

/** New buyers from the public sign-up page, waiting for sales to open an account or turn them down. */
export default async function ApplicationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const apps = await listApplications(await getDb());
  const open = apps.filter((a) => a.status === "pending" || a.status === "held");
  const decided = apps.filter((a) => a.status === "approved" || a.status === "rejected");
  const editable = can(u.role, "editCustomers");
  return (
    <>
      <PageHead
        title="Applications"
        lede={
          <>
            Buyers who signed up on the public page, <Link href="/join">/join</Link>. Approving one opens the customer and a portal sign-in. Screening holds an application for a director;
            the applicant&apos;s page looks the same either way.
          </>
        }
      />
      <Flash sp={sp} />
      <h2 className="section-title">Waiting for review</h2>
      {open.length === 0 && <p className="muted">Nothing waiting. New applications appear here as they arrive.</p>}
      <div className="app-queue">
        {open.map((a) => {
          const held = a.status === "held";
          const q = qualRows(a.qualification ?? {});
          return (
            <article key={a.id} className={`panel app-card${held ? " held" : ""}`}>
              <header className="app-head">
                <div>
                  <h3>{a.company}</h3>
                  <p className="muted small">
                    {a.contact}
                    {a.country ? `, ${a.country}` : ""}. Applied {shortDate(a.createdAt.toISOString().slice(0, 10), true)}
                  </p>
                </div>
                {held ? <Pill tone="warn">Held by screening</Pill> : <Pill tone="info">Pending</Pill>}
              </header>
              {held && (
                <div className="app-hits">
                  <strong>Screening matched</strong>
                  <ul>
                    {a.screening.map((h, i) => (
                      <li key={i}>
                        {KIND_LABEL[h.kind] ?? h.kind}: {h.value}. <span className="muted">{h.reason}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="small">Only a director can approve it. The applicant has not been told.</p>
                </div>
              )}
              <dl className="pairs">
                <dt>Email</dt>
                <dd>{a.email}</dd>
                <dt>Phone</dt>
                <dd>{a.phone ?? "–"}</dd>
                <dt>Expects a month</dt>
                <dd>{a.expectedKgMonth ? `${num(a.expectedKgMonth)} kg` : "–"}</dd>
                <dt>Buys</dt>
                <dd>{a.products ?? "–"}</dd>
              </dl>
              {q.length > 0 && (
                <div className="app-qual">
                  <strong className="small">Told the assistant</strong>
                  <dl className="pairs">
                    {q.map(([k, v]) => (
                      <div key={k} style={{ display: "contents" }}>
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
              {editable && (!held || u.role === "director") && (
                <div className="app-actions">
                  <form action={approveApplicationAction} className="app-approve">
                    <input type="hidden" name="id" value={a.id} />
                    <label>
                      Customer code
                      <input name="code" required placeholder="For example DEMO-SN" />
                    </label>
                    <label>
                      Payment terms
                      <select name="terms" defaultValue="Advance">
                        <option>Advance</option>
                        <option>CAD</option>
                        <option>LC 30</option>
                        <option>LC 60</option>
                      </select>
                    </label>
                    <label>
                      Credit limit, USD
                      <input name="credit" inputMode="numeric" defaultValue="0" />
                    </label>
                    <button>Approve and open account</button>
                  </form>
                  <form action={rejectApplicationAction} className="app-reject">
                    <input type="hidden" name="id" value={a.id} />
                    <label>
                      Reason, kept on file
                      <input name="note" required placeholder="For example volumes too small for a container" />
                    </label>
                    <button className="secondary">Turn down</button>
                  </form>
                </div>
              )}
            </article>
          );
        })}
      </div>

      <h2 className="section-title">Decided</h2>
      <Table>
        <thead>
          <tr>
            <th>Company</th>
            <th>Contact</th>
            <th>Outcome</th>
            <th>By</th>
            <th>On</th>
            <th>Note</th>
          </tr>
        </thead>
        <tbody>
          {decided.map((a) => (
            <tr key={a.id}>
              <td>{a.company}</td>
              <td>{a.contact}</td>
              <td>{a.status === "approved" ? <Pill tone="good">Approved</Pill> : <Pill>Turned down</Pill>}</td>
              <td>{a.reviewedBy ?? "–"}</td>
              <td>{a.reviewedAt ? shortDate(a.reviewedAt.toISOString().slice(0, 10), true) : "–"}</td>
              <td className="small">{a.reviewNote ?? (a.customerId ? <Link href="/customers">Customer account</Link> : "–")}</td>
            </tr>
          ))}
          {decided.length === 0 && (
            <tr>
              <td colSpan={6} className="muted">
                None yet.
              </td>
            </tr>
          )}
        </tbody>
      </Table>
    </>
  );
}
