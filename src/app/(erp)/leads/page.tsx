import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { num, PageHead, Panel, Pill, shortDate, Table, usd, type Tone } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { LEAD_SOURCES, LEAD_STAGES, listLeads, pipelineSummary, type LeadStage } from "@/services/leads";
import { leadStepAction, saveLeadAction } from "@/app/actions/v2";

export const metadata = { title: "Leads" };

const STAGE_TONE: Record<string, Tone> = { new: "", contacted: "info", sampling: "leaf", quoted: "liquor", won: "good", lost: "bad" };

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const today = todayIso();
  const all = await listLeads(db);
  const stage = sp.stage && sp.stage in LEAD_STAGES ? (sp.stage as LeadStage) : undefined;
  const rows = stage ? all.filter((l) => l.stage === stage) : all.filter((l) => l.stage !== "lost");
  const pipe = pipelineSummary(all);
  const open = pipe.filter((p) => !["won", "lost"].includes(p.stage));
  const max = Math.max(1, ...open.map((p) => p.value));
  const edit = can(u.role, "editLeads");
  return (
    <>
      <PageHead title="Leads" lede="Buyers met at trade fairs, through the website and by referral, until they place a first order." />
      <Flash sp={sp} />
      <div className="dash" style={{ marginBottom: 16 }}>
        <Panel className="s8" title="Pipeline by stage" more={stage ? { href: "/leads", label: "Show all open" } : undefined}>
          <div className="stack" style={{ gap: 8 }}>
            {open.map((p) => (
              <Link key={p.stage} href={`/leads?stage=${p.stage}`} className="meter" style={{ textDecoration: "none", color: "inherit" }} aria-current={p.stage === stage ? "true" : undefined}>
                <span className="name">{p.label}</span>
                <span className="track">
                  <span className="fill" style={{ width: `${(p.value / max) * 100}%`, display: "block" }} />
                </span>
                <span className="pct">{usd(p.value)}</span>
                <span className="sub">
                  {p.count} {p.count === 1 ? "lead" : "leads"}
                </span>
              </Link>
            ))}
          </div>
          <p className="hint" style={{ marginBottom: 0 }}>
            Bars show estimated yearly value. Won so far: {pipe.find((p) => p.stage === "won")?.count ?? 0}, lost: {pipe.find((p) => p.stage === "lost")?.count ?? 0}.
          </p>
        </Panel>
        <Panel className="s4" title="Due this week">
          <ul className="list-plain">
            {all
              .filter((l) => l.nextOn && !["won", "lost"].includes(l.stage) && l.nextOn <= shortIso(today, 7))
              .slice(0, 6)
              .map((l) => (
                <li key={l.id}>
                  <span className="small">
                    {l.company}
                    <div className="muted">{l.nextStep}</div>
                  </span>
                  <span className={`when ${l.nextOn! < today ? "bad" : ""}`}>{shortDate(l.nextOn)}</span>
                </li>
              ))}
          </ul>
        </Panel>
      </div>
      <Table>
        <thead>
          <tr>
            <th>Company</th>
            <th>Source</th>
            <th>Stage</th>
            <th className="n">Est. kg a month</th>
            <th className="n">Est. value</th>
            <th>Next step</th>
            {edit && <th>Move</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((l) => (
            <tr key={l.id}>
              <td>
                {l.company}
                <div className="small muted">
                  {[l.contact, l.country].filter(Boolean).join(", ")}
                </div>
              </td>
              <td className="small">{LEAD_SOURCES[l.source as keyof typeof LEAD_SOURCES] ?? l.source}</td>
              <td>
                <Pill tone={STAGE_TONE[l.stage]}>{LEAD_STAGES[l.stage as LeadStage] ?? l.stage}</Pill>
              </td>
              <td className="n">{num(l.estKgMonth)}</td>
              <td className="n">{usd(l.estValue)}</td>
              <td className="small">
                {l.nextStep ?? "–"}
                {l.nextOn && <div className={l.nextOn < today && !["won", "lost"].includes(l.stage) ? "bad" : "muted"}>{shortDate(l.nextOn)}</div>}
              </td>
              {edit && (
                <td>
                  {l.customerId ? (
                    <Link href="/customers" className="small">
                      Customer
                    </Link>
                  ) : (
                    <div className="row" style={{ gap: 6 }}>
                      <form action={leadStepAction} className="inline">
                        <input type="hidden" name="id" value={l.id} />
                        <input type="hidden" name="step" value="stage" />
                        <select name="stage" defaultValue={l.stage} aria-label={`Stage for ${l.company}`}>
                          {Object.entries(LEAD_STAGES).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                        <button className="small secondary">Set</button>
                      </form>
                      {["sampling", "quoted"].includes(l.stage) && (
                        <form action={leadStepAction}>
                          <input type="hidden" name="id" value={l.id} />
                          <input type="hidden" name="step" value="convert" />
                          <button className="small">Make customer</button>
                        </form>
                      )}
                    </div>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
      {edit && (
        <Panel title="Add a lead">
          <form action={saveLeadAction} className="inline">
            <label>
              Company
              <input name="company" required />
            </label>
            <label>
              Contact
              <input name="contact" />
            </label>
            <label>
              Country
              <input name="country" style={{ width: 120 }} />
            </label>
            <label>
              Email
              <input type="email" name="email" />
            </label>
            <label>
              Source
              <select name="source">
                {Object.entries(LEAD_SOURCES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Est. kg a month
              <input type="number" name="estKgMonth" style={{ width: 110 }} />
            </label>
            <label>
              Est. yearly value, USD
              <input type="number" name="estValue" style={{ width: 120 }} />
            </label>
            <label>
              Next step
              <input name="nextStep" />
            </label>
            <label>
              By
              <input type="date" name="nextOn" />
            </label>
            <button>Add lead</button>
          </form>
        </Panel>
      )}
    </>
  );
}

function shortIso(day: string, plus: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + plus);
  return d.toISOString().slice(0, 10);
}
