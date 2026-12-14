import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { Gantt, type GanttRow } from "@/app/_ui/charts";
import { kg, Meter, num, PageHead, Panel, Pill, SHOP_TONE, shortDate, Stat, Table } from "@/app/_ui/ui";
import { addDays, daysBetween } from "@/domain/dates";
import { kgPerHour } from "@/domain/production";
import { planningBoard, SHOP_STATUS, WORK_CENTRES } from "@/services/production";
import { shopOrderAction } from "@/app/actions/v2";
import { atRiskOrders } from "@/services/actuals";
import { todayIso } from "@/domain/dates";

export const metadata = { title: "Production plan" };

const RATE = (m: { rateUnit: string; ratedSpeed: number; bagGrams: number | null }) =>
  m.rateUnit === "bags_min" ? `${num(m.ratedSpeed)} bags/min` : `${num(m.ratedSpeed)} kg/h`;

/** Planning board: every machine's next three weeks, built back from the cargo cut-offs. */
export default async function ProductionPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const days = sp.days === "14" ? 14 : 21;
  const plan = await planningBoard(db, undefined, days);
  const edit = can(u.role, "editProduction");
  const risk = await atRiskOrders(db, todayIso());
  const jobs = plan.board.flatMap((b) => b.jobs.map((j) => ({ ...j, machine: b.machine })));
  const open = jobs.filter((j) => j.s.status !== "done");
  const late = open.filter((j) => j.s.late);
  const blocked = open.filter((j) => j.blockers.length);
  const rows: GanttRow[] = plan.board.map((b) => ({
    id: b.machine.id,
    name: b.machine.name,
    sub: `${RATE(b.machine)}, ${num(b.capacityKg)} kg a day`,
    hoursPerDay: b.machine.hoursPerDay,
    downtime: b.downtime,
    jobs: b.jobs
      .filter((j) => j.s.status !== "done")
      .map((j) => ({
        id: j.s.id,
        label: `${j.s.shopOrderNo.split("-").pop()} ${j.customer.name}`,
        title: `${j.s.shopOrderNo}: ${num(j.s.kg)} kg ${j.blend.code} for ${j.customer.name}. ${SHOP_STATUS[j.s.status as keyof typeof SHOP_STATUS]}, cut-off ${shortDate(j.s.cargoCutoffOn)}${j.s.late ? ", LATE" : ""}${j.blockers.length ? `. Blocked: ${j.blockers.join(" ")}` : ""}`,
        status: j.s.status,
        blocked: j.blockers.length > 0,
        late: j.s.late,
        startDay: j.slot?.startDay ?? null,
        startHour: j.slot?.startHour ?? 0,
        finishDay: j.slot?.finishDay ?? null,
        finishHour: j.slot?.finishHour ?? 0,
        cutoffOn: j.s.cargoCutoffOn,
      })),
  }));

  return (
    <>
      <PageHead
        title="Production plan"
        lede="Shop orders are planned back from each container's cargo cut-off, less a day for the Tea Board inspection. Downtime comes off capacity and the plan is worked out again whenever it is logged."
        actions={
          <>
            <Link className="btn secondary" href="/production/board">
              Job board
            </Link>
            <Link className="btn secondary" href="/production/actuals">
              Plan vs actual
            </Link>
            <Link className="btn secondary" href={days === 21 ? "/production?days=14" : "/production"}>
              Show {days === 21 ? "14" : "21"} days
            </Link>
            {edit && (
              <Link className="btn" href="/production/machines#downtime">
                Log downtime
              </Link>
            )}
          </>
        }
      />
      <Flash sp={sp} />
      {risk.length > 0 && (
        <div className="msg error" role="status">
          <b>
            {risk.length} order{risk.length === 1 ? "" : "s"} at risk at the real running speed:
          </b>{" "}
          {risk.map((r, i) => (
            <span key={r.job.shopOrderId}>
              {i > 0 && ", "}
              <Link href={`/orders/${r.order.id}`}>{r.order.orderNo}</Link> ({r.order.customer}, {r.daysOver === null ? "can't finish at this speed" : `${r.daysOver} day${r.daysOver === 1 ? "" : "s"} over`})
            </span>
          ))}
          . <Link href="/production/actuals">See plan vs actual</Link>
        </div>
      )}
      <div className="dash" style={{ marginBottom: 16 }}>
        <Panel className="s8" title="Load this week">
          {plan.board.map((b) => (
            <Meter
              key={b.machine.id}
              name={`${b.machine.name}, ${WORK_CENTRES[b.machine.workCentre as keyof typeof WORK_CENTRES] ?? b.machine.workCentre}`}
              value={b.utilisationWeek}
              sub={`Next 14 days ${Math.round(b.utilisationWindow)}%${b.downtime.some((d) => d.startsOn <= addDays(plan.today, 7)) ? ", downtime in the week" : ""}`}
            />
          ))}
        </Panel>
        <Panel className="s4" title="Flags">
          <div className="stats">
            <Stat label="Open shop orders" value={num(open.length)} sub={`${kg(open.reduce((s, j) => s + j.s.kg, 0))} to make`} />
            <Stat label="Late for cut-off" value={num(late.length)} tone={late.length ? "bad" : undefined} />
            <Stat label="Blocked" value={num(blocked.length)} tone={blocked.length ? "warn" : undefined} sub="Blend or packaging not ready" />
          </div>
        </Panel>
      </div>

      <Panel title={`Planning board, ${shortDate(plan.today)} to ${shortDate(addDays(plan.today, days - 1))}`}>
        <Gantt rows={rows} from={plan.today} days={days} />
      </Panel>

      {plan.unassigned.length > 0 && <div className="msg error">{plan.unassigned.length} shop orders have no machine. Add an active machine in the right work centre.</div>}

      <h2>Shop orders</h2>
      <Table>
        <thead>
          <tr>
            <th>Shop order</th>
            <th>Customer and order</th>
            <th>Blend and pack</th>
            <th className="n">Kg</th>
            <th>Machine</th>
            <th>Planned</th>
            <th>Cut-off</th>
            <th>Status</th>
            <th>Next step</th>
          </tr>
        </thead>
        <tbody>
          {open
            .sort((a, b) => (a.s.cargoCutoffOn < b.s.cargoCutoffOn ? -1 : 1))
            .map((j) => {
              const left = daysBetween(plan.today, j.s.cargoCutoffOn);
              return (
                <tr key={j.s.id}>
                  <td className="nowrap">
                    <Link href={`/production/${j.s.id}`}>{j.s.shopOrderNo}</Link>
                  </td>
                  <td>
                    {j.customer.name}
                    <div className="small">
                      <Link href={`/orders/${j.order.id}`}>{j.order.orderNo}</Link>
                    </div>
                  </td>
                  <td>
                    {j.blend.code}
                    <div className="small muted">
                      {num(j.s.units)} x {j.pack.code}
                    </div>
                  </td>
                  <td className="n">{num(j.s.kg)}</td>
                  <td>{j.machine.name}</td>
                  <td className="nowrap small">
                    {j.slot?.startDay ? `${shortDate(j.slot.startDay)} to ${shortDate(j.slot.finishDay)}` : "Not scheduled"}
                  </td>
                  <td className={`nowrap ${j.s.late ? "worse" : ""}`}>
                    {shortDate(j.s.cargoCutoffOn)}
                    <div className="small muted">{left < 0 ? "passed" : left === 0 ? "today" : `in ${left} d`}</div>
                  </td>
                  <td>
                    <div className="row">
                      <Pill tone={SHOP_TONE[j.s.status]}>{SHOP_STATUS[j.s.status as keyof typeof SHOP_STATUS]}</Pill>
                      {j.s.late && <Pill tone="bad">Late</Pill>}
                      {j.blockers.length > 0 && <Pill tone="warn">Blocked</Pill>}
                    </div>
                    {j.blockers.map((b) => (
                      <div className="small worse" key={b}>
                        {b}
                      </div>
                    ))}
                  </td>
                  <td>
                    {edit && j.s.status === "planned" && j.blockers.length === 0 && <StepButton id={j.s.id} step="release" label="Release" />}
                    {edit && j.s.status === "released" && <StepButton id={j.s.id} step="start" label="Start" />}
                    {edit && j.s.status === "running" && (
                      <Link className="btn small secondary" href={`/production/${j.s.id}`}>
                        Finish
                      </Link>
                    )}
                  </td>
                </tr>
              );
            })}
        </tbody>
      </Table>
      {open.length === 0 && <p className="empty">No open shop orders. Allocate an order&apos;s stock, then plan production from the order page.</p>}
    </>
  );
}

function StepButton({ id, step, label }: { id: number; step: string; label: string }) {
  return (
    <form action={shopOrderAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="step" value={step} />
      <input type="hidden" name="back" value="/production" />
      <button className="small">{label}</button>
    </form>
  );
}
