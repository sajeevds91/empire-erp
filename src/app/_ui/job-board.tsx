"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { LANES, type Lane } from "@/domain/board";

export interface BoardCard {
  id: number;
  no: string;
  lane: Lane;
  status: string;
  orderId: number;
  orderNo: string;
  customer: string;
  blend: string;
  kg: number;
  pack: string;
  machineId: number | null;
  machine: string | null;
  cutoff: string;
  start: string | null;
  late: boolean;
  blockers: string[];
  hold: string | null;
  /** Machines in this job's work centre, for the machine picker. */
  machines: { id: number; name: string }[];
}

const nf = new Intl.NumberFormat("en-KE");
const STATUS: Record<string, string> = { planned: "Planned", released: "Released", running: "Running", done: "Done" };

/**
 * The planner's board. Drag a card to a lane, or focus it and press the left
 * or right arrow. Every move goes to the server, which checks it and logs it;
 * a refused move comes back as a message and the card stays put. The Move
 * form on each card does the same without a mouse or without JavaScript.
 */
export function JobBoard({ cards, action, canMove }: { cards: BoardCard[]; action: (fd: FormData) => Promise<void>; canMove: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<Lane | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const move = (card: BoardCard, to: Lane) => {
    if (!canMove || to === card.lane || !form.current) return;
    const f = form.current;
    const set = (k: string, v: string) => ((f.elements.namedItem(k) as HTMLInputElement).value = v);
    set("id", String(card.id));
    set("to", to);
    set("kgOut", "");
    set("reason", "");
    set("machineId", "");
    if (to === "done") {
      // Finishing needs the kg and a photo of the packed job, so it happens on the job's page.
      if (card.status === "running") window.location.href = `/production/${card.id}#finish`;
      else window.alert("Only a running job can be finished.");
      return;
    }
    if (to === "blocked") {
      const why = window.prompt(`Why hold ${card.no}?`);
      if (why === null) return;
      set("reason", why);
    }
    setBusy(card.id);
    f.requestSubmit();
  };

  const lanes = LANES.map((l) => ({ ...l, cards: cards.filter((c) => c.lane === l.key) }));
  const step = (card: BoardCard, d: number) => {
    const i = LANES.findIndex((l) => l.key === card.lane);
    const next = LANES[i + d];
    if (next) move(card, next.key);
  };

  return (
    <>
      <form ref={form} action={action} hidden>
        <input name="id" />
        <input name="to" />
        <input name="kgOut" />
        <input name="reason" />
        <input name="machineId" />
      </form>
      <div className="kanban" aria-label="Job board">
        {lanes.map((l) => (
          <section
            key={l.key}
            className={`lane lane-${l.key} ${over === l.key ? "over" : ""}`}
            aria-labelledby={`lane-${l.key}`}
            onDragOver={(e) => {
              if (dragging === null) return;
              e.preventDefault();
              setOver(l.key);
            }}
            onDragLeave={() => setOver((o) => (o === l.key ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const c = cards.find((x) => x.id === dragging);
              setDragging(null);
              if (c) move(c, l.key);
            }}
          >
            <header>
              <h2 id={`lane-${l.key}`}>
                {l.label} <span className="count">{l.cards.length}</span>
              </h2>
              <p>{l.hint}</p>
            </header>
            <ol>
              {l.cards.map((c) => (
                <li
                  key={c.id}
                  id={`job-${c.id}`}
                  className={`job ${c.late ? "late" : ""} ${busy === c.id ? "busy" : ""}`}
                  draggable={canMove && c.status !== "done"}
                  tabIndex={0}
                  aria-label={`${c.no}, ${c.customer}, ${nf.format(c.kg)} kg ${c.blend}, in ${l.label}${canMove ? ". Left and right arrows move it between lanes." : ""}`}
                  aria-keyshortcuts={canMove ? "ArrowLeft ArrowRight" : undefined}
                  onDragStart={(e) => {
                    setDragging(c.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", c.no);
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setOver(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "ArrowRight") (e.preventDefault(), step(c, 1));
                    if (e.key === "ArrowLeft") (e.preventDefault(), step(c, -1));
                  }}
                >
                  <div className="job-top">
                    <Link href={`/production/${c.id}`} className="job-no">
                      {c.no}
                    </Link>
                    {c.late && <span className="pill bad">Late</span>}
                    {c.status === "released" && <span className="pill leaf">Released</span>}
                  </div>
                  <b className="job-cust">{c.customer}</b>
                  <span className="job-what">
                    {nf.format(c.kg)} kg {c.blend}, {c.pack}
                  </span>
                  <span className="job-meta">
                    {c.machine ?? "No machine"}
                    {c.start ? `, starts ${c.start}` : ""}
                  </span>
                  <span className="job-meta">
                    Cut-off {c.cutoff},{" "}
                    <Link href={`/orders/${c.orderId}`}>{c.orderNo}</Link>
                  </span>
                  {c.hold && <p className="job-why">On hold: {c.hold}</p>}
                  {!c.hold && c.blockers.filter((b) => b !== "No machine assigned.").length > 0 && (
                    <ul className="job-why">
                      {c.blockers
                        .filter((b) => b !== "No machine assigned.")
                        .map((b) => (
                          <li key={b}>{b}</li>
                        ))}
                    </ul>
                  )}
                  {canMove && c.status !== "done" && (
                    <details className="job-move">
                      <summary>Move</summary>
                      <form action={action} className="stack">
                        <input type="hidden" name="id" value={c.id} />
                        <label>
                          To
                          <select name="to" defaultValue={c.lane}>
                            {LANES.map((x) => (
                              <option key={x.key} value={x.key}>
                                {x.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        {c.status === "planned" && c.machines.length > 0 && (
                          <label>
                            Machine
                            <select name="machineId" defaultValue={c.machineId ?? ""}>
                              <option value="">{c.machineId ? "Keep" : "Least loaded"}</option>
                              {c.machines.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {c.status === "running" && (
                          <>
                            <label>
                              Kg packed out, to finish
                              <input name="kgOut" type="number" min="0" step="0.1" inputMode="decimal" />
                            </label>
                            <label>
                              Photo of the packed job, to finish
                              <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" />
                            </label>
                          </>
                        )}
                        {c.status !== "running" && (
                          <label>
                            Reason, to hold it
                            <input name="reason" />
                          </label>
                        )}
                        <button className="small">Move</button>
                      </form>
                    </details>
                  )}
                </li>
              ))}
              {!l.cards.length && <li className="lane-empty">Nothing here</li>}
            </ol>
          </section>
        ))}
      </div>
    </>
  );
}
