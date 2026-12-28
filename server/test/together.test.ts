import { and, eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assets, meterReadings, parts, stockMovements, users, workOrders } from "../src/db/schema.js";
import { raiseDueWorkOrders } from "../src/services/plans.js";
import { calendarPlan, createPlant, fault, machineInput, type Client, type TestPlant } from "./helpers.js";

/**
 * Many people at the same moment. On PGlite these run one after another and prove little; on a real
 * PostgreSQL server (TEST_DATABASE_URL) they fail when a lock is missing.
 */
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

const many = <T>(count: number, run: (index: number) => Promise<T>) => Promise.all(Array.from({ length: count }, (_, index) => run(index)));

describe("at the same moment", () => {
  it("deliveries and withdrawals leave an exact ledger", async () => {
    const { db } = plant.ctx;
    const id = (await tech.post("/api/work-orders", fault(plant.ids.asset, { assetStopped: false }))).body.id;
    await tech.post(`/api/work-orders/${id}/claim`);
    await tech.post(`/api/work-orders/${id}/transition`, { to: "in_progress" });
    const answers = await many(40, (index) =>
      index % 2 === 0
        ? planner.post("/api/parts/1/stock", { reason: "receive", quantity: 1 })
        : tech.post(`/api/work-orders/${id}/parts/use`, { partId: 1, quantity: 1 }),
    );
    const received = answers.filter((answer, index) => index % 2 === 0 && answer.status === 200).length;
    const used = answers.filter((answer, index) => index % 2 === 1 && answer.status === 200).length;
    expect(received).toBe(20);
    const [part] = await db.select().from(parts);
    const ledger = await db.select().from(stockMovements).orderBy(stockMovements.id);
    expect(part!.stock).toBe(5 + received - used);
    let balance = 5;
    for (const line of ledger) expect((balance += line.delta)).toBe(line.balance);
  });

  it("only one meter reading of a kind is accepted as the next", async () => {
    await tech.post("/api/assets/M-02/readings", { hours: 1000 });
    plant.advance({ days: 2 });
    await many(30, (index) => tech.post("/api/assets/M-02/readings", { hours: 1001 + ((index * 7) % 30) }));
    const readings = await plant.ctx.db.select().from(meterReadings).orderBy(meterReadings.id);
    const hours = readings.map((reading) => reading.hours);
    expect(hours).toEqual([...hours].sort((a, b) => a - b));
  });

  it("a machine runs again only when the last fault is cleared", async () => {
    const ids = (await many(8, () => tech.post("/api/work-orders", fault(plant.ids.asset)))).map((answer) => answer.body.id as number);
    const results = await Promise.all([
      ...ids.map((id) => planner.post(`/api/work-orders/${id}/restore`)),
      ...Array.from({ length: 4 }, () => tech.post("/api/work-orders", fault(plant.ids.asset))),
    ]);
    expect(results.every((result) => result.status === 200)).toBe(true);
    const [asset] = await plant.ctx.db.select().from(assets).where(eq(assets.id, plant.ids.asset));
    expect(asset!.status).toBe("down");
    const rest = results.slice(8).map((result) => result.body.id as number);
    await Promise.all(rest.map((id) => planner.post(`/api/work-orders/${id}/restore`)));
    const [after] = await plant.ctx.db.select().from(assets).where(eq(assets.id, plant.ids.asset));
    expect(after!.status).toBe("running");
  });

  it("two administrators cannot remove each other", async () => {
    await admin.put(`/api/team/${plant.ids.planner}`, { name: "planner", role: "admin", active: true });
    const second = await plant.as("planner");
    const demote = (client: Client, id: number, name: string) => client.put(`/api/team/${id}`, { name, role: "planner", active: true });
    for (let round = 0; round < 6; round++) {
      await Promise.all([demote(admin, plant.ids.planner, "planner"), demote(second, plant.ids.admin, "admin")]);
      const left = await plant.ctx.db.select().from(users).where(eq(users.role, "admin"));
      expect(left).toHaveLength(1);
      const [keeper, other] = left[0]!.id === plant.ids.admin ? [admin, plant.ids.planner] : [second, plant.ids.admin];
      await keeper.put(`/api/team/${other}`, { name: other === plant.ids.admin ? "admin" : "planner", role: "admin", active: true });
    }
  });

  it("a retired machine never ends up with open work", async () => {
    for (let round = 0; round < 6; round++) {
      const code = `R-${round}`;
      await planner.post("/api/assets", machineInput({ code }));
      const id = (await planner.get(`/api/assets/${code}`)).body.id as number;
      await Promise.all([
        planner.post("/api/plans", calendarPlan(id, { lastDoneOn: "2026-05-01" })),
        tech.post("/api/work-orders", fault(id)),
        planner.put(`/api/assets/${code}`, machineInput({ code, status: "retired" })),
      ]);
      const [asset] = await plant.ctx.db.select().from(assets).where(eq(assets.id, id));
      const open = await plant.ctx.db
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.assetId, id), inArray(workOrders.status, ["open", "assigned"])));
      if (asset!.status === "retired") expect(open).toHaveLength(0);
    }
  });

  it("raising, completing, cancelling and editing one service never block each other", async () => {
    const plan = calendarPlan(plant.ids.asset, { intervalDays: 2, leadDays: 1, lastDoneOn: "2026-05-31", tasks: ["Look"] });
    await planner.post("/api/plans", plan);
    for (let round = 0; round < 8; round++) {
      await raiseDueWorkOrders(plant.ctx);
      const [order] = await plant.ctx.db.select().from(workOrders).where(eq(workOrders.status, "open"));
      expect(order, `round ${round}`).toBeDefined();
      const answers = await Promise.all([
        raiseDueWorkOrders(plant.ctx).then(() => ({ status: 200 })),
        planner.post(`/api/work-orders/${order!.id}/transition`, { to: "cancelled", note: "Skip" }),
        planner.put("/api/plans/1", { ...plan, estMinutes: 30 + round, basedOn: { lastDoneOn: plan.lastDoneOn, lastDoneHours: null } }),
        raiseDueWorkOrders(plant.ctx).then(() => ({ status: 200 })),
      ]);
      expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200]);
      plant.advance({ days: 2 });
    }
  });
});
