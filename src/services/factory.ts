import { and, eq, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { machines, productionLogs, shopOrders } from "@/db/schema";
import { todayIso } from "@/domain/dates";
import { crewFor, MAX_CREW } from "@/domain/factory";
import { musterBetween } from "./people";
import { finishShopOrder, planningBoard } from "./production";

/** Each machine's work for today: its jobs, the crew it needs and who turned up. */
export async function factoryToday(db: Db, today = todayIso()) {
  const plan = await planningBoard(db, today, 1);
  const logs = await db.select().from(productionLogs);
  const doneKg = (id: number) => logs.filter((l) => l.shopOrderId === id).reduce((t, l) => t + l.kgDone, 0);
  const present = await musterBetween(db, today, today);
  const out = plan.board
    .filter((b) => b.machine.active)
    .map((b) => {
      const jobs = b.jobs
        .filter((j) => j.s.status === "running" || j.s.status === "released" || (j.s.status === "planned" && j.slot?.startDay && j.slot.startDay <= today && (j.slot.finishDay ?? today) >= today))
        .map((j) => ({ ...j, doneKg: doneKg(j.s.id) }));
      const hoursToday = b.loadByDay.get(today) ?? 0;
      const crew = crewFor({ crewSize: b.machine.crewSize, hoursToday, hoursPerDay: b.machine.hoursPerDay });
      const here = present.filter((p) => p.so?.machineId === b.machine.id);
      const turnedUp = here.length;
      return { machine: b.machine, hoursToday, crew, turnedUp, byShift: { day: here.filter((p) => p.m.shift === "day").length, night: here.filter((p) => p.m.shift === "night").length }, short: Math.max(0, crew.total - turnedUp), jobs };
    });
  const unassigned = present.filter((p) => !p.so).length;
  return { today, machines: out, unassigned, needed: out.reduce((t, m) => t + m.crew.total, 0), turnedUp: present.length };
}

/** The crew a machine needs on each shift. Open jobs on it take the new size. */
export async function setCrewSize(db: Db, machineId: number, crewSize: number) {
  if (!Number.isInteger(crewSize) || crewSize < 1 || crewSize > MAX_CREW) throw new Error(`Crew size is a whole number, 1 to ${MAX_CREW}.`);
  const m = await db.query.machines.findFirst({ where: eq(machines.id, machineId) });
  if (!m) throw new Error("Machine not found.");
  await db.update(machines).set({ crewSize }).where(eq(machines.id, machineId));
  await db.update(shopOrders).set({ crewNeeded: crewSize }).where(and(eq(shopOrders.machineId, machineId), ne(shopOrders.status, "done")));
}

/** Finishing a job on the floor needs a photo of what was packed. */
export async function finishWithPhoto(db: Db, input: { id: number; kgOut: number; photoKey: string | null; by: string }, today = todayIso()) {
  if (!input.photoKey) throw new Error("Add a photo of the packed job before finishing it.");
  const s = await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, input.id) });
  if (!s) throw new Error("Job not found.");
  await finishShopOrder(db, input.id, input.kgOut, input.by, today);
  await db.update(shopOrders).set({ completionPhoto: input.photoKey }).where(eq(shopOrders.id, input.id));
}

