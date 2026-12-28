import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import type { AssetInput, PlanInput, PlanUpdate, Role, WorkOrderInput } from "@torsi/shared";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { Context } from "../src/context.js";
import { openDatabase, type Database } from "../src/db/client.js";
import { areas, assets, parts, users } from "../src/db/schema.js";
import { DAY_MS, HOUR_MS } from "../src/domain/dates.js";
import { hashPassword } from "../src/lib/password.js";

export const PASSWORD = "correct horse battery";

export interface Client {
  get: (url: string) => Promise<{ status: number; body: any; headers: Record<string, unknown> }>;
  post: (url: string, body?: unknown) => Promise<{ status: number; body: any; headers: Record<string, unknown> }>;
  put: (url: string, body?: unknown) => Promise<{ status: number; body: any; headers: Record<string, unknown> }>;
  del: (url: string) => Promise<{ status: number; body: any; headers: Record<string, unknown> }>;
}

export interface TestPlant {
  app: FastifyInstance;
  ctx: Context;
  database: Database;
  /** Moves the plant's clock forward. */
  advance: (time: { days?: number; hours?: number }) => void;
  as: (email: string) => Promise<Client>;
  anonymous: Client;
  ids: { planner: number; admin: number; tech: number; other: number; asset: number; metered: number; part: number };
}

/**
 * A fresh database: in memory by default, or on the server named in TEST_DATABASE_URL.
 * The second one matters for the tests where two people act at once, because PGlite
 * has a single connection and can never run two transactions side by side.
 */
export async function freshDatabase(): Promise<Database> {
  const server = process.env.TEST_DATABASE_URL;
  if (!server) return openDatabase({});
  const name = `torsi_test_${randomBytes(6).toString("hex")}`;
  const run = async (statement: string) => {
    const client = new pg.Client({ connectionString: server });
    await client.connect();
    await client.query(statement).finally(() => client.end());
  };
  await run(`create database ${name}`);
  const url = new URL(server);
  url.pathname = `/${name}`;
  const database = await openDatabase({ url: url.href });
  return {
    db: database.db,
    close: async () => {
      await database.close();
      await run(`drop database ${name}`);
    },
  };
}

/** A plant with a few people, two machines and one part, in a fresh database. */
export async function createPlant(start = "2026-06-01T02:00:00Z"): Promise<TestPlant> {
  let clock = new Date(start);
  const config = loadConfig({ NODE_ENV: "test", DEMO: "false" });
  const database = await freshDatabase();
  const { db } = database;
  const ctx: Context = { db, config, now: () => clock };

  const passwordHash = await hashPassword(PASSWORD);
  const person = async (name: string, role: Role) =>
    (
      await db
        .insert(users)
        .values({ name, role, email: `${name}@plant.test`, passwordHash })
        .returning()
    )[0]!.id;
  const planner = await person("planner", "planner");
  const admin = await person("admin", "admin");
  const tech = await person("tech", "technician");
  const other = await person("other", "technician");
  const [area] = await db.insert(areas).values({ name: "Hall" }).returning();
  const machine = async (code: string, hasMeter: boolean) =>
    (
      await db
        .insert(assets)
        .values({
          code,
          name: `Machine ${code}`,
          areaId: area!.id,
          category: "Test",
          criticality: "A",
          status: "running",
          installedOn: "2020-01-01",
          hasMeter,
        })
        .returning()
    )[0]!.id;
  const asset = await machine("M-01", false);
  const metered = await machine("M-02", true);
  const [part] = await db
    .insert(parts)
    .values({ sku: "P-1", name: "Bearing", unit: "pcs", stock: 5, minStock: 2, unitCost: 1000, bin: "A1" })
    .returning();

  const app = await buildApp(ctx);
  const client = (cookie?: string): Client => {
    const send = (method: "GET" | "POST" | "PUT" | "DELETE") => async (url: string, body?: unknown) => {
      const response = await app.inject({
        method,
        url,
        ...(cookie && { headers: { cookie } }),
        ...(method !== "GET" && method !== "DELETE" && { payload: (body ?? {}) as object }),
      });
      const isJson = String(response.headers["content-type"]).includes("json");
      return { status: response.statusCode, body: isJson ? response.json() : response.body, headers: response.headers };
    };
    return { get: send("GET"), post: send("POST"), put: send("PUT"), del: send("DELETE") };
  };

  return {
    app,
    ctx,
    database,
    advance: ({ days = 0, hours = 0 }) => {
      clock = new Date(clock.getTime() + days * DAY_MS + hours * HOUR_MS);
    },
    as: async (name) => {
      const response = await app.inject({ method: "POST", url: "/api/session", payload: { email: `${name}@plant.test`, password: PASSWORD } });
      if (response.statusCode !== 200) throw new Error(`Could not sign in as ${name}: ${response.body}`);
      return client(String(response.headers["set-cookie"]).split(";")[0]);
    },
    anonymous: client(),
    ids: { planner, admin, tech, other, asset, metered, part: part!.id },
  };
}

export const fault = (assetId: number, extra: Partial<WorkOrderInput> = {}): WorkOrderInput => ({
  assetId,
  title: "Bearing is noisy",
  description: "",
  priority: "high",
  dueOn: null,
  assetStopped: true,
  ...extra,
});

export const calendarPlan = (assetId: number, extra: Partial<PlanInput> = {}): PlanInput => ({
  assetId,
  title: "Monthly check",
  trigger: "calendar",
  intervalDays: 30,
  intervalHours: null,
  leadDays: 7,
  estMinutes: 60,
  lastDoneOn: "2026-05-20",
  lastDoneHours: null,
  active: true,
  tasks: ["Look", "Listen"],
  ...extra,
});

/** The same plan as a change to it: `basedOn` is what the form showed when it was opened. */
export const planChange = (plan: PlanInput, extra: Partial<PlanInput> = {}): PlanUpdate => ({
  ...plan,
  ...extra,
  basedOn: { lastDoneOn: plan.lastDoneOn, lastDoneHours: plan.lastDoneHours },
});

export const hourPlan = (assetId: number, extra: Partial<PlanInput> = {}): PlanInput =>
  calendarPlan(assetId, {
    title: "Oil change",
    trigger: "meter",
    intervalDays: null,
    intervalHours: 400,
    lastDoneHours: 900,
    tasks: ["Change oil"],
    ...extra,
  });

/** Does a planned service from start to finish. */
export async function doService(client: Client, id: number, meterHours: number | null = null) {
  await client.post(`/api/work-orders/${id}/claim`);
  const order = (await client.post(`/api/work-orders/${id}/transition`, { to: "in_progress" })).body;
  for (const task of order.tasks) await client.put(`/api/work-orders/${id}/tasks/${task.id}`, { result: "ok" });
  return client.post(`/api/work-orders/${id}/complete`, { cause: null, resolution: "", laborMinutes: 30, meterHours });
}

export const machineInput = (extra: Partial<AssetInput> = {}): AssetInput => ({
  code: "M-09",
  name: "New machine",
  areaId: 1,
  category: "Test",
  criticality: "B",
  status: "running",
  manufacturer: "",
  model: "",
  serialNo: "",
  installedOn: "2026-01-01",
  hasMeter: false,
  notes: "",
  ...extra,
});
