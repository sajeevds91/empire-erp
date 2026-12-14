import Link from "next/link";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { Flash } from "@/app/_ui/flash";
import { JobBoard, type BoardCard } from "@/app/_ui/job-board";
import { PageHead, shortDate } from "@/app/_ui/ui";
import { addDays, todayIso } from "@/domain/dates";
import { boardView } from "@/services/board";
import { boardMoveAction } from "@/app/actions/board";

export const metadata = { title: "Job board" };

/** Done jobs stay on the board for a week, then live on the plan and the order. */
const DONE_DAYS = 7;

export default async function JobBoardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const db = await getDb();
  const today = todayIso();
  const view = await boardView(db, today);
  const since = addDays(today, -DONE_DAYS);
  const shown = view.cards.filter((c) => c.lane !== "done" || (c.s.finishedAt && new Date(c.s.finishedAt).toISOString().slice(0, 10) >= since));
  const olderDone = view.cards.filter((c) => c.lane === "done").length - shown.filter((c) => c.lane === "done").length;
  const cards: BoardCard[] = shown.map((c) => ({
    id: c.s.id,
    no: c.s.shopOrderNo,
    lane: c.lane,
    status: c.s.status,
    orderId: c.order.id,
    orderNo: c.order.orderNo,
    customer: c.customer.name,
    blend: c.blend.code,
    kg: c.s.kg,
    pack: c.pack.name,
    machineId: c.s.machineId,
    machine: c.machine?.name ?? null,
    cutoff: shortDate(c.s.cargoCutoffOn),
    start: c.s.plannedStart && c.s.status === "planned" ? shortDate(new Date(c.s.plannedStart).toISOString().slice(0, 10)) : null,
    late: c.s.late && c.s.status !== "done",
    blockers: c.blockers,
    hold: c.s.holdReason,
    machines: view.machines.filter((m) => m.workCentre === c.centre).map((m) => ({ id: m.id, name: m.name })),
  }));
  const blocked = cards.filter((c) => c.lane === "blocked").length;
  const late = cards.filter((c) => c.late).length;

  return (
    <>
      <PageHead
        title="Job board"
        lede={
          <>
            Every shop order by where it stands. Drag a card to another lane, or focus it and use the left and right arrow keys. Each move is checked for the machine&apos;s work centre, the
            blend&apos;s approval and the packaging in stock, and logged on the order.
            {blocked > 0 || late > 0 ? ` ${[blocked && `${blocked} blocked`, late && `${late} late`].filter(Boolean).join(", ")}.` : ""}
          </>
        }
        actions={
          <Link className="btn secondary" href="/production">
            Production plan
          </Link>
        }
      />
      <Flash sp={sp} />
      <JobBoard cards={cards} action={boardMoveAction} canMove={can(u.role, "editProduction")} />
      {olderDone > 0 && <p className="small muted">{olderDone === 1 ? "1 job" : `${olderDone} jobs`} finished more than a week ago {olderDone === 1 ? "is" : "are"} on the production plan and {olderDone === 1 ? "its order" : "their orders"}.</p>}
    </>
  );
}
