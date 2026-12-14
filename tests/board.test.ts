import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { blends, machines, orderEvents, shopOrders } from "@/db/schema";
import { checkMove, laneOf, type BoardJob } from "@/domain/board";
import { seedDemo } from "@/demo/seed";
import { boardView, moveOnBoard } from "@/services/board";

const job = (over: Partial<BoardJob> = {}): BoardJob => ({ status: "planned", machineId: 1, held: false, blockers: [], ...over });

describe("which lane a job sits in", () => {
  it("follows the job's status, machine, hold and blockers", () => {
    expect(laneOf(job({ machineId: null }))).toBe("to_plan");
    expect(laneOf(job())).toBe("planned");
    expect(laneOf(job({ status: "released" }))).toBe("planned");
    expect(laneOf(job({ blockers: ["Packaging materials are not complete."] }))).toBe("blocked");
    expect(laneOf(job({ held: true }))).toBe("blocked");
    expect(laneOf(job({ status: "running" }))).toBe("in_progress");
    expect(laneOf(job({ status: "done" }))).toBe("done");
  });
  it("puts a job with no machine in to plan even if its blend is unapproved", () => {
    expect(laneOf(job({ machineId: null, blockers: ["Blend B1 is not approved by the taster.", "No machine assigned."] }))).toBe("to_plan");
  });
});

describe("moves the board refuses", () => {
  it("never moves a done job", () => {
    expect(checkMove(job({ status: "done" }), "planned")).toMatch(/done/);
  });
  it("won't start a job that is missing stock or approval", () => {
    expect(checkMove(job({ blockers: ["Packaging materials are not complete."] }), "in_progress")).toMatch(/Packaging materials are not complete/);
  });
  it("won't start a job with no machine, or a held job", () => {
    expect(checkMove(job({ machineId: null }), "in_progress")).toMatch(/machine/);
    expect(checkMove(job({ held: true }), "in_progress")).toMatch(/hold/i);
  });
  it("only finishes a running job, with the kg packed out", () => {
    expect(checkMove(job(), "done", { kgOut: 100 })).toMatch(/running/);
    expect(checkMove(job({ status: "running" }), "done")).toMatch(/kg/);
    expect(checkMove(job({ status: "running" }), "done", { kgOut: 100, photo: true })).toBeNull();
  });
  it("won't send a running or released job back to planning", () => {
    expect(checkMove(job({ status: "running" }), "planned")).toMatch(/running/);
    expect(checkMove(job({ status: "released" }), "to_plan")).toMatch(/packaging/i);
  });
  it("needs a reason to block a job", () => {
    expect(checkMove(job(), "blocked")).toMatch(/reason/);
    expect(checkMove(job(), "blocked", { reason: "Waiting on the buyer's artwork" })).toBeNull();
  });
  it("won't clear a hold while the job is still missing stock", () => {
    expect(checkMove(job({ held: true, blockers: ["Packaging materials are not complete."] }), "planned")).toMatch(/Packaging/);
    expect(checkMove(job({ held: true }), "planned")).toBeNull();
  });
  it("refuses a move to the lane the job is already in", () => {
    expect(checkMove(job(), "planned")).toMatch(/already/);
  });
});

describe("moving jobs on the board, on the server", () => {
  let db: Db;
  const TODAY = "2026-12-05";
  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, TODAY);
  }, 180_000);

  const events = async (orderId: number) => (await db.select().from(orderEvents).where(and(eq(orderEvents.orderId, orderId), eq(orderEvents.kind, "board")))).map((e) => e.message);

  it("refuses a machine in the wrong work centre, and logs nothing", async () => {
    const view = await boardView(db, TODAY);
    const card = view.cards.find((c) => c.lane === "planned" || c.lane === "to_plan")!;
    const blend = await db.query.blends.findFirst({ where: eq(blends.id, card.s.blendId) });
    const wrongCentre = blend!.productType === "teabag" ? "bulk_blending" : "tea_bagging";
    const wrong = (await db.select().from(machines)).find((m) => m.workCentre === wrongCentre)!;
    const before = await events(card.s.orderId);
    await expect(moveOnBoard(db, { id: card.s.id, to: "planned", machineId: wrong.id, by: "planner@test" }, TODAY)).rejects.toThrow(/wrong work centre/);
    expect(await events(card.s.orderId)).toEqual(before);
  });

  it("refuses to move a done job", async () => {
    const done = (await db.select().from(shopOrders)).find((s) => s.status === "done");
    expect(done).toBeTruthy();
    if (!done) return;
    await expect(moveOnBoard(db, { id: done.id, to: "planned", by: "planner@test" }, TODAY)).rejects.toThrow(/done/);
  });

  it("holds a job with a reason, logs it, then clears the hold and logs that too", async () => {
    const card = (await boardView(db, TODAY)).cards.find((c) => c.lane === "planned" && c.s.status === "planned")!;
    await moveOnBoard(db, { id: card.s.id, to: "blocked", reason: "Customer changed the artwork", by: "planner@test" }, TODAY);
    let s = await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, card.s.id) });
    expect(s!.holdReason).toBe("Customer changed the artwork");
    expect((await boardView(db, TODAY)).cards.find((c) => c.s.id === card.s.id)!.lane).toBe("blocked");
    await moveOnBoard(db, { id: card.s.id, to: "planned", by: "planner@test" }, TODAY);
    s = await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, card.s.id) });
    expect(s!.holdReason).toBeNull();
    const log = await events(card.s.orderId);
    expect(log).toContain(`${card.s.shopOrderNo} moved from Planned to Blocked: Customer changed the artwork`);
    expect(log).toContain(`${card.s.shopOrderNo} moved from Blocked to Planned`);
  });

  it("starts a ready job: releases it, issues packaging, logs the move", async () => {
    const card = (await boardView(db, TODAY)).cards.find((c) => c.lane === "planned" && c.s.status === "planned")!;
    await moveOnBoard(db, { id: card.s.id, to: "in_progress", by: "planner@test" }, TODAY);
    const s = await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, card.s.id) });
    expect(s!.status).toBe("running");
    expect(await events(card.s.orderId)).toContain(`${card.s.shopOrderNo} moved from Planned to In progress`);
  });

  it("refuses to start a job that is missing packaging, on the server", async () => {
    const card = (await boardView(db, TODAY)).cards.find((c) => c.s.status === "planned" && c.s.machineId);
    expect(card).toBeTruthy();
    if (!card) return;
    await db.update(shopOrders).set({ materialsCompleteOn: null }).where(eq(shopOrders.id, card.s.id));
    const view = await boardView(db, TODAY);
    const c = view.cards.find((x) => x.s.id === card.s.id)!;
    expect(c.blockers).toContain("Packaging materials are not complete.");
    await expect(moveOnBoard(db, { id: card.s.id, to: "in_progress", by: "planner@test" }, TODAY)).rejects.toThrow(/Packaging materials are not complete/);
  });
});

describe("the planner's home", () => {
  it("is the job board, and the board is inside the planner's fence", async () => {
    const { roleHome, pathAllowed } = await import("@/lib/role-paths");
    expect(roleHome("planner")).toBe("/production/board");
    expect(pathAllowed("planner", "/production/board")).toBe(true);
    expect(pathAllowed("sales", "/production/board")).toBe(true);
  });
});
