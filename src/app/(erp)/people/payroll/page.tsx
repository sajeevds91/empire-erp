import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { Flash } from "@/app/_ui/flash";
import { kes, num, PageHead, Panel, shortDate, Stat, Table } from "@/app/_ui/ui";
import { addDays, monthOf, todayIso } from "@/domain/dates";
import { payrollPreview } from "@/services/people";

export const metadata = { title: "Payroll" };

const monthLabel = (p: string) => new Date(`${p}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** A preview, not a payroll run: gross to net for every active employee on the dated rate table. */
export default async function PayrollPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  await requireUser("editPeople");
  const db = await getDb();
  const period = sp.period && /^\d{4}-\d{2}$/.test(sp.period) ? sp.period : monthOf(todayIso());
  const p = await payrollPreview(db, period);
  const prev = monthOf(addDays(`${period}-01`, -1));
  const next = monthOf(addDays(`${period}-01`, 32));
  const t = p.totals;
  return (
    <>
      <PageHead
        title={`Payroll preview, ${monthLabel(period)}`}
        lede={`Rates in force from ${shortDate(p.rates.validFrom, true)}. Casuals are paid for the days in the muster so far. Check the figures against KRA and the payroll provider before paying.`}
        actions={
          <div className="row">
            <Link className="btn secondary small" href={`/people/payroll?period=${prev}`}>
              {monthLabel(prev)}
            </Link>
            <Link className="btn secondary small" href={`/people/payroll?period=${next}`}>
              {monthLabel(next)}
            </Link>
          </div>
        }
      />
      <Flash sp={sp} />
      <div className="dash" style={{ marginBottom: 16 }}>
        <Panel className="s8" title="Totals">
          <div className="stats">
            <Stat label="Gross pay" value={kes(t.gross)} />
            <Stat label="Net to staff" value={kes(t.net)} sub={`Bank ${kes(t.bank)}, M-Pesa ${kes(t.mpesa)}`} />
            <Stat label="PAYE to KRA" value={kes(t.paye)} />
            <Stat label="Cost to the company" value={kes(t.employerCost)} sub="Gross plus employer NSSF and housing levy" />
          </div>
        </Panel>
        <Panel className="s4" title="Statutory, this month">
          <dl className="pairs">
            <dt>NSSF, both shares</dt>
            <dd className="num">{kes(t.nssf + t.employerNssf)}</dd>
            <dt>SHIF</dt>
            <dd className="num">{kes(t.shif)}</dd>
            <dt>Housing levy, both</dt>
            <dd className="num">{kes(t.housing + t.employerHousing)}</dd>
            <dt>PAYE</dt>
            <dd className="num">{kes(t.paye)}</dd>
          </dl>
          <p className="hint" style={{ marginTop: 10, marginBottom: 0 }}>
            Due by the 9th of next month. Rates live in Settings as a dated table, so a change in the Finance Act is a new row, not a code change.
          </p>
        </Panel>
      </div>
      <Table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Terms</th>
            <th className="n">Days</th>
            <th className="n">Gross</th>
            <th className="n">NSSF</th>
            <th className="n">SHIF</th>
            <th className="n">Housing</th>
            <th className="n">PAYE</th>
            <th className="n">Net</th>
            <th>Paid by</th>
          </tr>
        </thead>
        <tbody>
          {p.rows.map((r) => (
            <tr key={r.employee.id}>
              <td>
                {r.employee.name}
                <div className="small muted">{r.employee.jobTitle}</div>
              </td>
              <td className="small">{r.employee.kind}</td>
              <td className="n">{r.daysWorked ?? "–"}</td>
              <td className="n">{num(r.slip.gross)}</td>
              <td className="n">{num(r.slip.nssf)}</td>
              <td className="n">{num(r.slip.shif)}</td>
              <td className="n">{num(r.slip.housing)}</td>
              <td className="n">{num(r.slip.paye)}</td>
              <td className="n">
                <b>{num(r.slip.net)}</b>
              </td>
              <td>{r.employee.payMethod === "mpesa" ? "M-Pesa" : "Bank"}</td>
            </tr>
          ))}
          <tr className="total">
            <td colSpan={3}>Total, KES</td>
            <td className="n">{num(t.gross)}</td>
            <td className="n">{num(t.nssf)}</td>
            <td className="n">{num(t.shif)}</td>
            <td className="n">{num(t.housing)}</td>
            <td className="n">{num(t.paye)}</td>
            <td className="n">{num(t.net)}</td>
            <td></td>
          </tr>
        </tbody>
      </Table>
    </>
  );
}
