import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { kes, num, PageHead, Panel, Pill, shortDate, Stat, Table, Tabs } from "@/app/_ui/ui";
import { APPLICANT_STAGES, DEPARTMENTS, EMPLOYEE_KINDS, listEmployees, listVacancies } from "@/services/people";
import { saveEmployeeAction, vacancyAction } from "@/app/actions/v2";

export const metadata = { title: "Staff" };

const TABS = [
  { key: "staff", label: "Staff", href: "/people" },
  { key: "hiring", label: "Vacancies and applicants", href: "/people?tab=hiring" },
];
const KIND_TONE = { permanent: "leaf", contract: "info", casual: "" } as const;

export default async function PeoplePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser("viewPeople");
  const db = await getDb();
  const tab = sp.tab === "hiring" ? "hiring" : "staff";
  const edit = can(u.role, "editPeople");
  const [staff, vacancies] = await Promise.all([listEmployees(db), listVacancies(db)]);
  const active = staff.filter((e) => e.active);
  return (
    <>
      <PageHead title="Staff" lede="Permanent and contract staff are paid monthly; casuals by the day from the muster." />
      <Flash sp={sp} />
      <Tabs tabs={TABS} current={tab} />
      {tab === "staff" && (
        <>
          <div className="grid" style={{ marginBottom: 16 }}>
            {EMPLOYEE_KINDS.map((k) => (
              <div className="panel" key={k}>
                <Stat label={k[0].toUpperCase() + k.slice(1)} value={num(active.filter((e) => e.kind === k).length)} />
              </div>
            ))}
            <div className="panel">
              <Stat label="Open vacancies" value={num(vacancies.filter((v) => v.vacancy.status === "open").length)} />
            </div>
          </div>
          <Table>
            <thead>
              <tr>
                <th>Staff no</th>
                <th>Name</th>
                <th>Department</th>
                <th>Role</th>
                <th>Terms</th>
                <th className="n">Rate</th>
                <th>Paid by</th>
                <th>Started</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((e) => (
                <tr key={e.id} className={e.active ? "" : "dim"}>
                  <td className="nowrap">{e.staffNo}</td>
                  <td>{e.name}</td>
                  <td>{e.department}</td>
                  <td className="small">{e.jobTitle ?? "–"}</td>
                  <td>
                    <Pill tone={KIND_TONE[e.kind as keyof typeof KIND_TONE]}>{e.kind}</Pill>
                  </td>
                  <td className="n">
                    {kes(e.rate)}
                    <div className="small muted">{e.payBasis === "daily" ? "a day" : "a month"}</div>
                  </td>
                  <td>{e.payMethod === "mpesa" ? "M-Pesa" : "Bank"}</td>
                  <td className="nowrap small">{shortDate(e.startedOn, true)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          {edit && (
            <Panel title="Add or change an employee">
              <form action={saveEmployeeAction} className="inline">
                <label>
                  Change
                  <select name="id" defaultValue="">
                    <option value="">New employee</option>
                    {staff.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Staff no
                  <input name="staffNo" required style={{ width: 100 }} />
                </label>
                <label>
                  Name
                  <input name="name" required />
                </label>
                <label>
                  Terms
                  <select name="kind">
                    {EMPLOYEE_KINDS.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Department
                  <select name="department">
                    {DEPARTMENTS.map((d) => (
                      <option key={d}>{d}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Role
                  <input name="jobTitle" />
                </label>
                <label>
                  Rate, KES
                  <input name="rate" type="number" required style={{ width: 110 }} />
                </label>
                <label>
                  Paid by
                  <select name="payMethod">
                    <option value="bank">Bank</option>
                    <option value="mpesa">M-Pesa</option>
                  </select>
                </label>
                <label>
                  M-Pesa or phone
                  <input name="phone" style={{ width: 140 }} />
                </label>
                <label>
                  Started
                  <input type="date" name="startedOn" />
                </label>
                <button>Save</button>
                <span className="hint">Casuals are always paid by the day; the rate is a day&apos;s pay.</span>
              </form>
            </Panel>
          )}
        </>
      )}
      {tab === "hiring" && (
        <>
          <div className="grid">
            {vacancies.map(({ vacancy: v, applicants }) => (
              <Panel key={v.id} title={v.title}>
                <p className="small muted">
                  {v.department}, open since {shortDate(v.openedOn)}
                </p>
                <ul className="list-plain">
                  {applicants.map((a) => (
                    <li key={a.id}>
                      <span>
                        {a.name}
                        <div className="small muted">{a.phone}</div>
                      </span>
                      <span className="when">
                        {edit ? (
                          <form action={vacancyAction} className="inline">
                            <input type="hidden" name="step" value="stage" />
                            <input type="hidden" name="id" value={a.id} />
                            <select name="stage" defaultValue={a.stage} aria-label={`Stage for ${a.name}`}>
                              {APPLICANT_STAGES.map((s) => (
                                <option key={s}>{s}</option>
                              ))}
                            </select>
                            <button className="small secondary">Set</button>
                          </form>
                        ) : (
                          <Pill>{a.stage}</Pill>
                        )}
                      </span>
                    </li>
                  ))}
                  {applicants.length === 0 && <li className="muted small">No applicants yet.</li>}
                </ul>
                {edit && (
                  <form action={vacancyAction} className="inline" style={{ marginTop: 10 }}>
                    <input type="hidden" name="step" value="applicant" />
                    <input type="hidden" name="vacancyId" value={v.id} />
                    <input name="name" placeholder="Applicant name" aria-label="Applicant name" required />
                    <input name="phone" placeholder="Phone" aria-label="Phone" style={{ width: 130 }} />
                    <button className="small">Add</button>
                  </form>
                )}
              </Panel>
            ))}
          </div>
          {edit && (
            <Panel title="Open a vacancy">
              <form action={vacancyAction} className="inline">
                <input type="hidden" name="step" value="vacancy" />
                <label>
                  Title
                  <input name="title" required />
                </label>
                <label>
                  Department
                  <select name="department">
                    {DEPARTMENTS.map((d) => (
                      <option key={d}>{d}</option>
                    ))}
                  </select>
                </label>
                <button>Open vacancy</button>
              </form>
            </Panel>
          )}
        </>
      )}
    </>
  );
}
