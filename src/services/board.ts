import { asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { blends, customers, machines, orders, packSizes, shopOrders } from "@/db/schema";
import { todayIso } from "@/domain/dates";
import { checkMove, LANE_LABEL, laneOf, type Lane } from "@/domain/board";
import { orderEvent } from "./orders";
import { finishWithPhoto } from "./factory";
import { centreFor, pickMachine, releaseShopOrder, replan, shopOrderBlockers, startShopOrder, type ShopOrder } from "./production";

const boardJob = (s: ShopOrder, blockers: string[]) => ({ status: s.status, machineId: s.machineId, held: !!s.holdReason, blockers });

/** Every shop order on the planner's board, with its lane and what holds it up. */
export async function boardView(db: Db, today = todayIso()) {
  const rows = await db
    .select({ s: shopOrders, order: orders, customer: customers, blend: blends, pack: packSizes, machine: machines })
    .from(shopOrders)
    .innerJoin(orders, eq(shopOrders.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .innerJoin(blends, eq(shopOrders.blendId, blends.id))
    .innerJoin(packSizes, eq(shopOrders.packSizeId, packSizes.id))
    .leftJoin(machines, eq(shopOrders.machineId, machines.id))
    .orderBy(asc(shopOrders.cargoCutoffOn), asc(shopOrders.id));
  const cards = [];
  for (const r of rows) {
    const blockers = r.s.status === "planned" ? await shopOrderBlockers(db, r.s, today) : [];
    cards.push({ ...r, blockers, lane: laneOf(boardJob(r.s, blockers)), centre: centreFor(r.blend.productType) });
  }
  const ms = await db.select().from(machines).where(eq(machines.active, true)).orderBy(asc(machines.code));
  return { today, cards, machines: ms };
}

export interface BoardMove {
  id: number;
  to: Lane;
  machineId?: number;
  kgOut?: number;
  reason?: string;
  /** Stored photo of the packed job; finishing needs one. */
  photoKey?: string | null;
  by: string;
}

/**
 * Moves a job on the board. Every rule is checked here, on the server, whatever
 * the browser allowed; a refused move changes nothing and logs nothing. Each
 * accepted move is written to the order's history.
 */
export async function moveOnBoard(db: Db, mv: BoardMove, today = todayIso()) {
  const s = await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, mv.id) });
  if (!s) throw new Error("Job not found.");
  const blend = await db.query.blends.findFirst({ where: eq(blends.id, s.blendId) });
  const blockers = s.status === "planned" ? await shopOrderBlockers(db, s, today) : [];
  const from = laneOf(boardJob(s, blockers));

  // A machine named in the move must be active and in the blend's work centre.
  let machine = mv.machineId ? await db.query.machines.findFirst({ where: eq(machines.id, mv.machineId) }) : undefined;
  if (mv.machineId) {
    if (!machine || !machine.active) throw new Error("That machine isn't available.");
    if (machine.workCentre !== centreFor(blend?.productType ?? "bulk")) throw new Error(`${machine.name} is in the wrong work centre for ${blend?.code ?? "this blend"}.`);
  }

  // Changing machine within Planned is a move too.
  const machineChange = mv.to === "planned" && from === "planned" && machine && machine.id !== s.machineId;
  if (!machineChange) {
    const why = checkMove(boardJob(s, blockers), mv.to, { kgOut: mv.kgOut, reason: mv.reason, photo: !!mv.photoKey });
    if (why) throw new Error(why);
  } else if (s.status !== "planned") {
    throw new Error("Its packaging is already issued to that machine, so it can't change machine now.");
  }

  let note = `${s.shopOrderNo} moved from ${LANE_LABEL[from]} to ${LANE_LABEL[mv.to]}`;
  switch (mv.to) {
    case "to_plan":
      await db.update(shopOrders).set({ machineId: null, crewNeeded: 0, holdReason: null, heldBy: null, heldAt: null }).where(eq(shopOrders.id, s.id));
      break;
    case "planned": {
      if (!machine && !s.machineId) machine = (await pickMachine(db, blend?.productType ?? "bulk")) ?? undefined;
      if (!machine && !s.machineId) throw new Error(`No working machine in ${centreFor(blend?.productType ?? "bulk").replace("_", " ")}.`);
      const set: Partial<ShopOrder> = { holdReason: null, heldBy: null, heldAt: null };
      if (machine) Object.assign(set, { machineId: machine.id, crewNeeded: machine.crewSize });
      await db.update(shopOrders).set(set).where(eq(shopOrders.id, s.id));
      if (machine) note = machineChange ? `${s.shopOrderNo} moved to ${machine.name}` : `${note} on ${machine.name}`;
      break;
    }
    case "in_progress":
      if (s.status === "planned") await releaseShopOrder(db, s.id, mv.by, today);
      await startShopOrder(db, s.id, mv.by, today);
      break;
    case "done":
      await finishWithPhoto(db, { id: s.id, kgOut: mv.kgOut!, photoKey: mv.photoKey ?? null, by: mv.by }, today);
      note += `, ${mv.kgOut} kg packed`;
      break;
    case "blocked":
      await db.update(shopOrders).set({ holdReason: mv.reason!.trim(), heldBy: mv.by, heldAt: new Date() }).where(eq(shopOrders.id, s.id));
      note += `: ${mv.reason!.trim()}`;
      break;
  }
  await orderEvent(db, s.orderId, "board", note, mv.by);
  if (mv.to === "to_plan" || mv.to === "planned") await replan(db, today);
  return { from, to: mv.to, note };
}
