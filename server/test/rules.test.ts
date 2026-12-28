import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assets, plans, users, workOrders } from "../src/db/schema.js";
import { raiseDueWorkOrders } from "../src/services/plans.js";
import { calendarPlan, createPlant, doService, fault, hourPlan, machineInput, PASSWORD, planChange, type Client, type TestPlant } from "./helpers.js";

/* The edges of the rules: the last day, the first minute, the change that comes too late. The clock starts on 1 June 2026, 10:00. */

let plant: TestPlant;
let planner: Client;
let tech: Client;
let admin: Client;

beforeEach(async () => {
  plant = await createPlant();
  [planner, tech, admin] = await Promise.all([plant.as("planner"), plant.as("tech"), plant.as("admin")]);
});
afterEach(async () => {
  await plant.app.close();
  await plant.database.close();
});

const services = () => plant.ctx.db.select().from(workOrders).where(eq(workOrders.type, "preventive")).orderBy(workOrders.id);
const thePlan = async () => (await plant.ctx.db.select().from(plans))[0]!;
const machine = async (id = plant.ids.asset) => (await plant.ctx.db.select().from(assets).where(eq(assets.id, id)))[0]!;
const finish = { cause: "wear", resolution: "Replaced it", laborMinutes: 45, meterHours: null };
const report = async (extra = {}) => (await tech.post("/api/work-orders", fault(plant.ids.asset, extra))).body.id as number;
const begin = async (id: number) => {
  await tech.post(`/api/work-orders/${id}/claim`);
  await tech.post(`/api/work-orders/${id}/transition`, { to: "in_progress" });
};
const reliability = async (from: string, to: string) => (await planner.get(`/api/reports/reliability?from=${from}&to=${to}`)).body;

describe("editing a service while someone does it", () => {
  it("keeps the service that was completed meanwhile", async () => {
    const plan = calendarPlan(plant.ids.asset, { lastDoneOn: "2026-05-01", tasks: ["Look"] });
    await planner.post("/api/plans", plan);
    await doService(tech, (await services())[0]!.id);
    expect((await planner.put("/api/plans/1", planChange(plan, { estMinutes: 90 }))).status).toBe(200);
    expect(await thePlan()).toMatchObject({ estMinutes: 90, lastDoneOn: "2026-06-01" });
    expect(await services()).toHaveLength(1);
  });

  it("asks to look again when both changed the last service", async () => {
    const plan = calendarPlan(plant.ids.asset, { lastDoneOn: "2026-05-01", tasks: ["Look"] });
    await planner.post("/api/plans", plan);
    await doService(tech, (await services())[0]!.id);
    const response = await planner.put("/api/plans/1", planChange(plan, { lastDoneOn: "2026-05-03" }));
    expect(response).toMatchObject({ status: 409, body: { error: expect.stringMatching(/completed while you were editing/) } });
  });

  it("takes a date that a planner types", async () => {
    const plan = calendarPlan(plant.ids.asset);
    await planner.post("/api/plans", plan);
    await planner.put("/api/plans/1", planChange(plan, { lastDoneOn: "2026-05-28" }));
    expect((await thePlan()).lastDoneOn).toBe("2026-05-28");
  });

  it("refuses hours that the meter has not reached, and dates in the future", async () => {
    await tech.post("/api/assets/M-02/readings", { hours: 1000 });
    const early = await planner.post("/api/plans", hourPlan(plant.ids.metered, { lastDoneHours: 1001 }));
    expect(early).toMatchObject({ status: 422, body: { fields: { lastDoneHours: "The meter is only at 1000 h" } } });
    expect((await planner.post("/api/plans", hourPlan(plant.ids.metered, { lastDoneHours: 1000 }))).status).toBe(200);
    expect((await planner.post("/api/plans", calendarPlan(plant.ids.asset, { lastDoneOn: "2026-06-02" }))).status).toBe(422);
    expect((await planner.post("/api/plans", hourPlan(plant.ids.asset))).body.fields).toHaveProperty("trigger");
  });

  it("does not move a plan to another machine or onto a retired one", async () => {
    const plan = calendarPlan(plant.ids.asset);
    await planner.post("/api/plans", plan);
    expect((await planner.put("/api/plans/1", planChange(plan, { assetId: plant.ids.metered }))).status).toBe(409);
    await planner.put("/api/assets/M-02", machineInput({ code: "M-02", status: "retired" }));
    expect((await planner.post("/api/plans", calendarPlan(plant.ids.metered))).status).toBe(409);
  });
});

describe("sending a completed service back", () => {
  const twoServices = async () => {
    await planner.post("/api/plans", calendarPlan(plant.ids.asset, { intervalDays: 10, leadDays: 2, lastDoneOn: "2026-05-22", tasks: ["Look"] }));
    const first = (await services())[0]!.id;
    await doService(tech, first);
    plant.advance({ days: 9 });
    await raiseDueWorkOrders(plant.ctx);
    const second = (await services())[1]!.id;
    return { first, second };
  };
  const sendBack = (id: number) => planner.post(`/api/work-orders/${id}/transition`, { to: "in_progress", note: "Still loose" });

  it("leaves a later service alone", async () => {
    const { first, second } = await twoServices();
    await doService(tech, second);
    expect((await sendBack(first)).status).toBe(200);
    expect((await thePlan()).lastDoneOn).toBe("2026-06-10");
  });

  it("explains why it cannot while the next one is open", async () => {
    const { first } = await twoServices();
    expect(await sendBack(first)).toMatchObject({ status: 409, body: { error: expect.stringMatching(/next work order .* already been raised/) } });
  });

  it("puts back the running hours", async () => {
    await tech.post("/api/assets/M-02/readings", { hours: 1300 });
    await planner.post("/api/plans", hourPlan(plant.ids.metered));
    const id = (await services())[0]!.id;
    await doService(tech, id, 1301);
    expect((await thePlan()).lastDoneHours).toBe(1301);
    await sendBack(id);
    expect(await thePlan()).toMatchObject({ lastDoneHours: 900, lastDoneOn: "2026-05-20" });
  });

  it("works after the plan was changed from days to running hours", async () => {
    const plan = calendarPlan(plant.ids.metered, { lastDoneOn: "2026-05-01", tasks: ["Look"] });
    await planner.post("/api/plans", plan);
    const id = (await services())[0]!.id;
    await doService(tech, id);
    const now = { ...plan, lastDoneOn: "2026-06-01" };
    await planner.put("/api/plans/1", planChange(now, { trigger: "meter", intervalDays: null, intervalHours: 500, lastDoneHours: 100 }));
    expect((await sendBack(id)).status).toBe(200);
    expect(await thePlan()).toMatchObject({ trigger: "meter", lastDoneHours: 100 });
  });

  it("is over once the machine is retired", async () => {
    const id = await report({ assetStopped: false });
    await begin(id);
    await tech.post(`/api/work-orders/${id}/complete`, finish);
    await planner.put("/api/assets/M-01", machineInput({ code: "M-01", status: "retired" }));
    expect((await sendBack(id)).status).toBe(409);
  });
});

describe("cancelling a planned service", () => {
  it("skips that one and counts the next from its due date", async () => {
    await planner.post("/api/plans", calendarPlan(plant.ids.asset, { lastDoneOn: "2026-05-05" })); // due 4 June
    const id = (await services())[0]!.id;
    await planner.post(`/api/work-orders/${id}/transition`, { to: "cancelled", note: "Line is stopped for the holiday" });
    expect(await raiseDueWorkOrders(plant.ctx)).toEqual([]);
    expect((await planner.get("/api/plans")).body[0]).toMatchObject({ lastDoneOn: "2026-05-05", skippedOn: "2026-06-04", nextDueOn: "2026-07-04" });
    plant.advance({ days: 26 }); // 27 June, seven days before
    expect(await raiseDueWorkOrders(plant.ctx)).toHaveLength(1);
  });

  it("counts from today when the service was already late", async () => {
    await planner.post("/api/plans", calendarPlan(plant.ids.asset, { lastDoneOn: "2026-02-01" }));
    await planner.post("/api/work-orders/1/transition", { to: "cancelled", note: "Not needed" });
    expect((await planner.get("/api/plans")).body[0].nextDueOn).toBe("2026-07-01");
  });

  it("does the same for running hours", async () => {
    await tech.post("/api/assets/M-02/readings", { hours: 1350 });
    await planner.post("/api/plans", hourPlan(plant.ids.metered)); // due at 1300
    await planner.post("/api/work-orders/1/transition", { to: "cancelled", note: "Oil was tested and is good" });
    expect((await planner.get("/api/plans")).body[0]).toMatchObject({ nextDueHours: 1750, lastDoneHours: 900 });
    expect(await raiseDueWorkOrders(plant.ctx)).toEqual([]);
  });
});

describe("hour meters", () => {
  it("counts a service as late from the day the meter passed its hours", async () => {
    await tech.post("/api/assets/M-02/readings", { hours: 1310 });
    await planner.post("/api/plans", hourPlan(plant.ids.metered)); // due at 1300
    plant.advance({ days: 10 });
    await tech.post("/api/assets/M-02/readings", { hours: 1500 });
    expect((await planner.get("/api/plans")).body[0]).toMatchObject({ nextDueOn: "2026-06-01", daysLeft: -10 });
  });

  it("lets a planner correct the last reading, and nobody else", async () => {
    await tech.post("/api/assets/M-02/readings", { hours: 11_900 });
    plant.advance({ days: 5 });
    await tech.post("/api/assets/M-02/readings", { hours: 12_000 });
    const [asset] = [(await tech.get("/api/assets/M-02")).body];
    expect(asset.meterHours).toBe(12_000);
    expect((await tech.post("/api/assets/M-02/readings", { hours: 11_950, correction: true })).status).toBe(403);
    expect((await planner.post("/api/assets/M-02/readings", { hours: 11_899, correction: true })).status).toBe(422);
    expect((await planner.post("/api/assets/M-02/readings", { hours: 11_950, correction: true })).status).toBe(200);
    const corrected = (await tech.get("/api/assets/M-02")).body;
    expect(corrected.meterHours).toBe(11_950);
    expect(corrected.readings.map((reading: { hours: number }) => reading.hours)).toEqual([11_950, 11_900]);
  });

  it("corrects a first reading that was far too high", async () => {
    await tech.post("/api/assets/M-02/readings", { hours: 120_000 });
    expect((await planner.post("/api/assets/M-02/readings", { hours: 12_000, correction: true })).status).toBe(200);
    expect((await tech.post("/api/assets/M-02/readings", { hours: 12_001 })).status).toBe(200);
    expect((await planner.post("/api/assets/M-01/readings", { hours: 5, correction: true })).status).toBe(409);
  });

  it("keeps the meter of a machine that is serviced by running hours, also while it is retired", async () => {
    await tech.post("/api/assets/M-02/readings", { hours: 1000 });
    await planner.post("/api/plans", hourPlan(plant.ids.metered, { lastDoneHours: 1000, active: false }));
    const input = machineInput({ code: "M-02", hasMeter: true });
    expect((await planner.put("/api/assets/M-02", { ...input, hasMeter: false })).status).toBe(409);
    await planner.put("/api/assets/M-02", { ...input, status: "retired" });
    expect((await planner.put("/api/assets/M-02", { ...input, status: "retired", hasMeter: false })).status).toBe(409);
  });
});

describe("the last day still counts", () => {
  it("is on time on the due day, plant time, and late the day after", async () => {
    await planner.post("/api/plans", calendarPlan(plant.ids.asset, { lastDoneOn: "2026-05-05", tasks: ["Look"] })); // due 4 June
    const compliance = async () => (await planner.get("/api/overview")).body.compliance;
    plant.advance({ days: 3, hours: 13.9 }); // 4 June, 23:54 in Makassar
    expect((await tech.get("/api/work-orders?overdue=true")).body.total).toBe(0);
    expect(await compliance()).toEqual({ due: 0, onTime: 0, rate: null });
    await tech.post("/api/work-orders/1/claim");
    plant.advance({ hours: 0.2 }); // 5 June, 00:06
    expect((await tech.get("/api/work-orders?overdue=true")).body.total).toBe(1);
    expect((await tech.get("/api/work-orders/1")).body.overdue).toBe(true);
    expect(await compliance()).toEqual({ due: 1, onTime: 0, rate: 0 });
    plant.advance({ hours: -0.2 });
    await tech.post("/api/work-orders/1/transition", { to: "in_progress" });
    const { tasks } = (await tech.get("/api/work-orders/1")).body;
    await tech.put(`/api/work-orders/1/tasks/${tasks[0].id}`, { result: "ok" });
    await tech.post("/api/work-orders/1/complete", { cause: null, resolution: "", laborMinutes: 5, meterHours: null });
    expect(await compliance()).toEqual({ due: 1, onTime: 1, rate: 1 });
  });

  it("leaves cancelled services out", async () => {
    await planner.post("/api/plans", calendarPlan(plant.ids.asset, { lastDoneOn: "2026-04-20" })); // due 20 May
    expect((await planner.get("/api/overview")).body.compliance.due).toBe(1);
    await planner.post("/api/work-orders/1/transition", { to: "cancelled", note: "Not needed" });
    expect((await planner.get("/api/overview")).body.compliance.due).toBe(0);
  });

  it("calls a part low at its minimum, not below it", async () => {
    const low = async () => (await tech.get("/api/parts")).body[0].low;
    expect(await low()).toBe(false);
    await planner.post("/api/parts/1/stock", { reason: "adjust", counted: 3, note: "Count" });
    expect(await low()).toBe(false);
    await planner.post("/api/parts/1/stock", { reason: "adjust", counted: 2, note: "Count" });
    expect(await low()).toBe(true);
  });
});

describe("figures", () => {
  it("measures a machine from the first minute of the day it was installed, plant time", async () => {
    await planner.post("/api/assets", machineInput({ code: "NEW-1", installedOn: "2026-06-01" }));
    const id = (await tech.get("/api/assets/NEW-1")).body.id as number;
    plant.advance({ hours: -9 }); // 1 June, 01:00 in Makassar, which is still 31 May in UTC
    const order = (await tech.post("/api/work-orders", fault(id))).body.id;
    plant.advance({ hours: 5 });
    await begin(order);
    await tech.post(`/api/work-orders/${order}/restore`);
    plant.advance({ days: 1 });
    const row = (await reliability("2026-05-01", "2026-06-01")).rows.find((entry: { code: string }) => entry.code === "NEW-1");
    expect(row).toMatchObject({ failures: 1, downtimeHours: 5 });
    expect(row.availability).toBeCloseTo(19 / 24);
  });

  it("stops measuring when a machine is retired", async () => {
    const id = await report();
    await begin(id);
    plant.advance({ hours: 12 });
    await tech.post(`/api/work-orders/${id}/restore`);
    await tech.post(`/api/work-orders/${id}/complete`, finish);
    plant.advance({ days: 1 });
    await planner.put("/api/assets/M-01", machineInput({ code: "M-01", installedOn: "2026-06-01", status: "retired" }));
    plant.advance({ days: 200 });
    const row = async (from: string, to: string) => (await reliability(from, to)).rows.find((entry: { code: string }) => entry.code === "M-01");
    // From midnight on 1 June to 22:00 on 2 June: 46 hours, of which 12 stopped.
    expect((await row("2026-06-01", "2026-11-30")).availability).toBeCloseTo(34 / 46);
    expect(await row("2026-07-01", "2026-11-30")).toBeUndefined();
    await planner.put("/api/assets/M-01", machineInput({ code: "M-01", status: "running" }));
    expect((await machine()).retiredAt).toBeNull();
  });

  it("counts two reports of one breakdown once, also by cause", async () => {
    const first = await report();
    plant.advance({ hours: 1 });
    const second = await report();
    await begin(first);
    await begin(second);
    plant.advance({ hours: 5 });
    for (const id of [first, second]) {
      await tech.post(`/api/work-orders/${id}/restore`);
      await tech.post(`/api/work-orders/${id}/complete`, finish);
    }
    const data = await reliability("2026-06-01", "2026-06-01");
    expect(data.fleet).toMatchObject({ failures: 1, downtimeHours: 6 });
    expect(data.causes).toEqual([{ cause: "wear", failures: 1, downtimeHours: 6 }]);
  });
});

describe("people and machines", () => {
  it("keeps the sample accounts locked outside demo mode", async () => {
    const [tech] = await plant.ctx.db.select().from(users).where(eq(users.id, plant.ids.planner));
    await plant.ctx.db.insert(users).values({ name: "Sample", email: "admin@torsi.example", role: "admin", passwordHash: tech!.passwordHash });
    const sign = () => plant.anonymous.post("/api/session", { email: "admin@torsi.example", password: PASSWORD });
    expect((await sign()).status).toBe(401);
    plant.ctx.config.DEMO = true;
    expect((await sign()).status).toBe(200);
    plant.ctx.config.DEMO = false;
  });

  it("gives waiting jobs back when an account is switched off, and marks the started ones", async () => {
    const waiting = await report({ assetStopped: false });
    const started = await report({ assetStopped: false });
    await tech.post(`/api/work-orders/${waiting}/claim`);
    await begin(started);
    await admin.put(`/api/team/${plant.ids.tech}`, { name: "tech", role: "technician", active: false });
    expect((await planner.get(`/api/work-orders/${waiting}`)).body).toMatchObject({ status: "open", assignee: null });
    expect((await planner.get(`/api/work-orders/${started}`)).body).toMatchObject({ status: "in_progress", assignee: "tech (switched off)" });
    const again = await planner.post(`/api/work-orders/${waiting}/assign`, { userId: plant.ids.tech });
    expect(again).toMatchObject({ status: 422, body: { fields: { userId: "Choose someone from the team" } } });
  });

  it("says that a job belongs to someone else", async () => {
    const id = await report();
    await begin(id);
    const other = await plant.as("other");
    expect((await other.post(`/api/work-orders/${id}/restore`)).body.error).toBe("This job is not assigned to you");
  });

  it("does not take work away once it has started", async () => {
    const id = await report();
    await begin(id);
    expect((await planner.post(`/api/work-orders/${id}/assign`, { userId: null })).status).toBe(409);
    expect((await planner.post(`/api/work-orders/${id}/assign`, { userId: plant.ids.other })).body.assignee).toBe("other");
  });

  it("answers a checklist step only through its own job", async () => {
    await planner.post("/api/plans", calendarPlan(plant.ids.asset, { lastDoneOn: "2026-05-01" }));
    const { tasks } = (await tech.get("/api/work-orders/1")).body;
    const id = await report();
    await begin(id);
    expect((await tech.put(`/api/work-orders/${id}/tasks/${tasks[0].id}`, { result: "ok" })).status).toBe(404);
  });

  it("sends a spare machine back to standby after a repair", async () => {
    await planner.put("/api/assets/M-01", machineInput({ code: "M-01", status: "standby" }));
    const id = await report();
    expect((await machine()).status).toBe("down");
    await planner.post(`/api/work-orders/${id}/restore`);
    expect((await machine()).status).toBe("standby");
  });
});

describe("input that no form would send", () => {
  it("is refused with a message, never with a crash", async () => {
    const huge = 99_999_999_999;
    const zero = "a\u0000b";
    const id = await report({ assetStopped: false });
    await begin(id);
    const attempts: [string, Promise<{ status: number; body: { error?: string } }>][] = [
      ["machine id", planner.post("/api/work-orders", fault(huge))],
      ["area id", planner.post("/api/assets", machineInput({ areaId: huge }))],
      ["part id", tech.post(`/api/work-orders/${id}/parts/use`, { partId: huge, quantity: 1 })],
      ["person id", planner.post(`/api/work-orders/${id}/assign`, { userId: huge })],
      ["task id", tech.put(`/api/work-orders/${id}/tasks/${huge}`, { result: "ok" })],
      ["title", tech.post("/api/work-orders", fault(plant.ids.asset, { title: zero }))],
      ["comment", tech.post(`/api/work-orders/${id}/comments`, { message: zero })],
      ["resolution", tech.post(`/api/work-orders/${id}/complete`, { ...finish, resolution: zero })],
      ["email", plant.anonymous.post("/api/session", { email: zero, password: "x" })],
      ["search", tech.get("/api/work-orders?search=%00")],
      ["code", tech.get("/api/assets/%00")],
      ["due date", tech.post("/api/work-orders", fault(plant.ids.asset, { dueOn: "0000-01-01" }))],
      ["installed", planner.post("/api/assets", machineInput({ installedOn: "0000-01-01" }))],
      ["last done", planner.post("/api/plans", calendarPlan(plant.ids.asset, { lastDoneOn: "0000-01-01" }))],
      ["period", planner.get("/api/reports/reliability?from=0001-01-01")],
      ["period words", planner.get("/api/reports/reliability?from=abc")],
      ["offset", tech.get(`/api/work-orders?offset=${huge}`)],
    ];
    for (const [name, attempt] of attempts) {
      const { status, body } = await attempt;
      expect([404, 422], `${name}: ${status} ${body.error}`).toContain(status);
    }
    expect(await plant.ctx.db.select().from(users)).toHaveLength(4);
  });
});
