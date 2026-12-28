import { describe, expect, it } from "vitest";
import { addDays, dayIn, daysBetween, startOfDay } from "../src/domain/dates.js";
import { combinedReliability, failuresByCause, mergeSpans, reliability } from "../src/domain/reliability.js";
import { nextDue, runningHoursPerDay, shouldRaise, type ScheduledPlan } from "../src/domain/schedule.js";
import { allowedActions, canMove, type WorkOrderState } from "../src/domain/workflow.js";
import { toCsv } from "../src/lib/csv.js";

const at = (text: string) => new Date(text);

describe("calendar days", () => {
  it("uses the plant's time zone, not the server's", () => {
    // 23:30 on 31 May in UTC is already 1 June in Makassar.
    expect(dayIn("Asia/Makassar", at("2026-05-31T23:30:00Z"))).toBe("2026-06-01");
    expect(dayIn("UTC", at("2026-05-31T23:30:00Z"))).toBe("2026-05-31");
  });

  it("adds days across months and leap years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
  });

  it("finds the instant a day begins", () => {
    expect(startOfDay("2026-06-01", "Asia/Makassar").toISOString()).toBe("2026-05-31T16:00:00.000Z");
    expect(startOfDay("2026-06-01", "America/New_York").toISOString()).toBe("2026-06-01T04:00:00.000Z");
  });
});

describe("days when the clocks change", () => {
  it("still begin at local midnight", () => {
    // Sydney moves its clocks two hours after midnight on 4 October, New York on 8 March and 1 November.
    expect(startOfDay("2026-10-04", "Australia/Sydney").toISOString()).toBe("2026-10-03T14:00:00.000Z");
    expect(startOfDay("2026-10-05", "Australia/Sydney").toISOString()).toBe("2026-10-04T13:00:00.000Z");
    expect(startOfDay("2026-03-08", "America/New_York").toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(startOfDay("2026-11-02", "America/New_York").toISOString()).toBe("2026-11-02T05:00:00.000Z");
  });
});

describe("service schedule", () => {
  const calendar: ScheduledPlan = {
    trigger: "calendar",
    intervalDays: 30,
    intervalHours: null,
    leadDays: 7,
    lastDoneOn: "2026-05-01",
    lastDoneHours: null,
  };
  const metered: ScheduledPlan = {
    trigger: "meter",
    intervalDays: null,
    intervalHours: 500,
    leadDays: 7,
    lastDoneOn: "2026-05-01",
    lastDoneHours: 1000,
  };

  it("counts a calendar plan from the day the service was done", () => {
    expect(nextDue(calendar, { hours: null, readOn: null, hoursPerDay: null }, "2026-05-10").on).toBe("2026-05-31");
  });

  it("forecasts a meter plan from the running rate", () => {
    // 300 hours are left at 20 hours a day.
    expect(nextDue(metered, { hours: 1200, readOn: "2026-05-10", hoursPerDay: 20 }, "2026-05-10")).toEqual({ on: "2026-05-25", hours: 1500 });
  });

  it("gives no date for a meter plan without enough readings", () => {
    expect(nextDue(metered, { hours: 1200, readOn: "2026-05-10", hoursPerDay: null }, "2026-05-10")).toEqual({ on: null, hours: 1500 });
  });

  it("marks a meter plan as due on the day the reading passed the limit", () => {
    expect(nextDue(metered, { hours: 1510, readOn: "2026-05-08", hoursPerDay: 20 }, "2026-05-10").on).toBe("2026-05-08");
  });

  it("keeps a passed meter plan due on the day it passed, however often the meter is read after that", () => {
    expect(nextDue(metered, { hours: 1900, readOn: "2026-06-10", hoursPerDay: 20, reachedOn: "2026-05-08" }, "2026-06-10").on).toBe("2026-05-08");
  });

  it("counts from a cancelled service only when that is later than the last one done", () => {
    expect(nextDue({ ...calendar, skippedOn: "2026-05-20" }, { hours: null, readOn: null, hoursPerDay: null }, "2026-05-10").on).toBe("2026-06-19");
    expect(nextDue({ ...calendar, skippedOn: "2026-04-20" }, { hours: null, readOn: null, hoursPerDay: null }, "2026-05-10").on).toBe("2026-05-31");
    expect(nextDue({ ...metered, skippedHours: 1500 }, { hours: 1500, readOn: "2026-05-10", hoursPerDay: 20 }, "2026-05-10").hours).toBe(2000);
  });

  it("needs three days of readings and never believes more than 24 hours a day", () => {
    const now = at("2026-05-10T00:00:00Z");
    const readings = (days: number, hours: number) => [
      { hours: 0, readAt: at("2026-05-01T00:00:00Z") },
      { hours, readAt: new Date(at("2026-05-01T00:00:00Z").getTime() + days * 86_400_000) },
    ];
    expect(runningHoursPerDay(readings(2.9, 50), now)).toBeNull();
    expect(runningHoursPerDay(readings(3, 60), now)).toBe(20);
    expect(runningHoursPerDay(readings(3, 90), now)).toBe(24);
  });

  it("raises work only inside the lead time", () => {
    expect(shouldRaise({ on: "2026-05-31", hours: null }, 7, "2026-05-23")).toBe(false);
    expect(shouldRaise({ on: "2026-05-31", hours: null }, 7, "2026-05-24")).toBe(true);
    expect(shouldRaise({ on: "2026-05-31", hours: null }, 7, "2026-06-15")).toBe(true);
    expect(shouldRaise({ on: null, hours: 1500 }, 7, "2026-06-15")).toBe(false);
  });

  it("works out running hours per day, in any order of readings", () => {
    const now = at("2026-06-01T00:00:00Z");
    const readings = [
      { hours: 1140, readAt: at("2026-05-31T00:00:00Z") },
      { hours: 1000, readAt: at("2026-05-21T00:00:00Z") },
      { hours: 100, readAt: at("2025-01-01T00:00:00Z") },
    ];
    expect(runningHoursPerDay(readings, now)).toBe(14);
    expect(runningHoursPerDay(readings.slice(0, 1), now)).toBeNull();
    expect(runningHoursPerDay([], now)).toBeNull();
  });
});

describe("reliability", () => {
  const window = { from: at("2026-01-01T00:00:00Z"), to: at("2026-01-11T00:00:00Z") }; // 240 hours
  const stop = (from: string, to: string | null) => ({ stoppedAt: at(from), restoredAt: to ? at(to) : null });

  it("is perfect when nothing failed", () => {
    expect(reliability([], window)).toEqual({ failures: 0, downtimeHours: 0, availability: 1, mtbfHours: null, mttrHours: null });
  });

  it("works out MTBF, MTTR and availability", () => {
    const result = reliability([stop("2026-01-02T00:00:00Z", "2026-01-02T06:00:00Z"), stop("2026-01-05T00:00:00Z", "2026-01-05T18:00:00Z")], window);
    expect(result).toEqual({ failures: 2, downtimeHours: 24, availability: 0.9, mtbfHours: 108, mttrHours: 12 });
  });

  it("counts two overlapping reports as one failure", () => {
    const result = reliability([stop("2026-01-02T00:00:00Z", "2026-01-02T06:00:00Z"), stop("2026-01-02T03:00:00Z", "2026-01-02T09:00:00Z")], window);
    expect(result.failures).toBe(1);
    expect(result.downtimeHours).toBe(9);
    expect(result.mttrHours).toBe(9);
  });

  it("clips downtime to the window but counts only failures that began in it", () => {
    const result = reliability([stop("2025-12-31T12:00:00Z", "2026-01-01T12:00:00Z")], window);
    expect(result.failures).toBe(0);
    expect(result.downtimeHours).toBe(12);
    expect(result.mttrHours).toBeNull();
  });

  it("counts a machine that is still down up to the end, without inventing a repair time", () => {
    const result = reliability([stop("2026-01-10T00:00:00Z", null)], window);
    expect(result).toMatchObject({ failures: 1, downtimeHours: 24, mttrHours: null });
  });

  it("weights a group of machines by hours, not by machine", () => {
    const short = { from: at("2026-01-10T00:00:00Z"), to: window.to }; // 24 hours
    const result = combinedReliability([
      { stops: [], window },
      { stops: [stop("2026-01-10T00:00:00Z", "2026-01-10T12:00:00Z")], window: short },
    ]);
    expect(result.availability).toBeCloseTo(1 - 12 / 264);
    expect(result.mtbfHours).toBe(252);
  });

  it("gives a breakdown the cause of the first report that has one", () => {
    const stops = [
      { ...stop("2026-01-02T00:00:00Z", "2026-01-02T06:00:00Z"), cause: null },
      { ...stop("2026-01-02T03:00:00Z", "2026-01-02T09:00:00Z"), cause: "wear" as const },
      { ...stop("2026-01-02T05:00:00Z", "2026-01-02T07:00:00Z"), cause: "other" as const },
      { ...stop("2026-01-05T00:00:00Z", null), cause: null },
    ];
    expect(failuresByCause([{ stops, window }])).toEqual([{ cause: "wear", failures: 1, downtimeHours: 9 }]);
  });

  it("merges spans that touch", () => {
    expect(
      mergeSpans([
        { from: 5, to: 9 },
        { from: 0, to: 5 },
        { from: 20, to: 21 },
      ]),
    ).toEqual([
      { from: 0, to: 9 },
      { from: 20, to: 21 },
    ]);
  });
});

describe("workflow", () => {
  const order = (extra: Partial<WorkOrderState>): WorkOrderState => ({
    status: "open",
    assignedTo: null,
    completedBy: null,
    stoppedAt: null,
    restoredAt: null,
    ...extra,
  });
  const tech = { id: 1, role: "technician" as const };
  const planner = { id: 2, role: "planner" as const };

  it("has no way out of a closed work order", () => {
    for (const to of ["open", "assigned", "in_progress", "completed"] as const) {
      expect(canMove("verified", to)).toBe(false);
      expect(canMove("cancelled", to)).toBe(false);
    }
  });

  it("lets a technician work only on their own jobs", () => {
    expect(allowedActions(order({}), tech)).toEqual(["claim"]);
    expect(allowedActions(order({ status: "in_progress", assignedTo: 1 }), tech)).toEqual(["wait", "log", "complete"]);
    expect(allowedActions(order({ status: "in_progress", assignedTo: 9 }), tech)).toEqual([]);
  });

  it("does not let people verify their own work", () => {
    expect(allowedActions(order({ status: "completed", completedBy: 1 }), planner)).toContain("verify");
    expect(allowedActions(order({ status: "completed", completedBy: 2 }), planner)).not.toContain("verify");
  });
});

describe("CSV", () => {
  it("quotes separators and disarms spreadsheet formulas", () => {
    expect(
      toCsv(
        ["a", "b"],
        [
          ['x,"y"', "=1+1"],
          [null, -5],
        ],
      ),
    ).toBe('\uFEFFa,b\r\n"x,""y""",\'=1+1\r\n,-5\r\n');
  });
});
