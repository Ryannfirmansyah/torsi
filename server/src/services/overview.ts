import { and, asc, eq, gte, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import { ACTIVE_STATUSES, type PlantOverview, type PlantStrip, type ReliabilityReport } from "@torsi/shared";
import { today, type Context } from "../context.js";
import { areas, assets, stockMovements, workOrders } from "../db/schema.js";
import { addDays, DAY_MS, dayIn, HOUR_MS, startOfDay } from "../domain/dates.js";
import { combinedReliability, failuresByCause, reliability, type Window } from "../domain/reliability.js";
import { listParts } from "./parts.js";
import { listPlans } from "./plans.js";
import { stopsInWindow, windowFor } from "./stops.js";
import { listWorkOrders } from "./workOrders.js";

const STRIP_DAYS = 90;

/**
 * Share of planned services done by their due date. A service that is due today
 * and still open is left out, because it can still be done on time.
 */
async function serviceCompliance(ctx: Context, from: string, to: string) {
  const day = today(ctx);
  const rows = await ctx.db
    .select({ dueOn: workOrders.dueOn, completedAt: workOrders.completedAt })
    .from(workOrders)
    .where(
      and(
        eq(workOrders.type, "preventive"),
        ne(workOrders.status, "cancelled"),
        isNotNull(workOrders.dueOn),
        gte(workOrders.dueOn, from),
        lte(workOrders.dueOn, to),
      ),
    );
  let due = 0;
  let onTime = 0;
  for (const row of rows) {
    if (!row.completedAt && row.dueOn! >= day) continue;
    due += 1;
    if (row.completedAt && dayIn(ctx.config.PLANT_TZ, row.completedAt) <= row.dueOn!) onTime += 1;
  }
  return { due, onTime, rate: due === 0 ? null : onTime / due };
}

export async function plantOverview(ctx: Context): Promise<PlantOverview> {
  const now = ctx.now();
  const day = today(ctx);
  const window: Window = { from: new Date(now.getTime() - STRIP_DAYS * DAY_MS), to: now };
  const fraction = (at: Date) => Math.min(1, Math.max(0, (at.getTime() - window.from.getTime()) / (STRIP_DAYS * DAY_MS)));

  const machines = await ctx.db.select().from(assets).where(ne(assets.status, "retired")).orderBy(asc(assets.criticality), asc(assets.code));
  const stops = await stopsInWindow(ctx, window);
  const services = Map.groupBy(
    await ctx.db
      .select()
      .from(workOrders)
      .where(and(eq(workOrders.type, "preventive"), inArray(workOrders.status, ["completed", "verified"]), gte(workOrders.completedAt, window.from))),
    (order) => order.assetId,
  );

  const strips = machines.map((asset): PlantStrip => ({
    asset: { id: asset.id, code: asset.code, name: asset.name, criticality: asset.criticality, status: asset.status },
    availability: reliability(stops.get(asset.id) ?? [], windowFor(ctx, asset, window)).availability,
    stops: (stops.get(asset.id) ?? []).map((order) => ({
      from: fraction(order.stoppedAt),
      to: fraction(order.restoredAt ?? now),
      workOrderId: order.id,
      title: order.title,
      hours: ((order.restoredAt ?? now).getTime() - order.stoppedAt.getTime()) / HOUR_MS,
    })),
    services: (services.get(asset.id) ?? []).map((order) => ({
      at: fraction(order.completedAt!),
      workOrderId: order.id,
      title: order.title,
      late: order.dueOn !== null && dayIn(ctx.config.PLANT_TZ, order.completedAt!) > order.dueOn,
    })),
  }));

  const active = inArray(workOrders.status, [...ACTIVE_STATUSES]);
  const [counts] = await ctx.db
    .select({
      active: sql<number>`count(*) filter (where ${active})::int`,
      overdue: sql<number>`count(*) filter (where ${active} and ${workOrders.dueOn} < ${day})::int`,
      unassigned: sql<number>`count(*) filter (where ${workOrders.status} = 'open')::int`,
      awaitingVerification: sql<number>`count(*) filter (where ${workOrders.status} = 'completed')::int`,
    })
    .from(workOrders);
  const lowParts = (await listParts(ctx)).filter((part) => part.low);
  const plans = await listPlans(ctx);

  return {
    today: day,
    windowDays: STRIP_DAYS,
    strips,
    counts: {
      ...counts!,
      assets: machines.length,
      down: machines.filter((asset) => asset.status === "down").length,
      lowParts: lowParts.length,
    },
    compliance: await serviceCompliance(ctx, addDays(day, -STRIP_DAYS), day),
    fleet: combinedReliability(machines.map((asset) => ({ stops: stops.get(asset.id) ?? [], window: windowFor(ctx, asset, window) }))),
    attention: (await listWorkOrders(ctx, { limit: 6 })).items,
    upcoming: plans.filter((plan) => plan.active && plan.daysLeft !== null && plan.daysLeft <= 14).slice(0, 8),
    lowParts,
  };
}

export async function reliabilityReport(ctx: Context, from: string, to: string): Promise<ReliabilityReport> {
  const now = ctx.now();
  const start = startOfDay(from, ctx.config.PLANT_TZ);
  const end = startOfDay(addDays(to, 1), ctx.config.PLANT_TZ);
  const window: Window = { from: start, to: end < now ? end : now };

  const machines = await ctx.db
    .select({ asset: assets, area: areas.name })
    .from(assets)
    .innerJoin(areas, eq(areas.id, assets.areaId))
    .orderBy(asc(assets.code));
  const stops = await stopsInWindow(ctx, window);
  const inWindow = and(gte(workOrders.completedAt, window.from), lte(workOrders.completedAt, window.to));
  const labor = new Map(
    (
      await ctx.db
        .select({ assetId: workOrders.assetId, minutes: sql<number>`coalesce(sum(${workOrders.laborMinutes}), 0)::int` })
        .from(workOrders)
        .where(inWindow)
        .groupBy(workOrders.assetId)
    ).map((row) => [row.assetId, row.minutes]),
  );
  const costs = new Map(
    (
      await ctx.db
        .select({
          assetId: workOrders.assetId,
          cost: sql<number>`(-sum(${stockMovements.delta}::bigint * ${stockMovements.unitCost}))::float8`,
        })
        .from(stockMovements)
        .innerJoin(workOrders, eq(workOrders.id, stockMovements.workOrderId))
        .where(and(gte(stockMovements.at, window.from), lte(stockMovements.at, window.to)))
        .groupBy(workOrders.assetId)
    ).map((row) => [row.assetId, row.cost]),
  );

  // A machine that was retired before the period began has nothing to say about it, unless work on it was finished later.
  const measured = machines.filter(({ asset }) => !asset.retiredAt || asset.retiredAt > window.from || labor.has(asset.id));
  const histories = measured.map(({ asset }) => ({ stops: stops.get(asset.id) ?? [], window: windowFor(ctx, asset, window) }));
  return {
    from,
    to,
    fleet: combinedReliability(histories),
    rows: measured.map(({ asset, area }, index) => ({
      ...reliability(histories[index]!.stops, histories[index]!.window),
      assetId: asset.id,
      code: asset.code,
      name: asset.name,
      area,
      criticality: asset.criticality,
      partsCost: costs.get(asset.id) ?? 0,
      laborMinutes: labor.get(asset.id) ?? 0,
    })),
    causes: failuresByCause(histories),
    compliance: await serviceCompliance(ctx, from, to),
  };
}
