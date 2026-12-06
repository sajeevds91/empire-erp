import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { Empty, kg, num, PageHead, Panel, Pill, SHOP_TONE, Stat } from "@/app/_ui/ui";
import { MAX_CREW } from "@/domain/factory";
import { todayIso } from "@/domain/dates";
import { factoryToday } from "@/services/factory";
import { SHOP_STATUS } from "@/services/production";
import { crewSizeAction, shopOrderAction } from "@/app/actions/v2";

export const metadata = { title: "Factory floor" };

const longDay = (iso: string) => new Date(`${iso}T12:00:00+03:00`).toLocaleDateString("en-KE", { weekday: "long", day: "numeric", month: "long" });

/** The floor's day: each machine's jobs, the crew it needs, who turned up, and the jobs to finish. */
export default async function FactoryPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const edit = can(u.role, "editProduction");
  const db = await getDb();
  const today = todayIso();
  const f = await factoryToday(db, today);
  const short = f.machines.reduce((t, m) => t + m.short, 0);
  const jobs = f.machines.reduce((t, m) => t + m.jobs.length, 0);

  return (
    <>
      <PageHead
        title="Factory floor"
        lede={`${longDay(today)}. Each machine needs its crew on every shift the plan runs it. Turn-up comes from today's muster. Finishing a job needs a photo of what was packed.`}
        actions={
          <Link className="btn secondary" href="/people/muster">
            Record turn-up
          </Link>
        }
      />
      <Flash sp={sp} />
      <div className="stats floor-stats">
        <Stat label="Jobs on today" value={num(jobs)} sub={`On ${f.machines.filter((m) => m.jobs.length).length} machines`} />
        <Stat label="Crew needed" value={num(f.needed)} sub="People across all shifts" />
        <Stat label="Turned up" value={num(f.turnedUp)} sub={f.unassigned ? `${f.unassigned} not yet on a job` : "From today's muster"} />
        <Stat label="Short" value={num(short)} sub={short ? "Fill from the casual pool" : "Every machine is crewed"} tone={short ? "bad" : undefined} />
      </div>

      <div className="floor-machines">
        {f.machines.map((m) => (
          <Panel
            key={m.machine.id}
            className="floor-machine"
            title={m.machine.name}
            sub={m.crew.shifts ? `${num(m.hoursToday, 1)} hours planned today, ${m.crew.shifts === 2 ? "day and night shifts" : "day shift"}` : "Nothing planned today"}
            actions={m.short > 0 ? <Pill tone="bad">{m.short} short</Pill> : m.crew.total > 0 ? <Pill tone="good">Crewed</Pill> : undefined}
          >
            <div className="crew-row">
              <div>
                <span className="small muted">Crew needed</span>
                <b className="crew-n">{m.crew.total}</b>
                <span className="small muted">
                  {m.crew.shifts ? `${m.crew.perShift} a shift x ${m.crew.shifts}` : `${m.crew.perShift} a shift when it runs`}
                </span>
              </div>
              <div>
                <span className="small muted">Turned up</span>
                <b className="crew-n">{m.turnedUp}</b>
                <span className="small muted">
                  Day {m.byShift.day}, night {m.byShift.night}
                </span>
              </div>
              {edit && (
                <form action={crewSizeAction} className="crew-edit">
                  <input type="hidden" name="machineId" value={m.machine.id} />
                  <input type="hidden" name="back" value="/factory" />
                  <label>
                    Crew a shift
                    <input name="crewSize" type="number" min="1" max={MAX_CREW} step="1" defaultValue={m.machine.crewSize} inputMode="numeric" />
                  </label>
                  <button className="secondary small">Save</button>
                </form>
              )}
            </div>

            {m.jobs.length ? (
              <ul className="floor-jobs">
                {m.jobs.map((j) => (
                  <li key={j.s.id}>
                    <div className="floor-job-head">
                      <Link href={`/production/${j.s.id}`}>
                        <b>{j.s.shopOrderNo}</b>
                      </Link>
                      <Pill tone={SHOP_TONE[j.s.status] ?? ""}>{SHOP_STATUS[j.s.status as keyof typeof SHOP_STATUS] ?? j.s.status}</Pill>
                      {j.s.late && <Pill tone="bad">Late</Pill>}
                    </div>
                    <span>
                      {j.customer.name}: {kg(j.s.kg)} {j.blend.code}, {j.pack.name}
                    </span>
                    <div className="floor-progress">
                      <span className="small">
                        <b>{num(j.doneKg)}</b> of {num(j.s.kg)} kg done
                      </span>
                      <span className="track" role="meter" aria-valuenow={Math.round((j.doneKg / j.s.kg) * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`${j.s.shopOrderNo} kg done`}>
                        <span className="fill" style={{ width: `${Math.min(100, (j.doneKg / Math.max(1, j.s.kg)) * 100)}%` }} />
                      </span>
                    </div>
                    {edit && (
                      <div className="floor-actions">
                        {j.s.status === "released" && (
                          <form action={shopOrderAction}>
                            <input type="hidden" name="id" value={j.s.id} />
                            <input type="hidden" name="step" value="start" />
                            <input type="hidden" name="back" value="/factory" />
                            <button className="small">Start the run</button>
                          </form>
                        )}
                        {(j.s.status === "released" || j.s.status === "running") && (
                          <Link className="btn secondary small" href={`/production/${j.s.id}`}>
                            Log a shift
                          </Link>
                        )}
                        {j.s.status === "planned" && <span className="small muted">Waiting to be released by the planner.</span>}
                      </div>
                    )}
                    {edit && j.s.status === "running" && (
                      <details className="more-form">
                        <summary>Finish the job</summary>
                        <form action={shopOrderAction} className="stack">
                          <input type="hidden" name="id" value={j.s.id} />
                          <input type="hidden" name="step" value="finish" />
                          <input type="hidden" name="back" value="/factory" />
                          <label>
                            Kg packed out
                            <input name="kgOut" type="number" step="0.1" min="0" defaultValue={j.s.kg} inputMode="decimal" required />
                          </label>
                          <label>
                            Photo of the packed job
                            <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" required />
                          </label>
                          <button>Finish and book the kg</button>
                        </form>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No jobs on this machine today.</Empty>
            )}
          </Panel>
        ))}
      </div>
    </>
  );
}
