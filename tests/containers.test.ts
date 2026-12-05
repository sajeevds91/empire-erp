import { describe, expect, it } from "vitest";
import { CONTAINER_TYPES, containerFill } from "@/domain/containers";

describe("container fill by CBM and weight", () => {
  it("knows the three container types", () => {
    expect(CONTAINER_TYPES["20"].cbm).toBe(33.2);
    expect(CONTAINER_TYPES["40"].payloadKg).toBe(26680);
    expect(CONTAINER_TYPES["40HC"].cbm).toBe(76.3);
  });

  it("an empty order fills nothing", () => {
    const f = containerFill([], "20");
    expect(f.cbm).toBe(0);
    expect(f.cbmPct).toBe(0);
    expect(f.containers).toBe(0);
    expect(f.fullContainers).toBe(0);
  });

  it("600 x 50 kg sacks overflow a 20' by volume", () => {
    const f = containerFill([{ units: 600, cbmPerUnit: 0.09, grossKgPerUnit: 50.4 }], "20");
    expect(f.cbm).toBe(54);
    expect(f.kg).toBe(30240);
    expect(f.limitedBy).toBe("volume");
    expect(f.cbmPct).toBeCloseTo(180.7, 1);
    expect(f.containers).toBeCloseTo(1.807, 3);
    expect(f.fullContainers).toBe(1);
  });

  it("400 x 60 kg sacks in a 40' are limited by weight", () => {
    const f = containerFill([{ units: 400, cbmPerUnit: 0.075, grossKgPerUnit: 60.5 }], "40");
    expect(f.cbm).toBe(30);
    expect(f.kg).toBe(24200);
    expect(f.limitedBy).toBe("weight");
    expect(f.kgPct).toBeCloseTo(90.7, 1);
    expect(f.containers).toBeCloseTo(0.907, 3);
  });

  it("splits 2.4 containers into 2 full and a last one 40% full", () => {
    const usable = CONTAINER_TYPES["20"].cbm * 0.9;
    const f = containerFill([{ units: 1, cbmPerUnit: usable * 2.4, grossKgPerUnit: 1 }], "20");
    expect(f.fullContainers).toBe(2);
    expect(f.lastFillPct).toBeCloseTo(40, 5);
  });
});

import { beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { packSizes, shipments } from "@/db/schema";
import { BASE_DAY, seedBasics } from "@/demo/basics";
import { addDays } from "@/domain/dates";
import { containersPackedByDay } from "@/services/containers";
import { createShipment, setShipmentStatus, updateShipment } from "@/services/shipping";

describe("containers packed per day", () => {
  let db: Db;
  const load = async (on: string, no: string) => {
    const s = await createShipment(db, { containerSize: "20", vessel: "Demo vessel" });
    await updateShipment(db, s.id, { containerNo: no });
    await setShipmentStatus(db, s.id, "booked", on);
    await setShipmentStatus(db, s.id, "loaded", on);
    return s;
  };
  beforeAll(async () => {
    db = await memoryDb();
    await seedBasics(db);
  });

  it("loading a shipment records the day it was packed", async () => {
    const s = await load(addDays(BASE_DAY, -3), "TEST 000001-1");
    const row = await db.query.shipments.findFirst({ where: eq(shipments.id, s.id) });
    expect(row?.loadedOn).toBe(addDays(BASE_DAY, -3));
  });

  it("counts every day in the range, two on one day as 2", async () => {
    await load(addDays(BASE_DAY, -1), "TEST 000002-1");
    await load(addDays(BASE_DAY, -1), "TEST 000003-1");
    const days = await containersPackedByDay(db, addDays(BASE_DAY, -6), BASE_DAY);
    expect(days).toHaveLength(7);
    expect(days.find((d) => d.day === addDays(BASE_DAY, -1))?.containers).toBe(2);
    expect(days.find((d) => d.day === addDays(BASE_DAY, -3))?.containers).toBe(1);
    expect(days.find((d) => d.day === BASE_DAY)?.containers).toBe(0);
  });

  it("seeded pack sizes carry a volume and a gross weight", async () => {
    const ps = await db.select().from(packSizes);
    expect(ps.length).toBeGreaterThan(0);
    for (const p of ps) {
      expect(p.cbmPerUnit).toBeGreaterThan(0);
      expect(p.grossKg).toBeGreaterThan(p.netKg);
    }
  });
});

import { calendarStats } from "@/app/_ui/iso-calendar";

describe("calendar stats", () => {
  it("totals, finds the busiest day and counts the working-day streak", () => {
    // 2026-11-30 is a Monday; the Sunday 6 Dec neither breaks nor extends the streak.
    const days = [
      { day: "2026-11-30", value: 0 },
      { day: "2026-12-01", value: 2 },
      { day: "2026-12-02", value: 1 },
      { day: "2026-12-03", value: 3 },
      { day: "2026-12-04", value: 1 },
      { day: "2026-12-05", value: 1 },
      { day: "2026-12-06", value: 0 },
    ];
    const s = calendarStats(days);
    expect(s.total).toBe(8);
    expect(s.busiest?.day).toBe("2026-12-03");
    expect(s.streak).toBe(5);
  });
});
