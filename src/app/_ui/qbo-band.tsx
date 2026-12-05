import Link from "next/link";
import { AGE_COLORS, StackBar } from "./charts";
import { usd } from "./ui";
import { syncQboAction } from "@/app/actions/quickbooks";

type Summary = Awaited<ReturnType<typeof import("@/integrations/quickbooks/sync").qboSummary>>;

const BUCKET = (b: string) => (b === "current" ? "Not yet due" : `${b} days late`);

function when(d: Date | null) {
  if (!d) return "never";
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });
}

/** What QuickBooks says the company is owed and owes. Read-only: the ERP never writes to QuickBooks. */
export function QboBand({ s, canSync, back, full }: { s: Summary; canSync: boolean; back: string; full?: boolean }) {
  return (
    <section className="panel qbo-band">
      <header className="qbo-head">
        <div>
          <h3>From QuickBooks</h3>
          <p className="small muted">
            Read-only, last synced {when(s.lastSyncAt)}.{" "}
            {s.mode === "sample" ? "Sample books built from the ERP until a QuickBooks company is connected." : "Live company."}{" "}
            {!full && <Link href="/finance/quickbooks">See the documents</Link>}
          </p>
          {s.lastError && <p className="small bad">Last sync failed: {s.lastError}</p>}
        </div>
        {canSync && (
          <form action={syncQboAction}>
            <input type="hidden" name="back" value={back} />
            <button className="secondary small">Sync now</button>
          </form>
        )}
      </header>
      <div className="qbo-stats">
        <div className="stat">
          <div className="l">Customers owe us</div>
          <div className="v">{usd(s.receivables)}</div>
          <div className={`s${s.overdue > 0 ? " bad" : ""}`}>{usd(s.overdue)} past due</div>
        </div>
        <div className="stat">
          <div className="l">We owe suppliers</div>
          <div className="v">{usd(s.payables)}</div>
          <div className="s">{usd(s.dueIn14)} due in the next 14 days</div>
        </div>
        <div className="qbo-aged">
          <div className="l small muted">Receivables by age</div>
          <StackBar parts={s.agedAr.map((b, i) => ({ label: BUCKET(b.bucket), value: b.amount, color: AGE_COLORS[i] }))} />
        </div>
        <div className="qbo-aged">
          <div className="l small muted">Payables by age</div>
          <StackBar parts={s.agedAp.map((b, i) => ({ label: BUCKET(b.bucket), value: b.amount, color: AGE_COLORS[i] }))} />
        </div>
      </div>
    </section>
  );
}
