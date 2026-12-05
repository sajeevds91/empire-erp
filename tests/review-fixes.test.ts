import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { bills, machines, orderLines, orders, packagingItems, poLines, productionLogs, purchaseOrders, shopOrders, suppliers } from "@/db/schema";
import { seedDemo } from "@/demo/seed";
import { addDays } from "@/domain/dates";
import { stockRunDown } from "@/domain/stock-rundown";
import { agentAuthorized, toolAllowed } from "@/lib/agent-auth";
import { can } from "@/lib/session-token";
import { atRiskOrders } from "@/services/actuals";
import { createPo, markPoOrdered, receivePoLine } from "@/services/procurement";
import { logProduction } from "@/services/production";
import { createBlendBalance } from "@/services/stock";

const TODAY = "2026-12-05";

describe("the applicant voice agent can't reach customer tools", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  const req = (secret: string) => new Request("http://x/api/agent/customer", { method: "POST", headers: { "x-agent-secret": secret } });

  it("the applicant secret only opens the applicant tools", () => {
    process.env.AGENT_SECRET = "s".repeat(32);
    process.env.AGENT_APPLICANT_SECRET = "a".repeat(32);
    const full = agentAuthorized(req("s".repeat(32)));
    const applicant = agentAuthorized(req("a".repeat(32)));
    expect(full).toEqual({ ok: true, scope: "full" });
    expect(applicant).toEqual({ ok: true, scope: "applicant" });
    expect(agentAuthorized(req("b".repeat(32))).ok).toBe(false);
    for (const t of ["customer", "place-order", "order-status", "log-follow-up", "catalog", "due-calls"]) expect(toolAllowed("applicant", t), t).toBe(false);
    for (const t of ["applicant", "qualify-applicant"]) expect(toolAllowed("applicant", t), t).toBe(true);
    for (const t of ["customer", "place-order", "applicant"]) expect(toolAllowed("full", t), t).toBe(true);
  });

  it("the join page only embeds the applicant agent", () => {
    const src = readFileSync(join(process.cwd(), "src/app/join/[token]/page.tsx"), "utf8");
    expect(src).toContain("ELEVENLABS_APPLICANT_AGENT_ID");
    expect(src).not.toMatch(/ELEVENLABS_AGENT_ID\b/);
  });
});

describe("server actions name a permission", () => {
  it("no action accepts any signed-in staff user, so the accounts role can't reach them by posting to /finance", () => {
    const dir = join(process.cwd(), "src/app/actions");
    for (const f of readdirSync(dir)) {
      const src = readFileSync(join(dir, f), "utf8");
      expect(src.match(/requireUser\(\)/g) ?? [], f).toEqual([]);
    }
    expect(can("accounts", "workOrders")).toBe(false);
    for (const r of ["director", "sales", "coordinator", "taster", "warehouse"] as const) expect(can(r, "workOrders"), r).toBe(true);
  });
});

describe("stock run-down with old receipts", () => {
  it("uses up tea that arrived before the window instead of carrying it all in", () => {
    // 20 t a month in, 20 t a month used, for 30 months up to late 2025; nothing since.
    const receipts = Array.from({ length: 30 }, (_, i) => ({ on: addDays("2023-06-01", i * 30), kg: 20000 }));
    const r = stockRunDown({ receipts, monthlyUseKg: 20000, today: TODAY, leadTimeDays: 60 });
    expect(r.months[0].openingKg).toBe(0);
    expect(r.onHandKg).toBe(0);
    expect(r.advice).toMatch(/^Order now/);
  });

  it("carries the part of an old receipt that is still left", () => {
    // 20 t on 1 Apr; by 1 Jun (61 days at 100 kg) 13 900 kg remain.
    const r = stockRunDown({ receipts: [{ on: "2026-04-01", kg: 20000 }], monthlyUseKg: 36500 / 12, today: TODAY, leadTimeDays: 60 });
    expect(r.months[0].month).toBe("2026-06");
    expect(r.months[0].openingKg).toBe(13900);
  });
});

describe("production, balancers and receiving on the demo books", () => {
  let db: Db;
  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, TODAY);
  }, 180_000);

  it("a machine that made nothing for two weeks puts its orders at risk instead of hiding them", async () => {
    const open = (await db.select().from(shopOrders)).filter((s) => s.status !== "done" && s.machineId);
    const machineId = open[0].machineId!;
    const mine = open.filter((s) => s.machineId === machineId);
    for (let i = 1; i <= 14; i++) {
      const d = addDays(TODAY, -i);
      await db.insert(productionLogs).values({
        shopOrderId: mine[0].id,
        machineId,
        workDate: d,
        shift: "day",
        startedAt: new Date(`${d}T06:00:00+03:00`),
        endedAt: new Date(`${d}T14:00:00+03:00`),
        kgDone: 0,
        downtimeMinutes: 420,
        downtimeReason: "breakdown",
        by: "t",
      });
    }
    const risk = await atRiskOrders(db, TODAY);
    const ids = new Set(risk.filter((r) => r.job.machine.id === machineId).map((r) => r.job.shopOrderId));
    for (const s of mine) expect(ids.has(s.id), s.shopOrderNo).toBe(true);
    const stuck = risk.find((r) => r.job.shopOrderId === mine[0].id)!;
    expect(stuck.reason).toBe("cant_finish");
    expect(stuck.daysOver).toBeNull();
    await db.delete(productionLogs).where(eq(productionLogs.shopOrderId, mine[0].id));
    void machines;
  });

  it("won't log more than 2% over a shop order's kg", async () => {
    const so = (await db.select().from(shopOrders)).find((s) => s.status === "released" || s.status === "running")!;
    const done = (await db.select().from(productionLogs).where(eq(productionLogs.shopOrderId, so.id))).reduce((t, l) => t + l.kgDone, 0);
    const base = { shopOrderId: so.id, workDate: TODAY, shift: "day" as const, startedAt: `${TODAY}T06:00`, endedAt: `${TODAY}T14:00`, by: "t" };
    await expect(logProduction(db, { ...base, kgDone: (so.kg - done) * 10 + so.kg }, TODAY)).rejects.toThrow(/more than/);
    expect((await db.query.shopOrders.findFirst({ where: eq(shopOrders.id, so.id) }))!.status).toBe(so.status);
  });

  it("a balancer is limited by what its own blend packed, not the whole order", async () => {
    const closed = (await db.select().from(orders)).find((o) => o.status === "closed")!;
    const lines = await db.select().from(orderLines).where(eq(orderLines.orderId, closed.id));
    const sos = await db.select().from(shopOrders).where(eq(shopOrders.orderId, closed.id));
    const mainPacked = sos.filter((s) => s.status === "done").reduce((t, s) => t + (s.kgOut ?? 0), 0);
    const otherBlend = (await db.query.blends.findMany()).find((b) => !lines.some((l) => l.blendId === b.id))!;
    const { id: _l, ...lineRest } = lines[0];
    const [extra] = await db.insert(orderLines).values({ ...lineRest, blendId: otherBlend.id, kg: 1 }).returning();
    const { id: _s, ...soRest } = sos[0];
    await db.insert(shopOrders).values({ ...soRest, shopOrderNo: `${sos[0].shopOrderNo}-X`, orderLineId: extra.id, blendId: otherBlend.id, kg: 5000, kgOut: 5000, status: "done" });
    await expect(createBlendBalance(db, { orderId: closed.id, kg: mainPacked + 1, by: "t", today: TODAY })).rejects.toThrow(/more than the order packed/);
  });

  it("two clicks on Receive book the line, the stock and the bill once", async () => {
    const sup = (await db.select().from(suppliers)).find((s) => s.kind === "packaging")!.id;
    const itemId = (await db.select().from(packagingItems))[0].id;
    const po = await createPo(db, { supplierId: sup, lines: [{ itemId, qty: 50, unitCost: 2 }], by: "t" });
    await markPoOrdered(db, po.id, TODAY);
    const lineId = (await db.select().from(poLines).where(eq(poLines.poId, po.id)))[0].id;
    const before = (await db.query.packagingItems.findFirst({ where: eq(packagingItems.id, itemId) }))!.onHand;
    const res = await Promise.allSettled([
      receivePoLine(db, lineId, { qty: 50, photoKey: "po/a", on: TODAY, by: "t" }),
      receivePoLine(db, lineId, { qty: 50, photoKey: "po/b", on: TODAY, by: "t" }),
    ]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const after = (await db.query.packagingItems.findFirst({ where: eq(packagingItems.id, itemId) }))!.onHand;
    expect(after).toBe(before + 50);
    expect(await db.select().from(bills).where(eq(bills.poId, po.id))).toHaveLength(1);
    expect((await db.query.purchaseOrders.findFirst({ where: eq(purchaseOrders.id, po.id) }))!.status).toBe("received");
  });
});
