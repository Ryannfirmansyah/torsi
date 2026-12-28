import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assets, parts, plans, stockMovements, workOrders } from "../src/db/schema.js";
import { raiseDueWorkOrders } from "../src/services/plans.js";
import { calendarPlan, createPlant, fault, machineInput, PASSWORD, type Client, type TestPlant } from "./helpers.js";

let plant: TestPlant;
let planner: Client;
let tech: Client;
let other: Client;
let admin: Client;

beforeEach(async () => {
  plant = await createPlant();
  [planner, tech, other, admin] = await Promise.all([plant.as("planner"), plant.as("tech"), plant.as("other"), plant.as("admin")]);
});

afterEach(async () => {
  await plant.app.close();
  await plant.database.close();
});

const report = async (extra = {}) => (await tech.post("/api/work-orders", fault(plant.ids.asset, extra))).body.id as number;
const started = async (extra = {}) => {
  const id = await report(extra);
  await tech.post(`/api/work-orders/${id}/claim`);
  await tech.post(`/api/work-orders/${id}/transition`, { to: "in_progress" });
  return id;
};
const finish = { cause: "wear", resolution: "Replaced it", laborMinutes: 45, meterHours: null };
const assetStatus = async (id: number) => (await plant.ctx.db.select().from(assets).where(eq(assets.id, id)))[0]!.status;

describe("signing in", () => {
  it("refuses everything without a session", async () => {
    for (const url of ["/api/overview", "/api/assets", "/api/work-orders", "/api/parts", "/api/team", "/api/plans", "/api/reports/reliability"]) {
      expect((await plant.anonymous.get(url)).status, url).toBe(401);
    }
    expect((await plant.anonymous.post("/api/work-orders", fault(1))).status).toBe(401);
  });

  it("gives the same answer for a wrong password and an unknown account", async () => {
    const wrong = await plant.anonymous.post("/api/session", { email: "tech@plant.test", password: "nope" });
    const unknown = await plant.anonymous.post("/api/session", { email: "nobody@plant.test", password: "nope" });
    expect(wrong.status).toBe(401);
    expect(unknown).toMatchObject({ status: 401, body: wrong.body });
  });

  it("slows down password guessing", async () => {
    const statuses = [];
    for (let i = 0; i < 12; i++) statuses.push((await plant.anonymous.post("/api/session", { email: "tech@plant.test", password: "x" })).status);
    expect(statuses.at(-1)).toBe(429);
  });

  it("sends a session cookie that scripts cannot read", async () => {
    const response = await plant.anonymous.post("/api/session", { email: "TECH@plant.test", password: PASSWORD });
    expect(response.headers["set-cookie"]).toMatch(/HttpOnly/);
    expect(response.headers["set-cookie"]).toMatch(/SameSite=Strict/);
  });

  it("ends the session on sign-out", async () => {
    await tech.del("/api/session");
    expect((await tech.get("/api/assets")).status).toBe(401);
  });

  it("locks people out as soon as their account is switched off", async () => {
    expect((await tech.get("/api/assets")).status).toBe(200);
    await admin.put(`/api/team/${plant.ids.tech}`, { name: "tech", role: "technician", active: false });
    expect((await tech.get("/api/assets")).status).toBe(401);
    expect((await plant.anonymous.post("/api/session", { email: "tech@plant.test", password: PASSWORD })).status).toBe(401);
  });

  it("does not list sample accounts outside demo mode", async () => {
    expect((await plant.anonymous.get("/api/session")).body).toMatchObject({ user: null, demo: null });
  });
});

describe("permissions", () => {
  it("keeps planning, stock and accounts away from technicians", async () => {
    expect((await tech.post("/api/assets", machineInput())).status).toBe(403);
    expect((await tech.post("/api/plans", calendarPlan(plant.ids.asset))).status).toBe(403);
    expect((await tech.post(`/api/parts/${plant.ids.part}/stock`, { reason: "receive", quantity: 5 })).status).toBe(403);
    expect((await tech.get("/api/reports/reliability")).status).toBe(403);
    expect((await planner.post("/api/team", {})).status).toBe(403);
  });

  it("stops a technician from working on someone else's job", async () => {
    const id = await started();
    expect((await other.post(`/api/work-orders/${id}/complete`, finish)).status).toBe(403);
    expect((await other.post(`/api/work-orders/${id}/parts/use`, { partId: plant.ids.part, quantity: 1 })).status).toBe(403);
    expect((await other.post(`/api/work-orders/${id}/transition`, { to: "cancelled", note: "x" })).status).toBe(403);
  });

  it("keeps at least one administrator", async () => {
    const response = await admin.put(`/api/team/${plant.ids.admin}`, { name: "admin", role: "planner", active: true });
    expect(response.status).toBe(409);
  });
});

describe("a breakdown from report to sign-off", () => {
  it("follows the machine and the work order through every step", async () => {
    const id = await report();
    expect(await assetStatus(plant.ids.asset)).toBe("down");

    let order = (await tech.post(`/api/work-orders/${id}/claim`)).body;
    expect(order).toMatchObject({ status: "assigned", assignee: "tech", assetStopped: true });
    order = (await tech.post(`/api/work-orders/${id}/transition`, { to: "in_progress" })).body;
    expect(order.actions).toEqual(["wait", "log", "complete", "restore"]);

    const tooSoon = await tech.post(`/api/work-orders/${id}/complete`, finish);
    expect(tooSoon).toMatchObject({ status: 409, body: { error: "Mark the machine as running before you complete the job" } });

    plant.advance({ hours: 3 });
    await tech.post(`/api/work-orders/${id}/restore`);
    expect(await assetStatus(plant.ids.asset)).toBe("running");

    const incomplete = await tech.post(`/api/work-orders/${id}/complete`, { ...finish, cause: null, resolution: "", laborMinutes: null });
    expect(incomplete.status).toBe(422);
    expect(Object.keys(incomplete.body.fields)).toEqual(["cause", "resolution", "laborMinutes"]);

    order = (await tech.post(`/api/work-orders/${id}/complete`, finish)).body;
    expect(order).toMatchObject({ status: "completed", completedBy: "tech", laborMinutes: 45, actions: [] });
    order = (await planner.post(`/api/work-orders/${id}/transition`, { to: "verified" })).body;
    expect(order).toMatchObject({ status: "verified", actions: [] });
    expect(order.events.map((event: { kind: string }) => event.kind).reverse()).toEqual([
      "created",
      "assigned",
      "started",
      "restored",
      "completed",
      "verified",
    ]);

    const machine = (await tech.get("/api/assets/M-01")).body;
    expect(machine.reliability).toMatchObject({ failures: 1, downtimeHours: 3, mttrHours: 3 });
  });

  it("keeps the machine down while another fault still stops it", async () => {
    const first = await started();
    const second = await started();
    await tech.post(`/api/work-orders/${first}/restore`);
    expect(await assetStatus(plant.ids.asset)).toBe("down");
    await tech.post(`/api/work-orders/${second}/restore`);
    expect(await assetStatus(plant.ids.asset)).toBe("running");
  });

  it("does not let a planner verify work they did themselves", async () => {
    const id = await report({ assetStopped: false });
    await planner.post(`/api/work-orders/${id}/assign`, { userId: plant.ids.planner });
    await planner.post(`/api/work-orders/${id}/transition`, { to: "in_progress" });
    await planner.post(`/api/work-orders/${id}/complete`, finish);
    expect((await planner.post(`/api/work-orders/${id}/transition`, { to: "verified" })).status).toBe(409);
    expect((await admin.post(`/api/work-orders/${id}/transition`, { to: "verified" })).body.status).toBe("verified");
  });

  it("gives a job to only one of two people who claim it together", async () => {
    const id = await report();
    const results = await Promise.all([tech.post(`/api/work-orders/${id}/claim`), other.post(`/api/work-orders/${id}/claim`)]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
  });

  it("does not count a cancelled report as a failure", async () => {
    const id = await report();
    expect((await planner.post(`/api/work-orders/${id}/transition`, { to: "cancelled", note: "Wrong machine" })).status).toBe(409);
    await planner.post(`/api/work-orders/${id}/restore`);
    expect((await planner.post(`/api/work-orders/${id}/transition`, { to: "cancelled", note: "" })).status).toBe(422);
    expect((await planner.post(`/api/work-orders/${id}/transition`, { to: "cancelled", note: "Wrong machine" })).status).toBe(200);
    expect((await tech.get("/api/assets/M-01")).body.reliability.failures).toBe(0);
  });
});

describe("planned services", () => {
  const openOrders = () => plant.ctx.db.select().from(workOrders).where(eq(workOrders.type, "preventive"));

  it("raises one work order when a plan comes close to due, however often it runs", async () => {
    await planner.post("/api/plans", calendarPlan(plant.ids.asset, { lastDoneOn: "2026-05-20" })); // due 19 June
    expect(await openOrders()).toHaveLength(0);
    plant.advance({ days: 11 }); // 12 June, seven days before
    await Promise.all([raiseDueWorkOrders(plant.ctx), raiseDueWorkOrders(plant.ctx), raiseDueWorkOrders(plant.ctx)]);
    await raiseDueWorkOrders(plant.ctx);
    const orders = await openOrders();
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ dueOn: "2026-06-19", priority: "high", status: "open" });
  });

  it("needs an answer for every checklist step, and a reason for bad news", async () => {
    await planner.post("/api/plans", calendarPlan(plant.ids.asset, { lastDoneOn: "2026-05-01" }));
    const id = (await openOrders())[0]!.id;
    await tech.post(`/api/work-orders/${id}/claim`);
    const order = (await tech.post(`/api/work-orders/${id}/transition`, { to: "in_progress" })).body;
    const done = { cause: null, resolution: "", laborMinutes: 30, meterHours: null };
    expect((await tech.post(`/api/work-orders/${id}/complete`, done)).body.error).toBe("2 checklist steps have no result yet");

    const [look, listen] = order.tasks;
    expect((await tech.put(`/api/work-orders/${id}/tasks/${look.id}`, { result: "issue" })).status).toBe(422);
    await tech.put(`/api/work-orders/${id}/tasks/${look.id}`, { result: "issue", note: "Cracked guard" });
    await tech.put(`/api/work-orders/${id}/tasks/${listen.id}`, { result: "ok" });
    plant.advance({ days: 1 });
    expect((await tech.post(`/api/work-orders/${id}/complete`, done)).status).toBe(200);

    const [plan] = (await planner.get("/api/plans")).body;
    expect(plan).toMatchObject({ lastDoneOn: "2026-06-02", nextDueOn: "2026-07-02", openWorkOrderId: null });
  });

  it("puts the schedule back when a completed service is sent back", async () => {
    await planner.post("/api/plans", calendarPlan(plant.ids.asset, { lastDoneOn: "2026-05-01", tasks: ["Look"] }));
    const id = (await openOrders())[0]!.id;
    await tech.post(`/api/work-orders/${id}/claim`);
    const order = (await tech.post(`/api/work-orders/${id}/transition`, { to: "in_progress" })).body;
    await tech.put(`/api/work-orders/${id}/tasks/${order.tasks[0].id}`, { result: "ok" });
    await tech.post(`/api/work-orders/${id}/complete`, { cause: null, resolution: "", laborMinutes: 30, meterHours: null });
    expect((await planner.post(`/api/work-orders/${id}/transition`, { to: "in_progress", note: "" })).status).toBe(422);
    const reopened = await planner.post(`/api/work-orders/${id}/transition`, { to: "in_progress", note: "Guard is still loose" });
    expect(reopened.body).toMatchObject({ status: "in_progress", completedAt: null });
    expect((await plant.ctx.db.select().from(plans))[0]!.lastDoneOn).toBe("2026-05-01");
  });

  it("schedules by running hours and asks for the meter", async () => {
    await tech.post("/api/assets/M-02/readings", { hours: 1000 });
    plant.advance({ days: 10 });
    await tech.post("/api/assets/M-02/readings", { hours: 1200 }); // 20 hours a day
    await planner.post(
      "/api/plans",
      calendarPlan(plant.ids.metered, { trigger: "meter", intervalDays: null, intervalHours: 400, lastDoneHours: 900, tasks: ["Change oil"] }),
    );
    const [order] = await openOrders();
    expect(order).toMatchObject({ dueOn: "2026-06-16" }); // 100 hours left, five days
    await tech.post(`/api/work-orders/${order!.id}/claim`);
    const detail = (await tech.post(`/api/work-orders/${order!.id}/transition`, { to: "in_progress" })).body;
    expect(detail.needsMeter).toEqual({ lastHours: 1200 });
    await tech.put(`/api/work-orders/${order!.id}/tasks/${detail.tasks[0].id}`, { result: "ok" });
    const done = { cause: null, resolution: "", laborMinutes: 30 };
    expect((await tech.post(`/api/work-orders/${order!.id}/complete`, { ...done, meterHours: null })).body.fields).toHaveProperty("meterHours");
    expect((await tech.post(`/api/work-orders/${order!.id}/complete`, { ...done, meterHours: 1201 })).status).toBe(200);
    expect((await plant.ctx.db.select().from(plans))[0]).toMatchObject({ lastDoneHours: 1201 });
  });

  it("checks meter readings against the last one", async () => {
    await tech.post("/api/assets/M-02/readings", { hours: 1000 });
    plant.advance({ days: 1 });
    expect((await tech.post("/api/assets/M-02/readings", { hours: 999 })).status).toBe(422);
    expect((await tech.post("/api/assets/M-02/readings", { hours: 1100 })).status).toBe(422);
    expect((await tech.post("/api/assets/M-02/readings", { hours: 1024 })).status).toBe(200);
    expect((await tech.post("/api/assets/M-01/readings", { hours: 5 })).status).toBe(409);
  });

  it("measures how many services were on time", async () => {
    await planner.post("/api/plans", calendarPlan(plant.ids.asset, { lastDoneOn: "2026-05-10", tasks: ["Look"] })); // due 9 June
    await planner.post("/api/plans", calendarPlan(plant.ids.asset, { title: "Late one", lastDoneOn: "2026-05-05", tasks: ["Look"] })); // due 4 June
    plant.advance({ days: 5 }); // 6 June
    await raiseDueWorkOrders(plant.ctx);
    for (const order of await openOrders()) {
      await tech.post(`/api/work-orders/${order.id}/claim`);
      const detail = (await tech.post(`/api/work-orders/${order.id}/transition`, { to: "in_progress" })).body;
      await tech.put(`/api/work-orders/${order.id}/tasks/${detail.tasks[0].id}`, { result: "ok" });
      await tech.post(`/api/work-orders/${order.id}/complete`, { cause: null, resolution: "", laborMinutes: 30, meterHours: null });
    }
    plant.advance({ days: 5 });
    expect((await planner.get("/api/overview")).body.compliance).toEqual({ due: 2, onTime: 1, rate: 0.5 });
  });
});

describe("spare parts", () => {
  const stock = async () => (await plant.ctx.db.select().from(parts))[0]!.stock;

  it("never goes below zero, even when two people take the last ones", async () => {
    const mine = await started({ assetStopped: false });
    const theirs = await report({ assetStopped: false });
    await other.post(`/api/work-orders/${theirs}/claim`);
    await other.post(`/api/work-orders/${theirs}/transition`, { to: "in_progress" });
    const results = await Promise.all([
      tech.post(`/api/work-orders/${mine}/parts/use`, { partId: plant.ids.part, quantity: 3 }),
      other.post(`/api/work-orders/${theirs}/parts/use`, { partId: plant.ids.part, quantity: 3 }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 422]);
    expect(await stock()).toBe(2);
  });

  it("returns parts at the price the job was charged", async () => {
    const id = await started({ assetStopped: false });
    await tech.post(`/api/work-orders/${id}/parts/use`, { partId: plant.ids.part, quantity: 3 });
    await planner.put(`/api/parts/${plant.ids.part}`, { sku: "P-1", name: "Bearing", unit: "pcs", minStock: 2, unitCost: 9000, bin: "A1" });
    expect((await tech.post(`/api/work-orders/${id}/parts/return`, { partId: plant.ids.part, quantity: 4 })).status).toBe(422);
    const order = (await tech.post(`/api/work-orders/${id}/parts/return`, { partId: plant.ids.part, quantity: 1 })).body;
    expect(order.parts).toMatchObject([{ quantity: 2, cost: 2000 }]);
    expect(await stock()).toBe(3);
  });

  it("keeps a ledger whose last balance is the stock", async () => {
    const id = await started({ assetStopped: false });
    await tech.post(`/api/work-orders/${id}/parts/use`, { partId: plant.ids.part, quantity: 2 });
    await planner.post(`/api/parts/${plant.ids.part}/stock`, { reason: "receive", quantity: 10 });
    await planner.post(`/api/parts/${plant.ids.part}/stock`, { reason: "adjust", counted: 12, note: "Yearly count" });
    const movements = await plant.ctx.db.select().from(stockMovements);
    expect(movements.map((movement) => [movement.delta, movement.balance])).toEqual([
      [-2, 3],
      [10, 13],
      [-1, 12],
    ]);
    expect(await stock()).toBe(12);
  });

  it("blocks cancelling a job that still holds parts", async () => {
    const id = await started({ assetStopped: false });
    await tech.post(`/api/work-orders/${id}/parts/use`, { partId: plant.ids.part, quantity: 1 });
    expect((await planner.post(`/api/work-orders/${id}/transition`, { to: "cancelled", note: "Not needed" })).body.error).toMatch(/Return the parts/);
  });
});

describe("machines", () => {
  it("explains a duplicate code on the right field", async () => {
    const response = await planner.post("/api/assets", machineInput({ code: "m-01" }));
    expect(response).toMatchObject({ status: 409, body: { fields: { code: "Another machine already uses this code" } } });
  });

  it("will not retire a machine with open work, or bring a stopped one back through the form", async () => {
    const id = await started();
    const input = machineInput({ code: "M-01" });
    expect((await planner.put("/api/assets/M-01", { ...input, status: "retired" })).status).toBe(409);
    await planner.put("/api/assets/M-01", { ...input, status: "running" });
    expect(await assetStatus(plant.ids.asset)).toBe("down");
    await tech.post(`/api/work-orders/${id}/restore`);
    await tech.post(`/api/work-orders/${id}/complete`, finish);
    expect((await planner.put("/api/assets/M-01", { ...input, status: "retired" })).status).toBe(200);
    expect((await tech.post("/api/work-orders", fault(plant.ids.asset))).status).toBe(409);
  });

  it("draws a QR label", async () => {
    const response = await tech.get("/api/assets/M-01/qr.svg");
    expect(response.headers["content-type"]).toMatch(/svg/);
    expect((await tech.get("/api/assets/NOPE/qr.svg")).status).toBe(404);
  });
});

describe("lists and reports", () => {
  it("finds work by number, code or words, and treats wildcards as text", async () => {
    const id = await report({ title: "Leak at 100% load" });
    await report({ title: "Other fault" });
    const find = async (search: string) =>
      (await tech.get(`/api/work-orders?search=${encodeURIComponent(search)}`)).body.items.map((item: { id: number }) => item.id);
    expect(await find(`WO-0000${id}`)).toEqual([id]);
    expect(await find("100%")).toEqual([id]);
    expect(await find("%")).toEqual([id]);
    expect(await find("m-01")).toHaveLength(2);
  });

  it("exports the same figures as the page", async () => {
    const id = await started();
    plant.advance({ hours: 6 });
    await tech.post(`/api/work-orders/${id}/restore`);
    await tech.post(`/api/work-orders/${id}/complete`, finish);
    const report = (await planner.get("/api/reports/reliability?from=2026-05-01&to=2026-06-01")).body;
    expect(report.causes).toEqual([{ cause: "wear", failures: 1, downtimeHours: 6 }]);
    const csv = (await planner.get("/api/reports/reliability.csv?from=2026-05-01&to=2026-06-01")).body as string;
    expect(csv.split("\r\n")[1]).toMatch(/^M-01,Machine M-01,Hall,A,1,6,/);
    expect((await planner.get("/api/reports/reliability?from=2026-06-02&to=2026-06-01")).status).toBe(422);
  });

  it("answers bad input with a clear 4xx, never a crash", async () => {
    expect((await tech.get("/api/work-orders/abc")).status).toBe(404);
    expect((await tech.get("/api/work-orders/99999999999")).status).toBe(404);
    expect((await tech.get("/api/work-orders/12345")).status).toBe(404);
    expect((await tech.get("/api/nothing")).status).toBe(404);
    expect((await tech.post("/api/work-orders", { title: "" })).status).toBe(422);
    expect((await tech.post("/api/work-orders", fault(plant.ids.asset, { dueOn: "2026-02-31" }))).status).toBe(422);
  });
});
