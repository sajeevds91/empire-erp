import Link from "next/link";
import { getDb } from "@/db/client";
import { requireCustomer } from "@/lib/portal-auth";
import { Flash } from "@/app/_ui/flash";
import { WorldMap } from "@/app/_ui/world-map";
import { shortDate, tonnes } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { portCoords } from "@/domain/routes";
import { sampleTracking } from "@/integrations/tracking";
import { portalShipments } from "@/services/customer-portal";
import { preShipmentPhotos } from "@/services/quality";
import { VoyageCard } from "../_parts/voyage";
import { etaLabel, ShipPill } from "../_parts/shared";
import { PortalChrome } from "../chrome";

export const dynamic = "force-dynamic";
export const metadata = { title: "Shipments", robots: { index: false } };

const TABS = [
  { k: "way", label: "On the way" },
  { k: "done", label: "Arrived" },
];

/** The map of containers at sea, the list of shipments, and the chosen one's voyage and tea photos. */
export default async function PortalShipments({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const c = await requireCustomer();
  const db = await getDb();
  const today = todayIso();
  const [ships, photos] = await Promise.all([portalShipments(db, c.customer.id, sampleTracking, today), preShipmentPhotos(db, c.customer.id)]);
  const moving = ships.filter((s) => s.status !== "arrived");
  const arrived = ships.filter((s) => s.status === "arrived");
  const tab = sp.tab === "done" ? "done" : "way";
  const list = tab === "done" ? arrived : moving;
  // Without a choice, open the container at sea that has tea photos to show, then the next one due.
  const withPhotos = (no: string) => photos.some((p) => ships.find((s) => s.shipmentNo === no)?.orders.includes(p.orderNo));
  const sel = ships.find((s) => s.shipmentNo === sp.ship) ?? moving.find((s) => s.status === "shipped" && withPhotos(s.shipmentNo)) ?? moving.find((s) => s.status === "shipped") ?? moving[0] ?? null;
  const v = sel?.voyage ?? null;
  const mapVoyage = v
    ? {
        lanes: v.lanes,
        current: v.leg.kind === "sailing" ? v.leg.from : null,
        calls: v.calls.flatMap((call, i) => {
          const at = portCoords(call.port);
          return at ? [{ port: call.port, coords: at, mine: i === v.destinationIndex }] : [];
        }),
      }
    : null;
  const selPhotos = sel ? photos.filter((p) => sel.orders.includes(p.orderNo)) : [];
  const ports = [c.customer.destinationPort, ...ships.map((s) => s.to)].filter((p): p is string => !!p);
  const href = (no: string) => `/portal/shipments?${new URLSearchParams({ ...(tab === "done" ? { tab } : {}), ship: no })}#shipment`;
  return (
    <PortalChrome preview={c.preview} company={c.customer.name} person={c.user.name} current="/portal/shipments">
      <div className="pt-ph">
        <div className="grow">
          <h1>Shipments</h1>
          <div className="sub">
            {moving.length ? `${moving.length} container${moving.length === 1 ? "" : "s"} on the way to you.` : "Nothing on the way to you right now."} Positions are estimated from the sailing and
            arrival dates the shipping line gives us.
          </div>
        </div>
      </div>
      <Flash sp={sp} />

      <div className="pt-cols" id="shipment">
        <div>
          <section className="pt-card pt-mapcard">
            <WorldMap
              label={`Containers on the way from Mombasa to ${c.customer.destinationPort ?? "your port"}`}
              ships={moving.map((s) => ({
                shipmentNo: s.shipmentNo,
                eta: s.eta,
                etaLabel: etaLabel(s.eta, today, s.status),
                to: s.to,
                status: s.status,
                lat: s.position.lat,
                lon: s.position.lon,
              }))}
              ports={ports}
              selected={sel?.shipmentNo ?? null}
              voyage={mapVoyage}
            />
          </section>
        </div>
        <div>
          {sel ? (
            <>
              <section className="pt-card">
                <div className="pt-ch">
                  <h2>{sel.shipmentNo}</h2>
                  <ShipPill status={sel.status} late={sel.status !== "arrived" && !!sel.eta && sel.eta < today} />
                  <span className="grow" />
                  <span className="small muted">Orders {sel.orders.join(", ")}</span>
                </div>
                <div className="pt-cb">{v ? <VoyageCard v={v} today={today} /> : <p className="muted">The sailing schedule appears here once the shipping line confirms the vessel.</p>}</div>
              </section>
              <section className="pt-card">
                <div className="pt-ch">
                  <h2>Your tea before loading</h2>
                </div>
                <div className="pt-cb">
                  {selPhotos.length === 0 ? (
                    <p className="small muted" style={{ margin: 0 }}>
                      Photos of the cup, the infused leaf and the dry leaf appear here once quality has checked the tea for this container.
                    </p>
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
              </section>
            </>
          ) : (
            <section className="pt-card">
              <div className="pt-empty">Choose a shipment below to see its voyage.</div>
            </section>
          )}
        </div>
      </div>

      <section className="pt-card">
        <nav className="pt-tabs" aria-label="Shipments">
          {TABS.map((t) => (
            <Link key={t.k} href={t.k === "way" ? "/portal/shipments" : "/portal/shipments?tab=done"} aria-current={tab === t.k ? "page" : undefined}>
              {t.label}
              <span className="n">{t.k === "done" ? arrived.length : moving.length}</span>
            </Link>
          ))}
        </nav>
        {list.length === 0 ? (
          <div className="pt-empty">{tab === "done" ? "No arrivals in the last 30 days." : "Nothing on the way to you right now."}</div>
        ) : (
          <div className="pt-tw">
            <table className="pt-t">
              <thead>
                <tr>
                  <th>Shipment</th>
                  <th>Vessel</th>
                  <th>Route</th>
                  <th>Status</th>
                  <th>Arrival</th>
                  <th className="num">Your tea</th>
                </tr>
              </thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.shipmentNo} className={s.shipmentNo === sel?.shipmentNo ? "sel" : undefined}>
                    <td>
                      <Link className="b" href={href(s.shipmentNo)} scroll={false} aria-current={s.shipmentNo === sel?.shipmentNo ? "true" : undefined}>
                        {s.shipmentNo}
                      </Link>
                      <div className="sub2">{s.containerNo ?? "Container to follow"}</div>
                    </td>
                    <td>
                      {s.vessel ?? "To be named"}
                      <div className="sub2">{s.line ?? ""}</div>
                    </td>
                    <td>
                      {s.from} to {s.to ?? "your port"}
                      <div className="sub2">{s.etd ? `Sails ${shortDate(s.etd, true)}` : "Sailing to follow"}</div>
                    </td>
                    <td>
                      <ShipPill status={s.status} late={s.status !== "arrived" && !!s.eta && s.eta < today} />
                      {s.status === "shipped" && (
                        <span className="pt-progress" aria-label={`${Math.round(s.position.pct * 100)}% of the voyage`}>
                          <i
                            style={{
                              width: `${Math.round(s.position.pct * 100)}%`,
                            }}
                          />
                        </span>
                      )}
                    </td>
                    <td>{etaLabel(s.eta, today, s.status)}</td>
                    <td className="num">{tonnes(s.kg)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </PortalChrome>
  );
}
