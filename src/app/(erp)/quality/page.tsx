import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { Empty, kg, PageHead, Panel, Pill, shortDate, Stat, Table, type Tone } from "@/app/_ui/ui";
import { todayIso } from "@/domain/dates";
import { qualityOverview } from "@/services/quality";
import { intakeQcAction, moistureLimitAction, preShipmentQcAction } from "@/app/actions/quality";

export const metadata = { title: "Quality checks" };

const PHOTO_TYPES = "image/jpeg,image/png,image/webp";
const RESULT_TONE: Record<string, Tone> = { passed: "good", hold: "warn", failed: "bad", pending: "" };
const RESULT_LABEL: Record<string, string> = { passed: "Pass", hold: "Hold", failed: "Fail", pending: "Waiting" };

type Overview = Awaited<ReturnType<typeof qualityOverview>>;

/** The fields every check shares: result, moisture, notes on the leaf and the cup, and three photos. */
function CheckFields({ idPrefix }: { idPrefix: string }) {
  return (
    <>
      <div className="inline">
        <label>
          Result
          <select name="result" required defaultValue="passed">
            <option value="passed">Pass</option>
            <option value="hold">Hold</option>
            <option value="failed">Fail</option>
          </select>
        </label>
        <label>
          Moisture %
          <input name="moisture" type="number" step="0.1" min="0" max="100" inputMode="decimal" style={{ width: 90 }} />
        </label>
      </div>
      <label>
        Appearance
        <input name="appearance" placeholder="Colour, evenness, fibre, stalk" />
      </label>
      <label>
        Liquor
        <input name="liquor" placeholder="Brightness, strength, briskness" />
      </label>
      <label>
        Notes
        <input name="notes" />
      </label>
      <div className="inline qc-photos">
        {(["cup", "infused", "dry"] as const).map((k) => (
          <label key={k} htmlFor={`${idPrefix}-${k}`}>
            {k === "cup" ? "Cup" : k === "infused" ? "Infused leaf" : "Dry leaf"}
            <input id={`${idPrefix}-${k}`} name={k} type="file" accept={PHOTO_TYPES} capture="environment" />
          </label>
        ))}
      </div>
    </>
  );
}

/** Moisture readings in the order they were taken: intake in green, pre-shipment in amber, with the limit as a dashed line. */
function MoistureChart({ readings, limit }: { readings: Overview["moisture"]; limit: number }) {
  if (!readings.length) return <Empty>No moisture readings yet.</Empty>;
  const W = 1080;
  const H = 260;
  const pad = { l: 36, r: 12, t: 12, b: 24 };
  const top = Math.max(limit + 2, Math.ceil(Math.max(...readings.map((r) => r.moisturePct)) + 1));
  const x = (i: number) => pad.l + (readings.length === 1 ? (W - pad.l - pad.r) / 2 : (i * (W - pad.l - pad.r)) / (readings.length - 1));
  const y = (v: number) => pad.t + (1 - v / top) * (H - pad.t - pad.b);
  const ticks = Array.from({ length: Math.floor(top / 2) + 1 }, (_, i) => i * 2);
  return (
    <figure className="qc-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Moisture readings, limit ${limit}%`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="gl" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="tick">
              {t}%
            </text>
          </g>
        ))}
        <line x1={pad.l} x2={W - pad.r} y1={y(limit)} y2={y(limit)} className="limit" />
        <text x={W - pad.r} y={y(limit) - 5} textAnchor="end" className="tick">
          Limit {limit}%
        </text>
        {readings.map((r, i) => (
          <circle key={r.id} cx={x(i)} cy={y(r.moisturePct)} r={r.stage === "intake" ? 4 : 5} className={`${r.stage === "intake" ? "intake" : "pre"}${r.moisturePct > limit && r.stage !== "intake" ? " over" : ""}`}>
            <title>{`${r.label}: ${r.moisturePct}% (${r.stage === "intake" ? "intake" : "pre-shipment"}, ${shortDate(new Date(r.at).toISOString().slice(0, 10))})`}</title>
          </circle>
        ))}
        <text x={pad.l} y={H - 6} className="tick">
          Oldest
        </text>
        <text x={W - pad.r} y={H - 6} textAnchor="end" className="tick">
          Latest
        </text>
      </svg>
      <figcaption className="legend">
        <span>
          <i className="dot intake" /> At intake
        </span>
        <span>
          <i className="dot pre" /> Before loading
        </span>
        <span>
          <i className="dash" /> Loading limit
        </span>
      </figcaption>
    </figure>
  );
}

export default async function QualityPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser("recordQc");
  const q = await qualityOverview(await getDb(), todayIso());
  const lotLabel = (l: Overview["intakeQueue"][number]) => `${l.garden ?? "Lot"} ${l.grade ?? ""}, sale ${l.saleNo ?? shortDate(l.saleDate)}${l.brokerLot ? `, lot ${l.brokerLot}` : ""}`;

  return (
    <>
      <PageHead title="Quality checks" lede={`Check each lot as it arrives, and each packed job before it is loaded. Nothing loads above ${q.limitPct}% moisture.`} />
      <Flash sp={sp} />

      <div className="stats">
        <Stat label="Lots waiting for intake" value={q.intakeQueue.length} />
        <Stat label="Lots on hold" value={q.held.length} tone={q.held.length ? "warn" : undefined} />
        <Stat label="Packed jobs to clear" value={q.checksDue.length} tone={q.checksDue.length ? "bad" : undefined} sub="Before they can load" />
        <Stat label="Moisture limit" value={`${q.limitPct}%`} sub="For loading" />
      </div>

      <Panel title="Packed jobs to clear before loading">
        {q.checksDue.length ? (
          <div className="qc-due">
            {q.checksDue.map((d) => (
              <details key={d.so.id} className="qc-job">
                <summary>
                  <span>
                    <b>{d.so.shopOrderNo}</b> {d.blend}, {kg(d.so.kg)} for {d.customer}
                  </span>
                  <span className="small muted">Cut-off {shortDate(d.so.cargoCutoffOn)}</span>
                  <Pill tone={d.check ? RESULT_TONE[d.check.result] : "bad"}>{d.check ? (d.check.result !== "passed" ? RESULT_LABEL[d.check.result] : d.check.moisturePct == null ? "No reading" : "Over the limit") : "Not checked"}</Pill>
                </summary>
                <p className="small muted">{d.blocker}</p>
                <form action={preShipmentQcAction} className="stack">
                  <input type="hidden" name="shopOrderId" value={d.so.id} />
                  <CheckFields idPrefix={`so-${d.so.id}`} />
                  <button>Save pre-shipment check</button>
                </form>
              </details>
            ))}
          </div>
        ) : (
          <Empty>Every packed job has a passing check under the limit.</Empty>
        )}
      </Panel>

      <div className="split">
        <Panel title="Intake check">
          {q.intakeQueue.length ? (
            <form action={intakeQcAction} className="stack">
              <label>
                Lot
                <select name="lotId" required>
                  {q.intakeQueue.map((l) => (
                    <option key={l.id} value={l.id}>
                      {lotLabel(l)}, {kg(l.totalKg)}
                    </option>
                  ))}
                </select>
              </label>
              <CheckFields idPrefix="intake" />
              <button>Save intake check</button>
            </form>
          ) : (
            <Empty>Every lot that has arrived has been checked.</Empty>
          )}
        </Panel>

        <Panel title="Lots on hold">
          {q.held.length ? (
            <Table>
              <thead>
                <tr>
                  <th>Lot</th>
                  <th className="num">Weight</th>
                </tr>
              </thead>
              <tbody>
                {q.held.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <a href={`/lots/${l.id}`}>{lotLabel(l)}</a>
                    </td>
                    <td className="num">{kg(l.remainingKg)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty>No lots are on hold.</Empty>
          )}
        </Panel>
      </div>

      <Panel title="Moisture from arrival to loading">
        <MoistureChart readings={q.moisture} limit={q.limitPct} />
      </Panel>

      <div className="split">
        <Panel title="Latest checks">
          {q.recent.length ? (
            <Table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Stage</th>
                  <th className="num">Moisture</th>
                  <th>Result</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {q.recent.map((r) => (
                  <tr key={r.id}>
                    <td>{shortDate(new Date(r.createdAt).toISOString().slice(0, 10))}</td>
                    <td>{r.stage === "intake" ? "Intake" : "Pre-shipment"}</td>
                    <td className="num">{r.moisturePct == null ? "–" : `${r.moisturePct}%`}</td>
                    <td>
                      <Pill tone={RESULT_TONE[r.result]}>{RESULT_LABEL[r.result] ?? r.result}</Pill>
                    </td>
                    <td className="small">{r.by}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty>No checks yet.</Empty>
          )}
        </Panel>

        {can(u.role, "editSettings") && (
          <Panel title="Moisture limit for loading">
            <form action={moistureLimitAction} className="stack">
              <label>
                Highest moisture allowed, %
                <input name="limit" type="number" step="0.1" min="1" max="19" defaultValue={q.limitPct} required style={{ width: 100 }} />
              </label>
              <p className="small muted">A new limit applies straight away, including to jobs already checked.</p>
              <button className="secondary">Save limit</button>
            </form>
          </Panel>
        )}
      </div>
    </>
  );
}
