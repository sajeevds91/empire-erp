import Link from "next/link";
import { getDb } from "@/db/client";
import { requireCustomer } from "@/lib/portal-auth";
import { Flash } from "@/app/_ui/flash";
import { MiniBars } from "@/app/_ui/charts";
import { ContainerIcons } from "@/app/_ui/container-icons";
import { RunDownChart } from "@/app/_ui/rundown-chart";
import { WorldMap } from "@/app/_ui/world-map";
import { money, Pill, shortDate, tonnes } from "@/app/_ui/ui";
import { daysBetween, todayIso } from "@/domain/dates";
import { sampleTracking } from "@/integrations/tracking";
import { portalOrderProgress, portalOverview, portalRundown, portalShipments } from "@/services/customer-portal";
import { preShipmentPhotos } from "@/services/quality";
import { portCoords } from "@/domain/routes";
import { StageTrack } from "./_parts/stage-track";
import { VoyageCard } from "./_parts/voyage";
import { InstallApp } from "./_parts/install-app";
import { PortalChrome } from "./chrome";

export const dynamic = "force-dynamic";
export const metadata = { title: "Overview", robots: { index: false } };

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const STATUS: Record<string, string> = { booked: "Booked", loaded: "Loaded at Mombasa", shipped: "On the water", arrived: "Arrived" };

function etaLabel(eta: string | null, today: string, status: string) {
  if (!eta) return "Arrival date to follow";
  const d = daysBetween(today, eta);
  if (status === "arrived") return `Arrived ${shortDate(eta, true)}`;
  if (d < 0) return `Due ${shortDate(eta, true)}, running late`;
  if (d === 0) return "Due today";
  return `Due ${shortDate(eta, true)}, in ${d} day${d === 1 ? "" : "s"}`;
}

/** The buyer's home page: containers at sea, POs, stock run-down, purchases and what they owe. Everything is for the signed-in customer only. */
export default async function PortalHome({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const c = await requireCustomer();
  const db = await getDb();
  const today = todayIso();
  const [o, ships, rd, progress, photos] = await Promise.all([
    portalOverview(db, c.customer.id, today),
    portalShipments(db, c.customer.id, sampleTracking, today),
    portalRundown(db, c.customer.id, today),
    portalOrderProgress(db, c.customer.id),
    preShipmentPhotos(db, c.customer.id),
  ]);
  const moving = ships.filter((s) => s.status !== "arrived");
  const selected = ships.find((s) => s.shipmentNo === sp.ship)?.shipmentNo ?? moving.find((s) => s.status === "shipped")?.shipmentNo ?? null;
  // Without a choice, open the container at sea that has tea photos to show, then the next one due.
  const withPhotos = (no: string) => photos.some((p) => ships.find((s) => s.shipmentNo === no)?.orders.includes(p.orderNo));
  const sel = ships.find((s) => s.shipmentNo === sp.ship) ?? moving.find((s) => s.status === "shipped" && withPhotos(s.shipmentNo)) ?? ships.find((s) => s.shipmentNo === selected) ?? moving[0] ?? null;
  const v = sel?.voyage ?? null;
  const mapVoyage = v
    ? {
        lanes: v.lanes,
        current: v.leg.kind === "sailing" ? v.leg.from : null,
        calls: v.calls.flatMap((c, i) => {
          const at = portCoords(c.port);
          return at ? [{ port: c.port, coords: at, mine: i === v.destinationIndex }] : [];
        }),
      }
    : null;
  const selPhotos = sel ? photos.filter((p) => sel.orders.includes(p.orderNo)) : [];
  const cur = o.payables[0]?.currency ?? c.customer.currency ?? "USD";
  const nextEta = moving.filter((s) => s.eta).sort((a, b) => a.eta!.localeCompare(b.eta!))[0];
  const ports = [c.customer.destinationPort, ...ships.map((s) => s.to)].filter((p): p is string => !!p);
  const firstName = c.user.name.split(" ")[0];
  return (
    <PortalChrome preview={c.preview} company={c.customer.name} person={c.user.name} current="/portal">
      <div className="pt-head">
        <div>
          <h1>Hello, {firstName}</h1>
          <p className="muted">
            {moving.length ? `${moving.length} container${moving.length === 1 ? "" : "s"} on the way to you.` : "Nothing on the way to you right now."}
          </p>
        </div>
        <Link className="btn" href="/portal/plan">
          Plan a container
        </Link>
      </div>
      <Flash sp={sp} />

      <div className="pt-stats">
        <div className="stat">
          <div className="l">Bought in the last 12 months</div>
          <div className="v">{tonnes(o.totals.kg12m)}</div>
          <div className="s">{money(o.totals.value12m, cur)}</div>
        </div>
        <div className="stat">
          <div className="l">On the water</div>
          <div className="v">{o.totals.atSea}</div>
          <div className="s">{nextEta ? `Next: ${etaLabel(nextEta.eta, today, nextEta.status)}` : "None due"}</div>
        </div>
        <div className="stat">
          <div className="l">Your tea lasts until about</div>
          <div className="v">{rd.runOutOn ? shortDate(rd.runOutOn, true) : "–"}</div>
          <div className={`s${rd.reorderBy && rd.reorderBy < today ? " warn" : ""}`}>{rd.reorderBy ? `Order by ${shortDate(rd.reorderBy, true)}` : "Tell us your monthly use"}</div>
        </div>
        <div className="stat">
          <div className="l">You owe</div>
          <div className="v">{money(o.totals.outstanding, cur)}</div>
          <div className={`s${o.totals.overdue > 0 ? " bad" : ""}`}>{o.totals.overdue > 0 ? `${money(o.totals.overdue, cur)} past due` : "Nothing past due"}</div>
        </div>
      </div>

      {progress.length > 0 && (
        <section className="panel">
          <h3>Your orders</h3>
          <ul className="pt-orders">
            {progress.map((p) => (
              <li key={p.orderId}>
                <div className="pt-order-top">
                  <b>{p.poNo ?? p.orderNo}</b>
                  <span className="small muted">
                    {[p.blends.join(", "), tonnes(p.kg), p.shipBy ? `cargo cut-off ${shortDate(p.shipBy, true)}` : null].filter(Boolean).join(", ")}
                  </span>
                </div>
                <StageTrack stage={p.stage} label={p.poNo ?? p.orderNo} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel pt-map">
        <div className="pt-map-fig">
          <WorldMap
            label={`Containers on the way from Mombasa to ${c.customer.destinationPort ?? "your port"}`}
            ships={ships.filter((s) => s.status !== "arrived").map((s) => ({ shipmentNo: s.shipmentNo, eta: s.eta, etaLabel: etaLabel(s.eta, today, s.status), to: s.to, status: s.status, lat: s.position.lat, lon: s.position.lon }))}
            ports={ports}
            selected={sel?.shipmentNo ?? null}
            voyage={mapVoyage}
          />
          <p className="small muted">Positions are estimated from the sailing and arrival dates the shipping line gives us.</p>
        </div>
        <div className="pt-ships">
          <h3>Your shipments</h3>
          {ships.length === 0 && <p className="muted">No shipments yet.</p>}
          <ul>
            {ships.map((s) => (
              <li key={s.shipmentNo} aria-current={s.shipmentNo === sel?.shipmentNo ? "true" : undefined}>
                <Link href={`/portal?ship=${encodeURIComponent(s.shipmentNo)}#shipment`} scroll={false}>
                  <span className="pt-ship-top">
                    <b>{s.shipmentNo}</b>
                    <Pill tone={s.status === "arrived" ? "good" : s.status === "shipped" ? "liquor" : "leaf"}>{STATUS[s.status] ?? s.status}</Pill>
                  </span>
                  <span className="small">{etaLabel(s.eta, today, s.status)}</span>
                  <span className="small muted">
                    {[s.vessel, s.line, tonnes(s.kg)].filter(Boolean).join(", ")}
                  </span>
                  {s.status === "shipped" && (
                    <span className="pt-progress" aria-label={`${Math.round(s.position.pct * 100)}% of the voyage`}>
                      <i style={{ width: `${Math.round(s.position.pct * 100)}%` }} />
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {sel && (v || selPhotos.length > 0) && (
        <section className="panel pt-detail" id="shipment">
          <h3>{sel.shipmentNo}</h3>
          <div className="pt-detail-grid">
            {v && <VoyageCard v={v} today={today} />}
            <div>
              <h4>Your tea before loading</h4>
              {selPhotos.length === 0 ? (
                <p className="small muted">Photos of the cup, the infused leaf and the dry leaf appear here once quality has checked the tea for this container.</p>
              ) : (
                selPhotos.map((p) => (
                  <figure key={p.checkId} className="qc-photos-set">
                    <div className="qc-photo-row">
                      {(["cup", "infused", "dry"] as const)
                        .filter((k) => p.photos[k])
                        .map((k) => (
                          <a key={k} href={`/portal/photo/${p.checkId}/${k}`} target="_blank" rel="noopener">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={`/portal/photo/${p.checkId}/${k}`} alt={`${p.blend}: ${k === "cup" ? "the cup" : k === "infused" ? "the infused leaf" : "the dry leaf"}`} loading="lazy" />
                            <span className="small">{k === "cup" ? "Cup" : k === "infused" ? "Infused leaf" : "Dry leaf"}</span>
                          </a>
                        ))}
                    </div>
                    <figcaption className="small">
                      <b>{p.blend}</b>, {p.orderNo}. {p.moisturePct != null ? `Moisture ${p.moisturePct}%. ` : ""}
                      {[p.appearance, p.liquor].filter(Boolean).join(". ")}
                    </figcaption>
                  </figure>
                ))
              )}
            </div>
          </div>
        </section>
      )}

      {o.pos.length > 0 && (
        <section className="panel">
          <h3>Your purchase orders</h3>
          <div className="pt-pos">
            {o.pos.map((p) => (
              <div key={p.po.id} className="pt-po">
                <div className="pt-po-head">
                  <b>{p.po.poNo}</b>
                  <span className="muted small">
                    {p.containers} × {p.po.containerType === "20" ? "20 ft" : p.po.containerType === "40" ? "40 ft" : "40 ft high cube"}
                  </span>
                </div>
                <ContainerIcons shipped={p.shipped} onTheWay={p.onTheWay} pending={p.pending} label={`${p.po.poNo}: ${p.shipped} delivered, ${p.onTheWay} on the water, ${p.pending} to ship`} />
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="pt-grid">
        <section className="panel">
          <h3>Tea in your warehouse</h3>
          <p className="small muted" style={{ marginTop: 0 }}>
            At {tonnes(c.customer.monthlyUseKg ?? 0)} a month, with containers counted in on their arrival dates. Lead time {c.customer.leadTimeDays} days, plus a month in hand.
          </p>
          <RunDownChart months={rd.months} today={today} reorderBy={rd.reorderBy} runOutOn={rd.runOutOn} />
          <p className={rd.reorderBy && rd.reorderBy < today ? "msg error" : "msg info"} style={{ marginBottom: 0 }}>
            {rd.advice}
          </p>
        </section>
        <section className="panel">
          <h3>What you bought, by month</h3>
          <p className="small muted" style={{ marginTop: 0 }}>
            Shipped kg, the last 12 months.
          </p>
          <MiniBars data={o.purchases.map((p) => ({ label: MON[Number(p.month.slice(5)) - 1], value: p.kg, note: money(p.value, cur) }))} format={tonnes} height={200} />
        </section>
      </div>

      <section className="panel">
        <h3>Invoices to pay</h3>
        {o.payables.length === 0 ? (
          <p className="muted">Nothing to pay. Thank you.</p>
        ) : (
          <div className="table-wrap" style={{ marginBottom: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th className="hide-sm">Issued</th>
                  <th>Due</th>
                  <th className="n hide-sm">Amount</th>
                  <th className="n">Left to pay</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {o.payables.map((p) => (
                  <tr key={p.invoiceNo}>
                    <td>{p.invoiceNo}</td>
                    <td className="hide-sm">{shortDate(p.issuedOn, true)}</td>
                    <td>{shortDate(p.dueOn, true)}</td>
                    <td className="n hide-sm">{money(p.amount, p.currency, 2)}</td>
                    <td className="n">{money(p.balance, p.currency, 2)}</td>
                    <td>{p.state === "overdue" ? <Pill tone="bad">Past due</Pill> : <Pill>Open</Pill>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="panel pt-app">
        <div>
          <h3>Get the app</h3>
          <p className="small muted" style={{ marginTop: 0 }}>
            Put Empire Kenya on your phone&apos;s home screen to follow your containers, see your tea before it ships and plan your next order.
          </p>
        </div>
        <InstallApp />
      </section>
    </PortalChrome>
  );
}
