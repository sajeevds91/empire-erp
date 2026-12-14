import { describe, expect, it } from "vitest";
import {
  dailyCapacityKg,
  hoursForKg,
  kgPerHour,
  latestFinishDay,
  lossPct,
  scheduleMachine,
  slotTime,
  utilisationPct,
  type MachineSpec,
} from "@/domain/production";

const blender: MachineSpec = { id: 1, rateUnit: "kg_h", ratedSpeed: 1000, hoursPerDay: 20.5, efficiencyPct: 80 };
const bagger: MachineSpec = { id: 2, rateUnit: "bags_min", ratedSpeed: 250, bagGrams: 2, hoursPerDay: 20.5, efficiencyPct: 80 };
const TODAY = "2026-12-07";

describe("machine capacity", () => {
  it("works in kg per hour after 80% efficiency over 20.5 hours", () => {
    expect(kgPerHour(blender)).toBe(800);
    expect(dailyCapacityKg(blender)).toBe(16400);
  });
  it("converts bags per minute through the bag weight", () => {
    // 250 bags/min x 60 x 2 g = 30 kg/h, x 80% = 24 kg/h, x 20.5 h = 492 kg/day
    expect(kgPerHour(bagger)).toBeCloseTo(24, 6);
    expect(dailyCapacityKg(bagger)).toBe(492);
  });
  it("takes downtime off the day, never below zero", () => {
    const dt = [{ startsOn: TODAY, endsOn: TODAY, hoursPerDay: 8 }, { startsOn: TODAY, endsOn: TODAY, hoursPerDay: 20 }];
    expect(dailyCapacityKg(blender, [{ startsOn: TODAY, endsOn: TODAY, hoursPerDay: 8 }], TODAY)).toBe(10000);
    expect(dailyCapacityKg(blender, dt, TODAY)).toBe(0);
  });
  it("treats a machine with no speed as having no capacity", () => {
    expect(hoursForKg({ ...blender, ratedSpeed: 0 }, 100)).toBe(Number.POSITIVE_INFINITY);
    const plan = scheduleMachine({ ...blender, efficiencyPct: 0 }, [], [{ id: 9, kg: 100, cutoffOn: "2026-12-20", status: "planned" }], TODAY);
    expect(plan.slots[0]).toMatchObject({ unschedulable: true, late: true, startDay: null });
  });
});

describe("backward scheduling from the cargo cut-off", () => {
  it("finishes the day before the cut-off, leaving a day for inspection", () => {
    expect(latestFinishDay("2026-12-20")).toBe("2026-12-19");
    const plan = scheduleMachine(blender, [], [{ id: 1, kg: 8000, cutoffOn: "2026-12-20", status: "planned" }], TODAY);
    // 8,000 kg at 800 kg/h = 10 h, placed at the end of 19 Dec
    expect(plan.slots[0]).toMatchObject({ startDay: "2026-12-19", finishDay: "2026-12-19", hours: 10, late: false });
    expect(plan.slots[0].startHour).toBe(10.5);
    expect(plan.slots[0].finishHour).toBe(20.5);
  });
  it("sequences two jobs on one machine without overlap", () => {
    const plan = scheduleMachine(
      blender,
      [],
      [
        { id: 1, kg: 16400, cutoffOn: "2026-12-20", status: "planned" },
        { id: 2, kg: 16400, cutoffOn: "2026-12-20", status: "planned" },
      ],
      TODAY,
    );
    const days = plan.slots.map((s) => s.startDay).sort();
    expect(days).toEqual(["2026-12-18", "2026-12-19"]);
    expect(plan.loadByDay.get("2026-12-18")).toBe(20.5);
  });
  it("moves work round a breakdown", () => {
    const breakdown = [{ startsOn: "2026-12-19", endsOn: "2026-12-19", hoursPerDay: 20.5, reason: "breakdown" }];
    const plan = scheduleMachine(blender, breakdown, [{ id: 1, kg: 8000, cutoffOn: "2026-12-20", status: "planned" }], TODAY);
    expect(plan.slots[0]).toMatchObject({ startDay: "2026-12-18", finishDay: "2026-12-18", late: false });
  });
  it("plans a job whose cut-off has passed from today and flags it late", () => {
    const plan = scheduleMachine(blender, [], [{ id: 1, kg: 4000, cutoffOn: "2026-12-05", status: "planned" }], TODAY);
    expect(plan.slots[0]).toMatchObject({ startDay: TODAY, startHour: 0, late: true });
  });
  it("flags a job late when capacity before the cut-off is too small", () => {
    const plan = scheduleMachine(blender, [], [{ id: 1, kg: 40000, cutoffOn: "2026-12-09", status: "planned" }], TODAY);
    expect(plan.slots[0].late).toBe(true);
    expect(plan.slots[0].startDay).toBe(TODAY);
    expect(plan.slots[0].finishDay).toBe("2026-12-09");
  });
  it("keeps running jobs at the front and skips done jobs", () => {
    const plan = scheduleMachine(
      blender,
      [],
      [
        { id: 1, kg: 800, cutoffOn: "2026-12-30", status: "running" },
        { id: 2, kg: 800, cutoffOn: "2026-12-30", status: "done" },
      ],
      TODAY,
    );
    expect(plan.slots).toHaveLength(1);
    expect(plan.slots[0]).toMatchObject({ id: 1, startDay: TODAY, startHour: 0, finishHour: 1 });
  });
});

describe("utilisation and output", () => {
  it("compares planned hours with available hours", () => {
    const plan = scheduleMachine(blender, [], [{ id: 1, kg: 16400, cutoffOn: "2026-12-09", status: "planned" }], TODAY);
    expect(utilisationPct(blender, [], plan.loadByDay, TODAY, 2)).toBe(50);
  });
  it("works out loss % and shift times", () => {
    expect(lossPct(1000, 985)).toBe(1.5);
    expect(lossPct(0, 0)).toBe(0);
    expect(slotTime("2026-12-07", 0).toISOString()).toBe("2026-12-07T03:00:00.000Z");
  });
});
