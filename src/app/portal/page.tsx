import Link from "next/link";
import { Info, Mail } from "lucide-react";
import { getDb } from "@/db/client";
import { requireCustomer } from "@/lib/portal-auth";
import { Flash } from "@/app/_ui/flash";
import { money, shortDate, tonnes } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { sampleTracking } from "@/integrations/tracking";
import { portalAccountManager, portalOrderProgress, portalOverview, portalRundown, portalShipments, portalUpdates } from "@/services/customer-portal";
import { InstallApp } from "./_parts/install-app";
import { Chev, etaLabel, greeting, MiniTrack, MiniVoyage, ShipPill, StagePill } from "./_parts/shared";
import { PortalChrome } from "./chrome";

export const dynamic = "force-dynamic";
export const metadata = { title: "Overview", robots: { index: false } };

/** The buyer's home page: a strip of figures, orders in progress, ships on the way, what changed lately and who to call. Everything is for the signed-in customer only. */
export default async function PortalHome({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const c = await requireCustomer();
  const db = await getDb();
  const today = todayIso();
  const [o, ships, rd, progress, updates, manager] = await Promise.all([
    portalOverview(db, c.customer.id, today),
    portalShipments(db, c.customer.id, sampleTracking, today),
    portalRundown(db, c.customer.id, today),
    portalOrderProgress(db, c.customer.id),
    portalUpdates(db, c.customer.id, today),
    portalAccountManager(db, c.customer.id),
  ]);
  const moving = ships.filter((s) => s.status !== "arrived");
  const nextEta = moving.filter((s) => s.eta).sort((a, b) => a.eta!.localeCompare(b.eta!))[0];
  const cur = o.payables[0]?.currency ?? c.customer.currency ?? "USD";
  const inFactory = progress.filter((p) => p.stage === "blending" || p.stage === "packing").length;
  const firstName = c.user.name.replace(/\(.*\)/, "").trim().split(" ")[0];
  const reorderLate = !!rd.reorderBy && rd.reorderBy < today;
  return (
    <PortalChrome preview={c.preview} company={c.customer.name} person={c.user.name} current="/portal">
      <div className="pt-ph">
        <div className="grow">
          <h1>
            {greeting()}, {firstName}
          </h1>
          <div className="sub">{[c.customer.name, `Customer ${c.customer.code}`, c.customer.destinationPort ? `Ships to ${c.customer.destinationPort}` : null].filter(Boolean).join(" · ")}</div>
        </div>
      </div>
      <Flash sp={sp} />

      <div className="pt-strip">
        <Link href="/portal/orders">
          <div className="l">Orders in progress</div>
          <div className="v">{progress.length}</div>
          <div className="f">{inFactory ? `${inFactory} in the factory now` : "None in the factory right now"}</div>
        </Link>
        <Link href="/portal/shipments">
          <div className="l">Shipments on the way</div>
          <div className="v">{moving.length}</div>
          <div className="f">{nextEta ? `Next arrival ${shortDate(nextEta.eta!, true)}` : "None due"}</div>
        </Link>
        <Link href="/portal/invoices">
          <div className="l">You owe</div>
          <div className="v">{money(o.totals.outstanding, cur)}</div>
          <div className={`f${o.totals.overdue > 0 ? " neg" : ""}`}>{o.totals.overdue > 0 ? `${money(o.totals.overdue, cur)} past due` : `${o.payables.length} invoice${o.payables.length === 1 ? "" : "s"}, nothing past due`}</div>
        </Link>
        <Link href="/portal/stock">
          <div className="l">Your tea lasts until about</div>
          <div className="v">{rd.runOutOn ? shortDate(rd.runOutOn, true) : "–"}</div>
          <div className={`f${reorderLate ? " crit" : ""}`}>{rd.reorderBy ? `Order by ${shortDate(rd.reorderBy, true)}` : "Tell us your monthly use"}</div>
        </Link>
      </div>

      <div className="pt-cols">
        <div>
          <section className="pt-card">
            <div className="pt-ch">
              <h2>
                Orders in progress <span className="cnt">({progress.length})</span>
              </h2>
              <span className="grow" />
              <Link href="/portal/orders">View all orders</Link>
            </div>
            {progress.length === 0 ? (
              <div className="pt-empty">
                Nothing in progress. <Link href="/portal/plan">Plan a container</Link> to start your next order.
              </div>
            ) : (
              progress.slice(0, 6).map((p) => (
                <Link key={p.orderId} className="pt-row" href={`/portal/orders#${p.orderNo}`}>
                  <div className="pt-row-id">
                    <div className="k">{p.poNo ?? p.orderNo}</div>
                    <div className="sub2">{p.poNo ? p.orderNo : "Your order"}</div>
                  </div>
                  <div className="grow">
                    <div>{p.blends.length ? p.blends.join(", ") : "Teas to be confirmed"}</div>
                    <div className="sub2">{tonnes(p.kg)}</div>
                  </div>
                  <div className="pt-phase">
                    <StagePill stage={p.stage} />
                    <MiniTrack stage={p.stage} />
                  </div>
                  <div className="pt-next small muted">{p.shipmentNo ? `On ${p.shipmentNo}` : p.shipBy ? `Cargo cut-off ${shortDate(p.shipBy, true)}` : "Dates to follow"}</div>
                  <Chev />
                </Link>
              ))
            )}
          </section>

          <section className="pt-card">
            <div className="pt-ch">
              <h2>
                Shipments on the way <span className="cnt">({moving.length})</span>
              </h2>
              <span className="grow" />
              <Link href="/portal/shipments">All shipments</Link>
            </div>
            {moving.length === 0 ? (
              <div className="pt-empty">Nothing on the way to you right now.</div>
            ) : (
              moving.slice(0, 6).map((s) => (
                <Link key={s.shipmentNo} className="pt-row" href={`/portal/shipments?ship=${encodeURIComponent(s.shipmentNo)}`}>
                  <div className="pt-row-id">
                    <div className="k">{s.shipmentNo}</div>
                    <div className="sub2">{s.containerNo ?? "Container to follow"}</div>
                  </div>
                  <div className="grow">
                    <div>{[s.vessel, s.line].filter(Boolean).join(" · ") || "Vessel to be named"}</div>
                    <div className="sub2">
                      {s.from} to {s.to ?? "your port"} · {tonnes(s.kg)}
                    </div>
                  </div>
                  <div className="pt-phase">
                    <ShipPill status={s.status} late={!!s.eta && s.eta < today} />
                    <MiniVoyage pct={s.status === "shipped" ? Math.max(0.34, s.position.pct) : s.status === "loaded" ? 0.2 : 0} />
                  </div>
                  <div className="pt-next">
                    <div className="sub2">ETA {s.to ?? ""}</div>
                    <div className="b">{s.eta ? shortDate(s.eta, true) : "To follow"}</div>
                  </div>
                  <Chev />
                </Link>
              ))
            )}
          </section>
        </div>

        <div>
          <section className="pt-card">
            <div className="pt-ch">
              <h2>Latest updates</h2>
            </div>
            {updates.length === 0 ? (
              <div className="pt-empty">Updates on your containers and invoices appear here.</div>
            ) : (
              updates.map((u, i) => (
                <Link key={i} className="pt-upd" href={u.href}>
                  <Info size={16} aria-hidden="true" />
                  <div>
                    <div className="b">{u.title}</div>
                    <div className="small muted">
                      {u.detail}
                      {u.due ? ` ${u.title.startsWith("Invoice") ? "Due" : "Due at port"} ${shortDate(u.due, true)}.` : ""}
                    </div>
                    <div className="sub2">{shortDate(u.on, true)}</div>
                  </div>
                </Link>
              ))
            )}
          </section>

          <section className="pt-card">
            <div className="pt-ch">
              <h2>Your stock</h2>
              <span className="grow" />
              <Link href="/portal/stock">Run-down</Link>
            </div>
            <div className="pt-cb">
              <div className={`pt-mstrip ${reorderLate ? "crit" : "info"}`} style={{ marginBottom: 0 }}>
                <Info size={16} aria-hidden="true" />
                <span>{rd.advice}</span>
              </div>
            </div>
          </section>

          {manager && (
            <section className="pt-card">
              <div className="pt-ch">
                <h2>Your account manager</h2>
              </div>
              <div className="pt-cb">
                <div className="pt-person">
                  <span className="pt-avatar lg gold" aria-hidden="true">
                    {manager.name
                      .split(/\s+/)
                      .map((w) => w[0])
                      .slice(0, 2)
                      .join("")
                      .toUpperCase()}
                  </span>
                  <div>
                    <div className="b">{manager.name}</div>
                    <div className="small muted">Sales, Empire Kenya</div>
                  </div>
                </div>
                <a className="pt-btn" href={`mailto:${manager.email}`}>
                  <Mail size={16} aria-hidden="true" />
                  E-mail
                </a>
              </div>
            </section>
          )}

          <section className="pt-card">
            <div className="pt-ch">
              <h2>Get the app</h2>
            </div>
            <div className="pt-cb">
              <p className="small muted" style={{ marginTop: 0 }}>
                Put Empire Kenya on your phone&apos;s home screen to follow your containers, see your tea before it ships and plan your next order.
              </p>
              <InstallApp />
            </div>
          </section>
        </div>
      </div>
    </PortalChrome>
  );
}
