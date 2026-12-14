import Link from "next/link";
import { ne } from "drizzle-orm";
import { getDb } from "@/db/client";
import { shopOrders } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { Flash } from "@/app/_ui/flash";
import { num, PageHead, Panel, shortDate, Table } from "@/app/_ui/ui";
import { addDays, todayIso } from "@/domain/dates";
import { listEmployees, musterBetween } from "@/services/people";
import { recordMusterAction } from "@/app/actions/v2";

export const metadata = { title: "Daily muster" };

/** Who came in, on which shift and which shop order. Casual pay and post-costing labour both come from here. */
export default async function MusterPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  await requireUser("recordMuster");
  const db = await getDb();
  const today = todayIso();
  const day = sp.day && /^\d{4}-\d{2}-\d{2}$/.test(sp.day) ? sp.day : today;
  const from = addDays(day, -13);
  const [staff, rows, open] = await Promise.all([listEmployees(db, { activeOnly: true }), musterBetween(db, from, day), db.select().from(shopOrders).where(ne(shopOrders.status, "done"))]);
  const casuals = staff.filter((e) => e.kind === "casual");
  const onDay = rows.filter((r) => r.m.workDate === day);
  const days = Array.from({ length: 14 }, (_, i) => addDays(from, i));
  return (
    <>
      <PageHead
        title="Daily muster"
        lede="Tick who worked the shift and the shop order they worked on. Casual pay and the labour cost on each order both come from this."
        actions={
          <div className="row">
            <Link className="btn secondary small" href={`/people/muster?day=${addDays(day, -1)}`}>
              Previous day
            </Link>
            {day !== today && (
              <Link className="btn secondary small" href={`/people/muster?day=${addDays(day, 1)}`}>
                Next day
              </Link>
            )}
          </div>
        }
      />
      <Flash sp={sp} />
      <div className="split">
        <Panel title={`Shift register, ${shortDate(day, true)}`}>
          <form action={recordMusterAction} className="stack">
            <input type="hidden" name="workDate" value={day} />
            <div className="row">
              <label>
                Shift
                <select name="shift">
                  <option value="day">Day, 06:00 to 16:15</option>
                  <option value="night">Night, 16:15 to 02:30</option>
                </select>
              </label>
              <label style={{ flex: 1 }}>
                Shop order
                <select name="shopOrderId">
                  <option value="">General work</option>
                  {open.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.shopOrderNo}, {num(s.kg)} kg
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Days
                <select name="days">
                  <option value="1">Full</option>
                  <option value="0.5">Half</option>
                </select>
              </label>
            </div>
            <fieldset style={{ border: "1px solid var(--rule)", borderRadius: 6, padding: "10px 14px", display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(190px,1fr))", gap: 8 }}>
              <legend className="small muted">Casuals</legend>
              {casuals.map((e) => {
                const here = onDay.find((r) => r.e.id === e.id);
                return (
                  <label key={e.id} className="check">
                    <input type="checkbox" name="employeeId" value={e.id} defaultChecked={!!here} />
                    {e.name}
                    {here && <span className="small muted">({here.m.shift})</span>}
                  </label>
                );
              })}
            </fieldset>
            <div>
              <button>Save muster</button>
            </div>
          </form>
        </Panel>
        <Panel title="On this day">
          {onDay.length === 0 ? (
            <p className="muted small">Nobody recorded yet.</p>
          ) : (
            <ul className="list-plain">
              {onDay.map((r) => (
                <li key={r.m.id}>
                  <span className="small">{r.e.name}</span>
                  <span className="when">
                    {r.m.shift}
                    {r.so ? `, ${r.so.shopOrderNo}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      <h2>Last two weeks</h2>
      <Table>
        <thead>
          <tr>
            <th>Name</th>
            {days.map((d) => (
              <th key={d} className="n" style={{ fontWeight: d === day ? 700 : 500 }}>
                {Number(d.slice(8))}
              </th>
            ))}
            <th className="n">Days</th>
          </tr>
        </thead>
        <tbody>
          {casuals.map((e) => {
            const mine = rows.filter((r) => r.e.id === e.id);
            return (
              <tr key={e.id}>
                <td className="nowrap">{e.name}</td>
                {days.map((d) => {
                  const ds = mine.filter((r) => r.m.workDate === d);
                  return (
                    <td key={d} className="n" title={ds.map((r) => r.m.shift).join(", ")} style={{ color: ds.length ? "var(--leaf)" : "var(--rule-2)" }}>
                      {ds.length ? (ds.some((r) => r.m.shift === "night") ? "N" : "D") : "–"}
                    </td>
                  );
                })}
                <td className="n">
                  <b>{num(mine.reduce((s, r) => s + r.m.days, 0), 1)}</b>
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      <p className="hint">D day shift, N night shift.</p>
    </>
  );
}
