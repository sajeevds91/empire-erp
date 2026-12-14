import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { machines, shopOrders } from "@/db/schema";
import { crewFor, shiftsFor } from "@/domain/factory";
import { checkMove } from "@/domain/board";
import { seedDemo } from "@/demo/seed";
import { factoryToday, finishWithPhoto, setCrewSize } from "@/services/factory";
import { moveOnBoard } from "@/services/board";
import { pathAllowed, roleHome } from "@/lib/role-paths";

describe("crew needed", () => {
  it("runs one shift for up to half the machine's day, two beyond that, none when idle", () => {
    expect(shiftsFor(0, 20.5)).toBe(0);
    expect(shiftsFor(6, 20.5)).toBe(1);
    expect(shiftsFor(10.25, 20.5)).toBe(1);
    expect(shiftsFor(10.3, 20.5)).toBe(2);
    expect(shiftsFor(20.5, 20.5)).toBe(2);
  });
  it("needs the machine's crew on each shift it runs", () => {
    expect(crewFor({ crewSize: 4, hoursToday: 20.5, hoursPerDay: 20.5 })).toEqual({ shifts: 2, perShift: 4, total: 8 });
    expect(crewFor({ crewSize: 3, hoursToday: 5, hoursPerDay: 20.5 })).toEqual({ shifts: 1, perShift: 3, total: 3 });
    expect(crewFor({ crewSize: 6, hoursToday: 0, hoursPerDay: 20.5 })).toEqual({ shifts: 0, perShift: 6, total: 0 });
  });
});

describe("finishing a job from the board needs a photo", () => {
  it("is refused without one", () => {
    expect(checkMove({ status: "running", machineId: 1, held: false, blockers: [] }, "done", { kgOut: 100 })).toMatch(/photo/);
    expect(checkMove({ status: "running", machineId: 1, held: false, blockers: [] }, "done", { kgOut: 100, photo: true })).toBeNull();
  });
});

describe("the factory floor, on a seeded database", () => {
  let db: Db;
  const TODAY = "2026-12-05";
  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, TODAY);
  }, 180_000);

  it("is the factory's home, and the factory can open a job to log a shift but not the planner's board", () => {
    expect(roleHome("factory")).toBe("/factory");
    expect(pathAllowed("factory", "/factory")).toBe(true);
    expect(pathAllowed("factory", "/production/12")).toBe(true);
    expect(pathAllowed("factory", "/production/board")).toBe(false);
  });

  it("lists each machine's jobs and crew for today, and turn-up from the muster", async () => {
    const f = await factoryToday(db, TODAY);
    expect(f.machines.length).toBeGreaterThan(0);
    for (const m of f.machines) {
      expect(m.crew.perShift).toBe(m.machine.crewSize);
      expect(m.crew.total).toBe(m.crew.perShift * m.crew.shifts);
      expect(m.short).toBe(Math.max(0, m.crew.total - m.turnedUp));
    }
    expect(f.machines.some((m) => m.jobs.length > 0)).toBe(true);
  });

  it("lets the crew size be changed, within reason, and carries it to open jobs", async () => {
    const m = (await db.select().from(machines))[0];
    await expect(setCrewSize(db, m.id, 0)).rejects.toThrow(/1 to 30/);
    await expect(setCrewSize(db, m.id, 31)).rejects.toThrow(/1 to 30/);
    await expect(setCrewSize(db, m.id, 2.5)).rejects.toThrow(/1 to 30/);
    await setCrewSize(db, m.id, 6);
    expect((await db.query.machines.findFirst({ where: eq(machines.id, m.id) }))!.crewSize).toBe(6);
    const open = (await db.select().from(shopOrders).where(eq(shopOrders.machineId, m.id))).filter((s) => s.status !== "done");
    for (const s of open) expect(s.crewNeeded).toBe(6);
  });

  it("won't finish a job without a photo, and keeps the photo when it does", async () => {
    let s = (await db.select().from(shopOrders)).find((x) => x.status === "running");
    expect(s).toBeTruthy();
    s = s!;
    await expect(finishWithPhoto(db, { id: s.id, kgOut: s.kg, photoKey: null, by: "floor@test" }, TODAY)).rejects.toThrow(/photo/);
    expect((await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, s.id) }))!.status).toBe("running");
    await finishWithPhoto(db, { id: s.id, kgOut: s.kg, photoKey: "jobs/1/photo-x", by: "floor@test" }, TODAY);
    const after = await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, s.id) });
    expect(after!.status).toBe("done");
    expect(after!.completionPhoto).toBe("jobs/1/photo-x");
  });

  it("refuses a board move to Done without a photo, on the server", async () => {
    const s = (await db.select().from(shopOrders)).find((x) => x.status === "running");
    if (!s) return;
    await expect(moveOnBoard(db, { id: s.id, to: "done", kgOut: s.kg, by: "planner@test" }, TODAY)).rejects.toThrow(/photo/);
  });
});
