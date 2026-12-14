import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { PageHead, Panel, Pill, shortDate, Table } from "@/app/_ui/ui";
import { addDays, monthOf, todayIso } from "@/domain/dates";
import { monthName } from "@/domain/compliance";
import { listCompliance } from "@/services/leads";
import { getSetting } from "@/services/settings";
import { complianceAction } from "@/app/actions/v2";

export const metadata = { title: "Compliance" };

/** Monthly returns and licence renewals: what is due, what is late, who filed it. */
export default async function CompliancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const today = todayIso();
  const edit = can(u.role, "editCompliance");
  const [items, licences] = await Promise.all([listCompliance(db, addDays(today, -120), addDays(today, 90)), getSetting(db, "licences")]);
  const late = items.filter((i) => i.status !== "done" && i.dueOn < today);
  const soon = items.filter((i) => i.status !== "done" && i.dueOn >= today && i.dueOn <= addDays(today, 14));
  const periods = [...new Set(items.map((i) => i.period))].sort().reverse();
  const thisPeriod = monthOf(today);
  const missing = !periods.includes(thisPeriod);
  return (
    <>
      <PageHead title="Compliance" lede="KRA, NSSF, SHA, Tea Board and EPZA returns each month, plus licence renewals. Due days are the usual deadlines; confirm them with the accountant." />
      <Flash sp={sp} />
      <div className="dash" style={{ marginBottom: 16 }}>
        <Panel className="s4" title="Late">
          {late.length === 0 ? (
            <p className="muted small">Nothing late.</p>
          ) : (
            <ul className="list-plain">
              {late.map((i) => (
                <li key={i.id}>
                  <span className="small">
                    {i.title}
                    <div className="muted">{i.authority}</div>
                  </span>
                  <span className="when bad">{shortDate(i.dueOn)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel className="s4" title="Due in the next two weeks">
          {soon.length === 0 ? (
            <p className="muted small">Nothing due.</p>
          ) : (
            <ul className="list-plain">
              {soon.map((i) => (
                <li key={i.id}>
                  <span className="small">{i.title}</span>
                  <span className="when">{shortDate(i.dueOn)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel className="s4" title="Licences">
          <ul className="list-plain">
            {licences.map((l) => (
              <li key={l.code}>
                <span className="small">
                  {l.title}
                  <div className="muted">{l.authority}</div>
                </span>
                <span className={`when ${l.dueOn < addDays(today, 45) ? "warn" : ""}`}>{shortDate(l.dueOn, true)}</span>
              </li>
            ))}
          </ul>
          <p className="hint" style={{ marginBottom: 0 }}>
            Renewal dates are kept in Settings.
          </p>
        </Panel>
      </div>
      {edit && missing && (
        <form action={complianceAction} className="msg" style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <input type="hidden" name="step" value="period" />
          <input type="hidden" name="period" value={thisPeriod} />
          <span>The checklist for {monthName(thisPeriod)} has not been started.</span>
          <button className="small">Start it</button>
        </form>
      )}
      {periods.map((p) => (
        <section key={p}>
          <h2>Returns for {monthName(p)}</h2>
          <Table>
            <thead>
              <tr>
                <th>Item</th>
                <th>Authority</th>
                <th>Due</th>
                <th>Status</th>
                <th>Filed</th>
                {edit && <th></th>}
              </tr>
            </thead>
            <tbody>
              {items
                .filter((i) => i.period === p)
                .map((i) => {
                  const isLate = i.status !== "done" && i.dueOn < today;
                  return (
                    <tr key={i.id}>
                      <td>{i.title}</td>
                      <td className="small">{i.authority}</td>
                      <td className="nowrap">{shortDate(i.dueOn)}</td>
                      <td>{i.status === "done" ? <Pill tone="good">Done</Pill> : isLate ? <Pill tone="bad">Late</Pill> : <Pill>Open</Pill>}</td>
                      <td className="small">
                        {i.doneOn ? (
                          <>
                            {shortDate(i.doneOn)}
                            {i.ref && <div className="muted">Ref {i.ref}</div>}
                          </>
                        ) : (
                          "–"
                        )}
                      </td>
                      {edit && (
                        <td>
                          {i.status === "done" ? (
                            <form action={complianceAction}>
                              <input type="hidden" name="step" value="reopen" />
                              <input type="hidden" name="id" value={i.id} />
                              <button className="small link">Reopen</button>
                            </form>
                          ) : (
                            <form action={complianceAction} className="inline">
                              <input type="hidden" name="step" value="done" />
                              <input type="hidden" name="id" value={i.id} />
                              <input name="ref" placeholder="Receipt or ref" aria-label={`Reference for ${i.title}`} style={{ width: 130 }} />
                              <button className="small">Mark filed</button>
                            </form>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
            </tbody>
          </Table>
        </section>
      ))}
    </>
  );
}
