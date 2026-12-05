import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { MiniBars } from "@/app/_ui/charts";
import { num, PageHead, Panel, Pill, shortDate, Table } from "@/app/_ui/ui";
import { addDays, daysBetween, todayIso } from "@/domain/dates";
import { dailyCapacityKg, kgPerHour } from "@/domain/production";
import { DOWNTIME_REASONS, listDowntime, listMachines, WORK_CENTRES } from "@/services/production";
import { logDowntimeAction, saveMachineAction } from "@/app/actions/v2";

export const metadata = { title: "Machines and downtime" };

const REASON: Record<string, string> = { service: "Service", changeover: "Changeover", stock_count: "Stock count", cleaning: "Cleaning", breakdown: "Breakdown" };

/** Machines, their capacity, and every hour they can't run. Logging downtime re-plans production. */
export default async function MachinesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const today = todayIso();
  const [machines, history] = await Promise.all([listMachines(db), listDowntime(db, addDays(today, -90))]);
  const edit = can(u.role, "editProduction");
  const hoursLost = (d: (typeof history)[number]["d"]) => (daysBetween(d.startsOn, d.endsOn) + 1) * d.hoursPerDay;
  const ahead = history.filter((r) => r.d.endsOn >= today);
  const past = history.filter((r) => r.d.endsOn < today || r.d.startsOn <= today);
  // Bad actors: unplanned hours lost per machine over 90 days, and how often.
  const unplanned = past.filter((r) => r.d.reason === "breakdown");
  const actors = machines
    .map((m) => {
      const mine = unplanned.filter((r) => r.machine.id === m.id);
      return { m, hours: mine.reduce((s, r) => s + hoursLost(r.d), 0), count: mine.length };
    })
    .sort((a, b) => b.hours - a.hours);

  return (
    <>
      <PageHead title="Machines and downtime" lede="Capacity is rated speed x hours a day x efficiency, less any downtime logged for that day." />
      <Flash sp={sp} />
      <Table>
        <thead>
          <tr>
            <th>Machine</th>
            <th>Work centre</th>
            <th className="n">Rated speed</th>
            <th className="n">Kg an hour</th>
            <th className="n">Hours a day</th>
            <th className="n">Efficiency</th>
            <th className="n">Kg a day</th>
            <th className="n">Crew</th>
            <th>State</th>
          </tr>
        </thead>
        <tbody>
          {machines.map((m) => {
            const down = ahead.find((r) => r.machine.id === m.id && r.d.startsOn <= today && r.d.reason === "breakdown");
            return (
              <tr key={m.id}>
                <td>
                  <b>{m.name}</b> <span className="muted small">{m.code}</span>
                </td>
                <td>{WORK_CENTRES[m.workCentre as keyof typeof WORK_CENTRES] ?? m.workCentre}</td>
                <td className="n">{m.rateUnit === "bags_min" ? `${num(m.ratedSpeed)} bags/min at ${m.bagGrams} g` : `${num(m.ratedSpeed)} kg/h`}</td>
                <td className="n">{num(kgPerHour(m), 1)}</td>
                <td className="n">{num(m.hoursPerDay, 1)}</td>
                <td className="n">{num(m.efficiencyPct)}%</td>
                <td className="n">{num(dailyCapacityKg(m))}</td>
                <td className="n">{m.crewSize}</td>
                <td>{!m.active ? <Pill>Inactive</Pill> : down ? <Pill tone="bad">Down until {shortDate(down.d.endsOn)}</Pill> : <Pill tone="good">Running</Pill>}</td>
              </tr>
            );
          })}
        </tbody>
      </Table>

      <div className="split">
        <div>
          <h2 id="downtime">Downtime</h2>
          <Table>
            <thead>
              <tr>
                <th>Machine</th>
                <th>Reason</th>
                <th>Dates</th>
                <th className="n">Hours lost</th>
                <th>What happened</th>
                <th>Logged by</th>
              </tr>
            </thead>
            <tbody>
              {[...history].reverse().map((r) => {
                const now = r.d.startsOn <= today && r.d.endsOn >= today;
                return (
                  <tr key={r.d.id}>
                    <td>{r.machine.name}</td>
                    <td>
                      <Pill tone={r.d.reason === "breakdown" ? "bad" : r.d.startsOn > today ? "info" : ""}>{REASON[r.d.reason] ?? r.d.reason}</Pill>
                      {now && <div className="small worse">Now</div>}
                    </td>
                    <td className="nowrap">
                      {shortDate(r.d.startsOn)}
                      {r.d.endsOn !== r.d.startsOn ? ` to ${shortDate(r.d.endsOn)}` : ""}
                      <div className="small muted">{num(r.d.hoursPerDay, 1)} h a day</div>
                    </td>
                    <td className="n">{num(hoursLost(r.d), 1)}</td>
                    <td className="small">{r.d.notes ?? "–"}</td>
                    <td className="small muted">{r.d.by}</td>
                  </tr>
                );
              })}
              {history.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    No downtime in the last 90 days or planned ahead.
                  </td>
                </tr>
              )}
            </tbody>
          </Table>

          <Panel title="Breakdown hours, last 90 days">
            <MiniBars height={130} format={(n) => `${num(n, 0)} h`} data={actors.map((a) => ({ label: a.m.name, value: Math.round(a.hours), note: `${a.count} breakdowns` }))} />
            <p className="small muted" style={{ margin: "6px 0 0" }}>
              Ranked by hours lost; {actors.filter((a) => a.count > 0).map((a) => `${a.m.name} ${a.count} time${a.count > 1 ? "s" : ""}`).join(", ") || "no breakdowns logged"}.
            </p>
          </Panel>
        </div>

        {edit && (
          <div>
            <Panel title="Log downtime">
              <form action={logDowntimeAction} className="stack">
                <label>
                  Machine
                  <select name="machineId" required>
                    {machines.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Reason
                  <select name="reason" defaultValue="breakdown">
                    {DOWNTIME_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {REASON[r]}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="row">
                  <label style={{ flex: 1 }}>
                    From
                    <input type="date" name="startsOn" defaultValue={today} required />
                  </label>
                  <label style={{ flex: 1 }}>
                    To
                    <input type="date" name="endsOn" defaultValue={today} />
                  </label>
                </div>
                <label>
                  Hours lost a day
                  <input type="number" name="hoursPerDay" step="0.5" min="0.5" max="24" placeholder="Whole shift if blank" />
                </label>
                <label>
                  What happened
                  <textarea name="notes" rows={3} placeholder="The symptom in the operator's words, any fault code on the display, part waited for" />
                </label>
                <p className="hint">For a breakdown, follow the lockout procedure before anyone works on the machine. Logging it re-plans every shop order on that machine.</p>
                <button>Log and re-plan</button>
              </form>
            </Panel>
            <Panel title="Add or change a machine">
              <form action={saveMachineAction} className="stack">
                <label>
                  Change an existing machine
                  <select name="id" defaultValue="">
                    <option value="">New machine</option>
                    {machines.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="row">
                  <label style={{ flex: 1 }}>
                    Code
                    <input name="code" required placeholder="TBM-3" />
                  </label>
                  <label style={{ flex: 2 }}>
                    Name
                    <input name="name" required placeholder="Tea bag machine 3" />
                  </label>
                </div>
                <label>
                  Work centre
                  <select name="workCentre">
                    {Object.entries(WORK_CENTRES).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="row">
                  <label style={{ flex: 1 }}>
                    Rated speed
                    <input name="ratedSpeed" type="number" step="0.1" required />
                  </label>
                  <label style={{ flex: 1 }}>
                    Unit
                    <select name="rateUnit">
                      <option value="kg_h">kg an hour</option>
                      <option value="bags_min">bags a minute</option>
                    </select>
                  </label>
                  <label style={{ flex: 1 }}>
                    Grams a bag
                    <input name="bagGrams" type="number" step="0.1" placeholder="2" />
                  </label>
                </div>
                <div className="row">
                  <label style={{ flex: 1 }}>
                    Hours a day
                    <input name="hoursPerDay" type="number" step="0.5" defaultValue={20.5} />
                  </label>
                  <label style={{ flex: 1 }}>
                    Efficiency %
                    <input name="efficiencyPct" type="number" defaultValue={80} />
                  </label>
                  <label style={{ flex: 1 }}>
                    Crew
                    <input name="crewSize" type="number" defaultValue={4} />
                  </label>
                </div>
                <button className="secondary">Save machine</button>
              </form>
            </Panel>
          </div>
        )}
      </div>
    </>
  );
}
