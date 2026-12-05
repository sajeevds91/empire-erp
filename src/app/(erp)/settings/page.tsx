import { getDb } from "@/db/client";
import { packSizes } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { ROLES } from "@/lib/session-token";
import { Flash, fmt } from "@/app/_ui/flash";
import { PageHead, Panel, Pill, Table, Tabs } from "@/app/_ui/ui";
import { getSetting } from "@/services/settings";
import { listUsers } from "@/services/users";
import { addUserAction, resetUserAction, saveCostSettingsAction, savePackAction, toggleUserAction } from "@/app/actions/erp";
import { saveTablesAction } from "@/app/actions/v2";
import { addScreeningAction, removeScreeningAction } from "@/app/actions/portal";
import { listScreening, SCREENING_KINDS } from "@/services/applications";
import { customers, qboCustomerMap, qboRecords } from "@/db/schema";
import { eq } from "drizzle-orm";
import { qboConfigured, qboEnvironment } from "@/integrations/quickbooks/oauth";
import { qboConnectionRow } from "@/integrations/quickbooks/sync";
import { mapQboCustomerAction, syncQboAction, useQboSampleAction } from "@/app/actions/quickbooks";

export const metadata = { title: "Settings" };

const TABS = [
  { key: "users", label: "Users", href: "/settings" },
  { key: "costing", label: "Costing", href: "/settings?tab=costing" },
  { key: "packs", label: "Pack sizes", href: "/settings?tab=packs" },
  { key: "tables", label: "Levy, payroll and licences", href: "/settings?tab=tables" },
  { key: "screening", label: "Screening list", href: "/settings?tab=screening" },
  { key: "quickbooks", label: "QuickBooks", href: "/settings?tab=quickbooks" },
];

const SCREEN_LABEL: Record<string, string> = {
  competitor: "Competitor",
  info_seeker: "Information seeker",
  domain: "Email domain",
  company: "Company name",
  phone: "Phone number",
  email: "Email address",
};

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const me = await requireUser("editSettings");
  const db = await getDb();
  const tab = TABS.some((t) => t.key === sp.tab) ? sp.tab! : "users";
  const [cost, lc, buyers, packs, users, levy, fx, rates, licences, screening] = await Promise.all([
    getSetting(db, "cost"),
    getSetting(db, "landedCost"),
    getSetting(db, "ourBuyers"),
    db.select().from(packSizes).orderBy(packSizes.productType, packSizes.netKg),
    listUsers(db),
    getSetting(db, "levy"),
    getSetting(db, "kesPerUsd"),
    getSetting(db, "payrollRates"),
    getSetting(db, "licences"),
    listScreening(db),
  ]);
  return (
    <>
      <PageHead title="Settings" lede="Who can sign in, and the numbers the costing, levy, payroll and compliance rules run on." />
      <Flash sp={sp} />
      <Tabs tabs={TABS} current={tab} />

      {tab === "users" && (
        <>
          <Table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Status</th>
                <th>Last sign-in</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className={u.active ? "" : "dim"}>
                  <td>
                    {u.name}
                    <div className="small muted">{u.email}</div>
                  </td>
                  <td>
                    <Pill tone="leaf">{u.role}</Pill>
                  </td>
                  <td>
                    {u.active ? "Active" : "Switched off"}
                    {u.mustChangePassword && (
                      <div>
                        <Pill tone="warn">Must change password</Pill>
                      </div>
                    )}
                    {u.lockedUntil && u.lockedUntil > new Date() && (
                      <div>
                        <Pill tone="bad">Locked</Pill>
                      </div>
                    )}
                  </td>
                  <td className="small nowrap">{u.lastLoginAt?.toISOString().slice(0, 16).replace("T", " ") ?? "Never"}</td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      <form action={resetUserAction}>
                        <input type="hidden" name="id" value={u.id} />
                        <button className="small secondary">Reset password</button>
                      </form>
                      {u.id !== me.id && (
                        <form action={toggleUserAction}>
                          <input type="hidden" name="id" value={u.id} />
                          <input type="hidden" name="active" value={u.active ? "0" : "1"} />
                          <button className={u.active ? "small danger" : "small secondary"}>{u.active ? "Switch off" : "Switch on"}</button>
                        </form>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Panel title="Add a user">
            <form action={addUserAction} className="inline">
              <label>
                Name
                <input name="name" required />
              </label>
              <label>
                Email
                <input name="email" type="email" required />
              </label>
              <label>
                Role
                <select name="role">
                  {ROLES.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
              <button>Add user</button>
            </form>
            <p className="hint" style={{ marginBottom: 0 }}>
              The ERP makes a one-time password; they choose their own at first sign-in.
            </p>
          </Panel>
        </>
      )}

      {tab === "costing" && (
        <Panel title="Costing rules">
          <form action={saveCostSettingsAction} className="stack">
            <div className="inline">
              <label>
                Overhead a kg
                <input name="overheadPerKg" defaultValue={cost.overheadPerKg} style={{ width: 90 }} />
              </label>
              <label>
                Labour a kg
                <input name="labourPerKg" defaultValue={cost.labourPerKg} style={{ width: 90 }} />
              </label>
              <label>
                Finance cost, % of price
                <input name="financeCostPct" defaultValue={cost.financeCostPct} style={{ width: 90 }} />
              </label>
              <label>
                Minimum margin %
                <input name="minMarginPct" defaultValue={cost.minMarginPct} style={{ width: 90 }} />
              </label>
              <label>
                Freight a kg, CFR and CIF
                <input name="freightPerKg" defaultValue={cost.freightPerKg} style={{ width: 90 }} />
              </label>
              <label>
                Kg a container
                <input name="containerKg" defaultValue={cost.containerKg} style={{ width: 90 }} />
              </label>
            </div>
            <div className="inline">
              <label>
                Auction levy, % of value
                <input name="levyPct" defaultValue={lc.levyPct} style={{ width: 90 }} />
              </label>
              <label>
                Brokerage %
                <input name="brokeragePct" defaultValue={lc.brokeragePct} style={{ width: 90 }} />
              </label>
              <label>
                Handling a kg
                <input name="handlingPerKg" defaultValue={lc.handlingPerKg} style={{ width: 90 }} />
              </label>
            </div>
            <label>
              Our buyer names in the auction report, one a line
              <textarea name="ourBuyers" rows={3} defaultValue={buyers.join("\n")} />
            </label>
            <div>
              <button>Save costing rules</button>
            </div>
          </form>
        </Panel>
      )}

      {tab === "packs" && (
        <>
          <p className="muted">Sack sizes are placeholders until confirmed. Orders pick from active packs.</p>
          <Table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Type</th>
                <th>Net kg</th>
                <th>Cost a pack</th>
                <th>m³ a pack</th>
                <th>Gross kg</th>
                <th>Active</th>
                <th className="n">Cost a kg</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {packs.map((p) => {
                const f = `pack-${p.id}`;
                return (
                  <tr key={p.id}>
                    <td>
                      <form id={f} action={savePackAction}>
                        <input type="hidden" name="id" value={p.id} />
                      </form>
                      <input form={f} name="code" defaultValue={p.code} aria-label="Code" style={{ width: 110 }} />
                    </td>
                    <td>
                      <input form={f} name="name" defaultValue={p.name} aria-label="Name" />
                    </td>
                    <td>
                      <select form={f} name="productType" defaultValue={p.productType} aria-label="Type">
                        <option value="bulk">Bulk</option>
                        <option value="teabag">Tea bags</option>
                      </select>
                    </td>
                    <td>
                      <input form={f} name="netKg" defaultValue={p.netKg} aria-label="Net kg" style={{ width: 70 }} />
                    </td>
                    <td>
                      <input form={f} name="costPerUnit" defaultValue={p.costPerUnit} aria-label="Cost a pack" style={{ width: 80 }} />
                    </td>
                    <td>
                      <input form={f} name="cbmPerUnit" defaultValue={p.cbmPerUnit} aria-label="Volume a pack in cubic metres" style={{ width: 76 }} />
                    </td>
                    <td>
                      <input form={f} name="grossKg" defaultValue={p.grossKg ?? ""} aria-label="Gross kg a pack" style={{ width: 70 }} />
                    </td>
                    <td>
                      <input form={f} type="checkbox" name="active" defaultChecked={p.active} aria-label="Active" />
                    </td>
                    <td className="n">{fmt(p.costPerUnit / p.netKg, 3)}</td>
                    <td>
                      <button form={f} className="small secondary">
                        Save
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <Panel title="Add a pack size">
            <form action={savePackAction} className="inline">
              <label>
                Code
                <input name="code" required style={{ width: 110 }} />
              </label>
              <label>
                Name
                <input name="name" required />
              </label>
              <label>
                Type
                <select name="productType">
                  <option value="bulk">Bulk</option>
                  <option value="teabag">Tea bags</option>
                </select>
              </label>
              <label>
                Net kg
                <input name="netKg" required style={{ width: 70 }} />
              </label>
              <label>
                Cost a pack
                <input name="costPerUnit" required style={{ width: 80 }} />
              </label>
              <label>
                m³ a pack
                <input name="cbmPerUnit" required style={{ width: 76 }} />
              </label>
              <label>
                Gross kg
                <input name="grossKg" style={{ width: 70 }} />
              </label>
              <input type="hidden" name="active" value="on" />
              <button>Add pack</button>
            </form>
          </Panel>
        </>
      )}

      {tab === "tables" && (
        <form action={saveTablesAction} className="stack">
          <Panel title="Tea Board levy and exchange rate">
            <div className="inline">
              <label>
                TBK export levy, % of auction value
                <input name="tbkLevyPct" defaultValue={levy.tbkLevyPct} style={{ width: 90 }} />
              </label>
              <label>
                Packs this size or smaller are exempt, kg
                <input name="exemptMaxPackKg" defaultValue={levy.exemptMaxPackKg} style={{ width: 90 }} />
              </label>
              <label>
                KES to one USD
                <input name="kesPerUsd" defaultValue={fx.rate} style={{ width: 90 }} />
              </label>
            </div>
          </Panel>
          <Panel title="Payroll rates">
            <p className="small muted" style={{ marginTop: 0 }}>
              One row for each date a Finance Act change takes effect; payroll uses the latest row in force on the pay date. Check every figure against KRA, NSSF and SHA before it is used.
            </p>
            <label>
              Rate table
              <textarea name="payrollRates" rows={14} defaultValue={JSON.stringify(rates, null, 2)} style={{ fontFamily: "ui-monospace, monospace", fontSize: 12 }} />
            </label>
          </Panel>
          <Panel title="Licence renewals">
            <label>
              One a line: code, title, authority, renewal date
              <textarea name="licences" rows={5} defaultValue={licences.map((l) => `${l.code}, ${l.title}, ${l.authority}, ${l.dueOn}`).join("\n")} />
            </label>
            <p className="hint" style={{ marginBottom: 0 }}>
              A renewal joins the monthly compliance checklist when it falls within 45 days of the month&apos;s end.
            </p>
          </Panel>
          <div>
            <button>Save levy, payroll and licences</button>
          </div>
        </form>
      )}

      {tab === "screening" && (
        <>
          <p className="muted" style={{ maxWidth: "75ch" }}>
            New buyers who match an entry here are held for a director on the Applications page. They are not told: their page reads the same as any other pending application.
            Competitor entries can be a name, &ldquo;Name &lt;email&gt;&rdquo;, or both; a competitor&apos;s email domain also matches.
          </p>
          <Table>
            <thead>
              <tr>
                <th>Kind</th>
                <th>Matches</th>
                <th>Why</th>
                <th>Added by</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {screening.map((e) => (
                <tr key={e.id}>
                  <td>{SCREEN_LABEL[e.kind] ?? e.kind}</td>
                  <td>{e.value}</td>
                  <td className="small">{e.reason}</td>
                  <td className="small">{e.addedBy}</td>
                  <td>
                    <form action={removeScreeningAction}>
                      <input type="hidden" name="id" value={e.id} />
                      <button className="small secondary">Remove</button>
                    </form>
                  </td>
                </tr>
              ))}
              {screening.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    The list is empty.
                  </td>
                </tr>
              )}
            </tbody>
          </Table>
          <Panel title="Add to the list">
            <form action={addScreeningAction} className="inline">
              <label>
                Kind
                <select name="kind">
                  {SCREENING_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {SCREEN_LABEL[k]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Name, email, domain or phone
                <input name="value" required style={{ width: 280 }} />
              </label>
              <label>
                Why
                <input name="reason" required style={{ width: 280 }} />
              </label>
              <button>Add</button>
            </form>
          </Panel>
        </>
      )}

      {tab === "quickbooks" && <QuickBooksTab />}
    </>
  );
}

async function QuickBooksTab() {
  const db = await getDb();
  const conn = await qboConnectionRow(db);
  const [qboCustomers, maps, erp] = await Promise.all([
    db.select().from(qboRecords).where(eq(qboRecords.entity, "customer")).orderBy(qboRecords.name),
    db.select().from(qboCustomerMap),
    db.select({ id: customers.id, code: customers.code, name: customers.name }).from(customers).orderBy(customers.name),
  ]);
  const keys = qboConfigured();
  return (
    <>
      <div className="dash" style={{ marginBottom: 16 }}>
        <Panel title="Connection" className="s6">
          <dl className="pairs">
            <dt>Books</dt>
            <dd>{conn.mode === "live" ? <Pill tone="good">Live company {conn.realmId}</Pill> : <Pill tone="info">Sample books, built from the ERP</Pill>}</dd>
            <dt>Last sync</dt>
            <dd>{conn.lastSyncAt ? conn.lastSyncAt.toLocaleString("en-GB", { timeZone: "Africa/Nairobi" }) : "Never"}</dd>
            {conn.connectedBy && (
              <>
                <dt>Connected by</dt>
                <dd>{conn.connectedBy}</dd>
              </>
            )}
            {conn.lastError && (
              <>
                <dt>Last error</dt>
                <dd className="bad">{conn.lastError}</dd>
              </>
            )}
          </dl>
          <div className="row" style={{ marginTop: 12 }}>
            <form action={syncQboAction}>
              <input type="hidden" name="back" value="/settings?tab=quickbooks" />
              <button>Sync now</button>
            </form>
            {keys && conn.mode !== "live" && (
              <a className="btn secondary" href="/api/quickbooks/connect">
                Connect to QuickBooks ({qboEnvironment()})
              </a>
            )}
            {conn.mode === "live" && (
              <form action={useQboSampleAction}>
                <button className="secondary">Disconnect and use the sample</button>
              </form>
            )}
          </div>
        </Panel>
        <Panel title="Before connecting a real company" className="s6">
          {keys ? (
            <p className="small">The QuickBooks keys are set. A director can connect; the ERP only reads, it never writes to QuickBooks.</p>
          ) : (
            <p className="small">
              The Connect button appears once the server has <code>QBO_CLIENT_ID</code>, <code>QBO_CLIENT_SECRET</code>, <code>QBO_REDIRECT_URI</code> (a public https address ending in{" "}
              <code>/api/quickbooks/callback</code>) and <code>QBO_ENVIRONMENT</code> (sandbox or production). These come from an app on developer.intuit.com. Until then the sample
              books stand in, so the finance pages can be tried.
            </p>
          )}
        </Panel>
      </div>
      <h2 className="section-title">Customers in QuickBooks</h2>
      <p className="muted small">Matched automatically when the names are the same; set the rest by hand.</p>
      <Table>
        <thead>
          <tr>
            <th>QuickBooks customer</th>
            <th>ERP customer</th>
            <th>How</th>
          </tr>
        </thead>
        <tbody>
          {qboCustomers.map((q) => {
            const m = maps.find((x) => x.qboCustomerId === q.qboId);
            return (
              <tr key={q.id}>
                <td>{q.name}</td>
                <td>
                  <form action={mapQboCustomerAction} className="row">
                    <input type="hidden" name="qboId" value={q.qboId} />
                    <select name="customerId" defaultValue={m?.customerId ?? ""} aria-label={`ERP customer for ${q.name}`}>
                      <option value="">Not matched</option>
                      {erp.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.code}, {c.name}
                        </option>
                      ))}
                    </select>
                    <button className="small secondary">Save</button>
                  </form>
                </td>
                <td>{m ? m.how === "auto" ? <Pill tone="leaf">Same name</Pill> : <Pill>Set by hand</Pill> : <Pill tone="warn">Not matched</Pill>}</td>
              </tr>
            );
          })}
          {qboCustomers.length === 0 && (
            <tr>
              <td colSpan={3} className="muted">
                Sync first to see QuickBooks customers.
              </td>
            </tr>
          )}
        </tbody>
      </Table>
    </>
  );
}
