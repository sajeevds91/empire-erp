import Link from "next/link";
import { Check } from "lucide-react";
import { getDb } from "@/db/client";
import { requireCustomer } from "@/lib/portal-auth";
import { Flash } from "@/app/_ui/flash";
import { ContainerIcons } from "@/app/_ui/container-icons";
import { shortDate, tonnes } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { STAGES } from "@/domain/order-progress";
import { portalOrderProgress, portalOverview } from "@/services/customer-portal";
import { StagePill } from "../_parts/shared";
import { PortalChrome } from "../chrome";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your orders", robots: { index: false } };

const NEXT: Record<string, string> = {
  planned: "Your order is confirmed and booked into the factory plan.",
  blending: "Your tea is being blended to its standard.",
  packing: "Your tea is being packed.",
  qc_passed: "Packed and passed by quality. Next: loading into the container at Mombasa.",
  loaded: "Loaded into its container. Follow it under Shipments.",
};

/** Every open order with its five steps, then each purchase order by the container. */
export default async function PortalOrders({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const c = await requireCustomer();
  const db = await getDb();
  const [progress, o] = await Promise.all([portalOrderProgress(db, c.customer.id), portalOverview(db, c.customer.id, todayIso())]);
  return (
    <PortalChrome preview={c.preview} company={c.customer.name} person={c.user.name} current="/portal/orders">
      <div className="pt-ph">
        <div className="grow">
          <h1>Your orders</h1>
          <div className="sub">Orders from confirmation until they are loaded, and every purchase order by the container.</div>
        </div>
      </div>
      <Flash sp={sp} />

      {progress.length === 0 && (
        <section className="pt-card">
          <div className="pt-empty">
            No orders in progress. <Link href="/portal/plan">Plan a container</Link> to send us your next one.
          </div>
        </section>
      )}

      {progress.map((p) => {
        const at = STAGES.findIndex((s) => s.key === p.stage);
        return (
          <section key={p.orderId} className="pt-card pt-order" id={p.orderNo}>
            <div className="pt-ch">
              <h2>{p.poNo ? `${p.poNo}` : p.orderNo}</h2>
              <StagePill stage={p.stage} />
              <span className="grow" />
              <span className="small muted">Order {p.orderNo}</span>
            </div>
            <div className="pt-cb">
              <ol className="pt-track" aria-label={`${p.poNo ?? p.orderNo}: ${STAGES[at].label}`}>
                {STAGES.map((s, i) => (
                  <li key={s.key} className={i < at ? "done" : i === at ? "cur" : "todo"} aria-current={i === at ? "step" : undefined}>
                    <span className="dot">{i < at ? <Check size={15} aria-hidden="true" /> : i + 1}</span>
                    <span className="tt">{s.label}</span>
                  </li>
                ))}
              </ol>
              <p className="pt-track-note">{NEXT[p.stage]}</p>
            </div>
            <div className="pt-facts">
              <div>
                <div className="l">Total quantity</div>
                <div className="v big">{tonnes(p.kg)}</div>
              </div>
              <div>
                <div className="l">Teas</div>
                <div className="v">{p.blends.length ? p.blends.join(", ") : "To be confirmed"}</div>
              </div>
              <div>
                <div className="l">Cargo cut-off</div>
                <div className="v">{p.shipBy ? shortDate(p.shipBy, true) : "To follow"}</div>
              </div>
              <div>
                <div className="l">Shipment</div>
                <div className="v">{p.shipmentNo ? <Link href={`/portal/shipments?ship=${encodeURIComponent(p.shipmentNo)}`}>{p.shipmentNo}</Link> : "Not booked yet"}</div>
              </div>
            </div>
          </section>
        );
      })}

      {o.pos.length > 0 && (
        <section className="pt-card">
          <div className="pt-ch">
            <h2>
              Your purchase orders <span className="cnt">({o.pos.length})</span>
            </h2>
          </div>
          {o.pos.map((p) => (
            <div key={p.po.id} className="pt-po">
              <div className="pt-po-head">
                <b>{p.po.poNo}</b>
                <span className="muted small">
                  {p.containers} × {p.po.containerType === "20" ? "20 ft" : p.po.containerType === "40" ? "40 ft" : "40 ft high cube"}
                </span>
                <span className="grow" />
                <span className="small">
                  <b>{p.shipped}</b> delivered · <b>{p.onTheWay}</b> on the water · <b>{p.pending}</b> to ship
                </span>
              </div>
              <ContainerIcons shipped={p.shipped} onTheWay={p.onTheWay} pending={p.pending} label={`${p.po.poNo}: ${p.shipped} delivered, ${p.onTheWay} on the water, ${p.pending} to ship`} />
            </div>
          ))}
        </section>
      )}
    </PortalChrome>
  );
}
