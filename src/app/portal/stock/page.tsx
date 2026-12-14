import Link from "next/link";
import { Info } from "lucide-react";
import { getDb } from "@/db/client";
import { requireCustomer } from "@/lib/portal-auth";
import { Flash } from "@/app/_ui/flash";
import { MiniBars } from "@/app/_ui/charts";
import { RunDownChart } from "@/app/_ui/rundown-chart";
import { money, shortDate, tonnes } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { portalOverview, portalRundown } from "@/services/customer-portal";
import { PortalChrome } from "../chrome";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your stock", robots: { index: false } };

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** How long the buyer's tea lasts, when to reorder, and what they bought month by month. */
export default async function PortalStock({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const c = await requireCustomer();
  const db = await getDb();
  const today = todayIso();
  const [rd, o] = await Promise.all([portalRundown(db, c.customer.id, today), portalOverview(db, c.customer.id, today)]);
  const cur = o.payables[0]?.currency ?? c.customer.currency ?? "USD";
  const late = !!rd.reorderBy && rd.reorderBy < today;
  return (
    <PortalChrome preview={c.preview} company={c.customer.name} person={c.user.name} current="/portal/stock">
      <div className="pt-ph">
        <div className="grow">
          <h1>Your stock</h1>
          <div className="sub">
            At {tonnes(c.customer.monthlyUseKg ?? 0)} a month, with containers counted in on their arrival dates. Lead time {c.customer.leadTimeDays} days, plus a month in hand.
          </div>
        </div>
        <Link className="pt-btn" href="/portal/plan">
          Plan your next container
        </Link>
      </div>
      <Flash sp={sp} />

      <div className={`pt-mstrip ${late ? "crit" : "info"}`}>
        <Info size={16} aria-hidden="true" />
        <span>{rd.advice}</span>
      </div>

      <div className="pt-strip">
        <div>
          <div className="l">Your tea lasts until about</div>
          <div className="v">{rd.runOutOn ? shortDate(rd.runOutOn, true) : "–"}</div>
          <div className="f">At your monthly use</div>
        </div>
        <div>
          <div className="l">Order by</div>
          <div className="v">{rd.reorderBy ? shortDate(rd.reorderBy, true) : "–"}</div>
          <div className={`f${late ? " crit" : ""}`}>{late ? "Already passed" : `${c.customer.leadTimeDays} days to reach you`}</div>
        </div>
        <div>
          <div className="l">Bought in the last 12 months</div>
          <div className="v">{tonnes(o.totals.kg12m)}</div>
          <div className="f">{money(o.totals.value12m, cur)}</div>
        </div>
        <div>
          <div className="l">On the water now</div>
          <div className="v">{o.totals.atSea}</div>
          <div className="f">Counted in on arrival</div>
        </div>
      </div>

      <div className="pt-cols even">
        <section className="pt-card">
          <div className="pt-ch">
            <h2>Tea in your warehouse</h2>
          </div>
          <div className="pt-cb">
            <RunDownChart months={rd.months} today={today} reorderBy={rd.reorderBy} runOutOn={rd.runOutOn} />
          </div>
        </section>
        <section className="pt-card">
          <div className="pt-ch">
            <h2>What you bought, by month</h2>
            <span className="cnt small">Shipped kg, the last 12 months</span>
          </div>
          <div className="pt-cb">
            <MiniBars data={o.purchases.map((p) => ({ label: MON[Number(p.month.slice(5)) - 1], value: p.kg, note: money(p.value, cur) }))} format={tonnes} height={200} />
          </div>
        </section>
      </div>
    </PortalChrome>
  );
}
