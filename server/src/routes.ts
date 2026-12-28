import type { FastifyInstance } from "fastify";
import QRCode from "qrcode";
import { and, asc, eq, like } from "drizzle-orm";
import { z } from "zod";
import {
  areaBody,
  assetBody,
  assignBody,
  codeParam,
  commentBody,
  completeBody,
  idParam,
  isoDate,
  loginBody,
  meterBody,
  ownPasswordBody,
  partBody,
  partUseBody,
  passwordBody,
  planBody,
  planUpdateBody,
  planWorkBody,
  searchParam,
  stockBody,
  taskBody,
  transitionBody,
  userBody,
  userUpdateBody,
  workOrderBody,
} from "@torsi/shared";
import { endSession, requireRole, requireUser, startSession } from "./auth.js";
import { today, type Context } from "./context.js";
import { areas, assets, users } from "./db/schema.js";
import { addDays } from "./domain/dates.js";
import { toCsv } from "./lib/csv.js";
import { HttpError, notFound } from "./lib/errors.js";
import { verifyPassword } from "./lib/password.js";
import { DEMO_DOMAIN, DEMO_PASSWORD } from "./seed/people.js";
import { createAsset, getAsset, listAssets, updateAsset } from "./services/assets.js";
import { recordReading } from "./services/meters.js";
import { plantOverview, reliabilityReport } from "./services/overview.js";
import { changeStock, createPart, listParts, partMovements, updatePart } from "./services/parts.js";
import { createPlan, listPlans, updatePlan } from "./services/plans.js";
import { changeOwnPassword, createUser, listTeam, setPassword, updateUser } from "./services/users.js";
import {
  addComment,
  assignWorkOrder,
  claimWorkOrder,
  completeWorkOrder,
  createWorkOrder,
  getWorkOrder,
  listWorkOrders,
  moveParts,
  planWork,
  restoreAsset,
  setTask,
  transition,
} from "./services/workOrders.js";

const isTrue = z.enum(["true", "false"]).transform((value) => value === "true");

const listQuery = z.object({
  view: z.enum(["active", "completed", "verified", "cancelled", "all"]).optional(),
  assignee: z.union([z.literal("none"), z.literal("me")]).optional(),
  overdue: isTrue.optional(),
  search: searchParam.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
});

export function registerRoutes(app: FastifyInstance, ctx: Context): void {
  /** An address that cannot exist gets the same answer as one that does not. */
  const fromPath = <T>(schema: z.ZodType<T>, params: unknown, name: string): T => {
    const parsed = schema.safeParse((params as Record<string, unknown>)[name]);
    if (!parsed.success) throw notFound("This address");
    return parsed.data;
  };
  const idOf = (params: unknown) => fromPath(idParam, params, "id");
  const codeOf = (params: unknown) => fromPath(codeParam, params, "code");

  /* ---------- Session ---------- */

  app.get("/api/session", async (request) => ({
    user: request.session,
    timeZone: ctx.config.PLANT_TZ,
    today: today(ctx),
    demo: ctx.config.DEMO
      ? {
          password: DEMO_PASSWORD,
          accounts: await ctx.db
            .select({ name: users.name, email: users.email, role: users.role })
            .from(users)
            .where(and(eq(users.active, true), like(users.email, `%@${DEMO_DOMAIN}`)))
            .orderBy(asc(users.id)),
        }
      : null,
  }));

  app.post("/api/session", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const body = loginBody.parse(request.body);
    const [user] = await ctx.db.select().from(users).where(eq(users.email, body.email));
    // The password of the sample accounts is public, so outside demo mode they stay locked.
    const locked = !ctx.config.DEMO && body.email.endsWith(`@${DEMO_DOMAIN}`);
    const valid = await verifyPassword(body.password, user?.active && !locked ? user.passwordHash : null);
    if (!user || !valid) throw new HttpError(401, "The email address or password is not correct");
    await startSession(ctx.db, reply, user.id, ctx.config.COOKIE_SECURE);
    return { user: { id: user.id, name: user.name, email: user.email, role: user.role } };
  });

  app.delete("/api/session", async (request, reply) => {
    await endSession(ctx.db, request, reply);
    return { ok: true };
  });

  app.put("/api/session/password", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const user = requireUser(request);
    const { current, password } = ownPasswordBody.parse(request.body);
    await changeOwnPassword(ctx, user, current, password);
    // Every other device is signed out; this one goes on with a new session.
    await startSession(ctx.db, reply, user.id, ctx.config.COOKIE_SECURE);
    return { ok: true };
  });

  /* ---------- Plant ---------- */

  app.get("/api/overview", async (request) => {
    requireUser(request);
    return plantOverview(ctx);
  });

  app.get("/api/areas", async (request) => {
    requireUser(request);
    return ctx.db.select().from(areas).orderBy(asc(areas.name));
  });

  app.post("/api/areas", async (request) => {
    requireRole(request, "admin", "planner");
    const { name } = areaBody.parse(request.body);
    const [row] = await ctx.db.insert(areas).values({ name }).returning();
    return row;
  });

  /* ---------- Machines ---------- */

  app.get("/api/assets", async (request) => {
    requireUser(request);
    return listAssets(ctx);
  });

  app.post("/api/assets", async (request) => {
    requireRole(request, "admin", "planner");
    return { code: await createAsset(ctx, assetBody.parse(request.body)) };
  });

  app.get("/api/assets/:code", async (request) => {
    requireUser(request);
    return getAsset(ctx, codeOf(request.params));
  });

  app.put("/api/assets/:code", async (request) => {
    requireRole(request, "admin", "planner");
    return { code: await updateAsset(ctx, codeOf(request.params), assetBody.parse(request.body)) };
  });

  app.post("/api/assets/:code/readings", async (request) => {
    const user = requireUser(request);
    const code = codeOf(request.params);
    const { hours, correction } = meterBody.parse(request.body);
    if (correction) requireRole(request, "admin", "planner");
    await ctx.db.transaction(async (tx) => {
      const [asset] = await tx.select({ id: assets.id }).from(assets).where(eq(assets.code, code.toUpperCase()));
      if (!asset) throw notFound(`Machine ${code}`);
      await recordReading({ ...ctx, db: tx }, asset.id, hours, user.id, correction);
    });
    return { ok: true };
  });

  /** The label on the machine opens its page, so a technician scans instead of searching. */
  app.get("/api/assets/:code/qr.svg", async (request, reply) => {
    requireUser(request);
    const code = codeOf(request.params);
    const [asset] = await ctx.db.select({ code: assets.code }).from(assets).where(eq(assets.code, code.toUpperCase()));
    if (!asset) throw notFound(`Machine ${code}`);
    const url = `${ctx.config.PUBLIC_URL ?? `${request.protocol}://${request.host}`}/assets/${asset.code}`;
    const svg = await QRCode.toString(url, { type: "svg", margin: 0, errorCorrectionLevel: "Q" });
    return reply.type("image/svg+xml").header("cache-control", "private, max-age=300").send(svg);
  });

  /* ---------- Service plans ---------- */

  app.get("/api/plans", async (request) => {
    requireUser(request);
    return listPlans(ctx);
  });

  app.post("/api/plans", async (request) => {
    requireRole(request, "admin", "planner");
    return { id: await createPlan(ctx, planBody.parse(request.body)) };
  });

  app.put("/api/plans/:id", async (request) => {
    requireRole(request, "admin", "planner");
    await updatePlan(ctx, idOf(request.params), planUpdateBody.parse(request.body));
    return { ok: true };
  });

  /* ---------- Work orders ---------- */

  app.get("/api/work-orders", async (request) => {
    const user = requireUser(request);
    const query = listQuery.parse(request.query);
    return listWorkOrders(ctx, { ...query, assignee: query.assignee === "me" ? user.id : query.assignee });
  });

  app.post("/api/work-orders", async (request) => {
    const user = requireUser(request);
    return { id: await createWorkOrder(ctx, workOrderBody.parse(request.body), user) };
  });

  app.get("/api/work-orders/:id", async (request) => {
    const user = requireUser(request);
    return getWorkOrder(ctx, idOf(request.params), user);
  });

  // Each change answers with the fresh work order, so the page never shows a stale state.
  const change = (path: string, run: (id: number, body: unknown, user: ReturnType<typeof requireUser>) => Promise<unknown>) =>
    app.post(`/api/work-orders/:id/${path}`, async (request) => {
      const user = requireUser(request);
      const id = idOf(request.params);
      await run(id, request.body, user);
      return getWorkOrder(ctx, id, user);
    });

  change("assign", (id, body, user) => assignWorkOrder(ctx, id, assignBody.parse(body).userId, user));
  change("claim", (id, _body, user) => claimWorkOrder(ctx, id, user));
  change("plan", (id, body, user) => planWork(ctx, id, planWorkBody.parse(body), user));
  change("transition", (id, body, user) => {
    const { to, note } = transitionBody.parse(body);
    return transition(ctx, id, to, note, user);
  });
  change("restore", (id, _body, user) => restoreAsset(ctx, id, user));
  change("complete", (id, body, user) => completeWorkOrder(ctx, id, completeBody.parse(body), user));
  change("comments", (id, body, user) => addComment(ctx, id, commentBody.parse(body).message, user));
  change("parts/use", (id, body, user) => moveParts(ctx, id, partUseBody.parse(body), "use", user));
  change("parts/return", (id, body, user) => moveParts(ctx, id, partUseBody.parse(body), "return", user));

  app.put("/api/work-orders/:id/tasks/:taskId", async (request) => {
    const user = requireUser(request);
    const id = idOf(request.params);
    await setTask(ctx, id, fromPath(idParam, request.params, "taskId"), taskBody.parse(request.body), user);
    return getWorkOrder(ctx, id, user);
  });

  /* ---------- Spare parts ---------- */

  app.get("/api/parts", async (request) => {
    requireUser(request);
    return listParts(ctx);
  });

  app.post("/api/parts", async (request) => {
    requireRole(request, "admin", "planner");
    return { id: await createPart(ctx, partBody.parse(request.body)) };
  });

  app.put("/api/parts/:id", async (request) => {
    requireRole(request, "admin", "planner");
    await updatePart(ctx, idOf(request.params), partBody.parse(request.body));
    return { ok: true };
  });

  app.get("/api/parts/:id/movements", async (request) => {
    requireUser(request);
    return partMovements(ctx, idOf(request.params));
  });

  app.post("/api/parts/:id/stock", async (request) => {
    const user = requireRole(request, "admin", "planner");
    await changeStock(ctx, idOf(request.params), stockBody.parse(request.body), user);
    return { ok: true };
  });

  /* ---------- Reliability ---------- */

  const period = (query: unknown) => {
    const parsed = z.object({ from: isoDate.optional(), to: isoDate.optional() }).parse(query);
    const to = parsed.to ?? today(ctx);
    const from = parsed.from ?? addDays(to, -89);
    if (from > to) throw new HttpError(422, "The start date must come before the end date", { from: "Must come before the end date" });
    if (from > today(ctx)) throw new HttpError(422, "The period has not started yet", { from: "Choose a date in the past" });
    return { from, to };
  };

  app.get("/api/reports/reliability", async (request) => {
    requireRole(request, "admin", "planner");
    const { from, to } = period(request.query);
    return reliabilityReport(ctx, from, to);
  });

  app.get("/api/reports/reliability.csv", async (request, reply) => {
    requireRole(request, "admin", "planner");
    const { from, to } = period(request.query);
    const report = await reliabilityReport(ctx, from, to);
    const round = (value: number | null, digits = 1) => (value === null ? null : Number(value.toFixed(digits)));
    const csv = toCsv(
      [
        "Code",
        "Machine",
        "Area",
        "Criticality",
        "Failures",
        "Downtime (h)",
        "Availability (%)",
        "MTBF (h)",
        "MTTR (h)",
        "Labor (min)",
        "Parts cost (IDR)",
      ],
      report.rows.map((row) => [
        row.code,
        row.name,
        row.area,
        row.criticality,
        row.failures,
        round(row.downtimeHours),
        round(row.availability * 100, 2),
        round(row.mtbfHours),
        round(row.mttrHours),
        row.laborMinutes,
        row.partsCost,
      ]),
    );
    return reply.type("text/csv; charset=utf-8").header("content-disposition", `attachment; filename="reliability_${from}_${to}.csv"`).send(csv);
  });

  /* ---------- Team ---------- */

  app.get("/api/team", async (request) => {
    requireUser(request);
    return listTeam(ctx);
  });

  app.post("/api/team", async (request) => {
    requireRole(request, "admin");
    return { id: await createUser(ctx, userBody.parse(request.body)) };
  });

  app.put("/api/team/:id", async (request) => {
    const admin = requireRole(request, "admin");
    await updateUser(ctx, idOf(request.params), userUpdateBody.parse(request.body), admin);
    return { ok: true };
  });

  app.put("/api/team/:id/password", async (request) => {
    requireRole(request, "admin");
    await setPassword(ctx, idOf(request.params), passwordBody.parse(request.body).password);
    return { ok: true };
  });

  app.all("/api/*", async () => {
    throw notFound("This address");
  });
}
