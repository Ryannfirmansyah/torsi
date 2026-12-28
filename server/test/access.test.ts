import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { sessions } from "../src/db/schema.js";
import { calendarPlan, createPlant, fault, machineInput, PASSWORD, planChange, type Client, type TestPlant } from "./helpers.js";

/**
 * Every route that not everyone may use, called by every role. A route that is missing here fails the
 * last test, so a new one cannot be forgotten.
 */
type Who = "anonymous" | "technician" | "planner" | "admin";
const MANAGERS: Who[] = ["planner", "admin"];
const EVERYONE: Who[] = ["technician", "planner", "admin"];
const ADMINS: Who[] = ["admin"];

let plant: TestPlant;
let clients: Record<Who, Client>;

beforeAll(async () => {
  plant = await createPlant();
  clients = { anonymous: plant.anonymous, technician: await plant.as("tech"), planner: await plant.as("planner"), admin: await plant.as("admin") };
  await clients.planner.post("/api/plans", calendarPlan(plant.ids.asset));
  await clients.planner.post("/api/work-orders", fault(plant.ids.asset));
});
afterAll(async () => {
  await plant.app.close();
  await plant.database.close();
});

const routes: { method: "get" | "post" | "put"; url: string; body?: () => unknown; allowed: Who[] }[] = [
  ...[
    "/overview",
    "/areas",
    "/assets",
    "/assets/M-01",
    "/assets/M-01/qr.svg",
    "/plans",
    "/work-orders",
    "/work-orders/1",
    "/parts",
    "/parts/1/movements",
    "/team",
  ].map((url) => ({ method: "get" as const, url, allowed: EVERYONE })),
  { method: "get", url: "/reports/reliability", allowed: MANAGERS },
  { method: "get", url: "/reports/reliability.csv", allowed: MANAGERS },
  { method: "post", url: "/areas", body: () => ({ name: `Hall ${Math.random()}` }), allowed: MANAGERS },
  { method: "post", url: "/assets", body: () => machineInput({ code: `N-${Math.floor(Math.random() * 1e6)}` }), allowed: MANAGERS },
  { method: "put", url: "/assets/M-01", body: () => machineInput({ code: "M-01" }), allowed: MANAGERS },
  { method: "post", url: "/assets/M-02/readings", body: () => ({ hours: 100 }), allowed: EVERYONE },
  { method: "post", url: "/assets/M-02/readings", body: () => ({ hours: 101, correction: true }), allowed: MANAGERS },
  { method: "post", url: "/plans", body: () => calendarPlan(plant.ids.asset, { active: false }), allowed: MANAGERS },
  { method: "put", url: "/plans/1", body: () => planChange(calendarPlan(plant.ids.asset)), allowed: MANAGERS },
  {
    method: "post",
    url: "/parts",
    body: () => ({ sku: `S-${Math.random()}`, name: "Seal", unit: "pcs", minStock: 0, unitCost: 1 }),
    allowed: MANAGERS,
  },
  { method: "put", url: "/parts/1", body: () => ({ sku: "P-1", name: "Bearing", unit: "pcs", minStock: 2, unitCost: 1000 }), allowed: MANAGERS },
  { method: "post", url: "/parts/1/stock", body: () => ({ reason: "receive", quantity: 1 }), allowed: MANAGERS },
  { method: "post", url: "/work-orders", body: () => fault(plant.ids.asset), allowed: EVERYONE },
  { method: "post", url: "/work-orders/1/comments", body: () => ({ message: "Hello" }), allowed: EVERYONE },
  { method: "post", url: "/work-orders/1/plan", body: () => ({ priority: "low", dueOn: null }), allowed: MANAGERS },
  {
    method: "post",
    url: "/team",
    body: () => ({ name: "New", email: `n${Math.random()}@plant.test`, role: "technician", password: "long enough 1" }),
    allowed: ADMINS,
  },
  { method: "put", url: "/team/4", body: () => ({ name: "other", role: "technician", active: true }), allowed: ADMINS },
  { method: "put", url: "/team/4/password", body: () => ({ password: "long enough 1" }), allowed: ADMINS },
];

/** Open to anyone on purpose, or decided by who holds the job, which api.test.ts and rules.test.ts check. */
const ELSEWHERE = ["get /session", "post /session", "put /session/password", "put /work-orders/:id/tasks/:taskId"];

describe.each(routes)("$method $url", ({ method, url, body, allowed }) => {
  it(`is for ${allowed.join(", ")}`, async () => {
    for (const who of ["anonymous", "technician", "planner", "admin"] as const) {
      const { status } = await clients[who][method](`/api${url}`, body?.());
      expect(status, who).toBe(who === "anonymous" ? 401 : allowed.includes(who) ? 200 : 403);
    }
  });
});

it("covers every route", () => {
  const source = readFileSync(new URL("../src/routes.ts", import.meta.url), "utf8");
  const declared = [...source.matchAll(/app\.(get|post|put)\(\s*"\/api([^"*]+)"/g)].map(([, method, path]) => `${method} ${path}`);
  const pattern = (path: string) => new RegExp(`^${path.replace(/:\w+/g, "[^/]+").replace(/\./g, "\\.")}$`);
  const missing = declared.filter((route) => {
    const [method, path] = route.split(" ") as [string, string];
    return !ELSEWHERE.includes(route) && !routes.some((entry) => entry.method === method && pattern(path).test(entry.url));
  });
  expect(declared.length).toBeGreaterThan(25);
  expect(missing).toEqual([]);
});

describe("sessions and accounts", () => {
  it("ends a session after a week", async () => {
    const visitor = await plant.as("other").catch(() => null);
    expect(visitor).toBeNull(); // The table above gave this account a new password.
    const tech = await plant.as("tech");
    expect((await tech.get("/api/assets")).status).toBe(200);
    await plant.ctx.db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sessions.userId, plant.ids.tech));
    expect((await tech.get("/api/assets")).status).toBe(401);
    clients.technician = await plant.as("tech");
  });

  it("does not let administrators switch themselves off, even when there is another one", async () => {
    await clients.admin.put(`/api/team/${plant.ids.planner}`, { name: "planner", role: "admin", active: true });
    const response = await clients.admin.put(`/api/team/${plant.ids.admin}`, { name: "admin", role: "admin", active: false });
    expect(response).toMatchObject({ status: 409, body: { error: "You cannot switch off your own account" } });
    await clients.admin.put(`/api/team/${plant.ids.planner}`, { name: "planner", role: "planner", active: true });
  });

  it("changes a password only with the current one, and signs other devices out", async () => {
    const phone = await plant.as("tech");
    const wrong = await phone.put("/api/session/password", { current: "nope", password: "a new long password" });
    expect(wrong).toMatchObject({ status: 422, body: { fields: { current: "This is not your current password" } } });
    const changed = await phone.put("/api/session/password", { current: PASSWORD, password: "a new long password" });
    expect(changed.status).toBe(200);
    expect(changed.headers["set-cookie"]).toMatch(/HttpOnly/);
    expect((await clients.technician.get("/api/assets")).status).toBe(401);
    const sign = (password: string) => plant.anonymous.post("/api/session", { email: "tech@plant.test", password });
    expect((await sign(PASSWORD)).status).toBe(401);
    expect((await sign("a new long password")).status).toBe(200);
  });
});
