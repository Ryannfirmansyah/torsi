import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { ACTIVE_STATUSES, type AssetDetail, type AssetInput, type AssetSummary } from "@torsi/shared";
import { today, type Context } from "../context.js";
import type { Db } from "../db/client.js";
import { areas, assets, meterReadings, plans as planTable, stockMovements, users, workOrders, type AssetRow } from "../db/schema.js";
import { DAY_MS } from "../domain/dates.js";
import { reliability } from "../domain/reliability.js";
import { conflict, HttpError, notFound } from "../lib/errors.js";
import { loadMeters } from "./meters.js";
import { activeOrderCount, listPlans, nextDueByAsset } from "./plans.js";
import { stopsInWindow, windowFor } from "./stops.js";
import { listWorkOrders } from "./workOrders.js";

const columns = { asset: assets, area: areas.name, openWorkOrders: activeOrderCount };

const toSummary = (
  row: { asset: AssetRow; area: string; openWorkOrders: number },
  meterHours: number | null,
  nextDueOn: string | null,
): AssetSummary => ({
  id: row.asset.id,
  code: row.asset.code,
  name: row.asset.name,
  area: row.area,
  areaId: row.asset.areaId,
  category: row.asset.category,
  criticality: row.asset.criticality,
  status: row.asset.status,
  hasMeter: row.asset.hasMeter,
  meterHours,
  openWorkOrders: row.openWorkOrders,
  nextDueOn,
});

export async function listAssets(ctx: Context): Promise<AssetSummary[]> {
  const rows = await ctx.db.select(columns).from(assets).innerJoin(areas, eq(areas.id, assets.areaId)).orderBy(asc(assets.code));
  const meters = await loadMeters(ctx);
  const due = await nextDueByAsset(ctx);
  return rows.map((row) => toSummary(row, meters.get(row.asset.id)?.hours ?? null, due.get(row.asset.id) ?? null));
}

export async function getAsset(ctx: Context, code: string): Promise<AssetDetail> {
  const [row] = await ctx.db.select(columns).from(assets).innerJoin(areas, eq(areas.id, assets.areaId)).where(eq(assets.code, code.toUpperCase()));
  if (!row) throw notFound(`Machine ${code}`);
  const { asset } = row;

  const meter = (await loadMeters(ctx, [asset.id])).get(asset.id);
  const plans = await listPlans(ctx, { assetId: asset.id });
  const orders = await listWorkOrders(ctx, { assetId: asset.id, view: "all", limit: 100 });
  const readings = await ctx.db
    .select({ hours: meterReadings.hours, readAt: meterReadings.readAt, by: users.name })
    .from(meterReadings)
    .leftJoin(users, eq(users.id, meterReadings.userId))
    .where(and(eq(meterReadings.assetId, asset.id), isNull(meterReadings.voidedBy)))
    .orderBy(desc(meterReadings.readAt), desc(meterReadings.id))
    .limit(24);
  const [cost] = await ctx.db
    .select({ total: sql<number>`coalesce(-sum(${stockMovements.delta}::bigint * ${stockMovements.unitCost}), 0)::float8` })
    .from(stockMovements)
    .innerJoin(workOrders, eq(workOrders.id, stockMovements.workOrderId))
    .where(eq(workOrders.assetId, asset.id));
  const year = windowFor(ctx, asset, { from: new Date(ctx.now().getTime() - 365 * DAY_MS), to: ctx.now() });
  const stops = (await stopsInWindow(ctx, year)).get(asset.id) ?? [];

  return {
    ...toSummary(row, meter?.hours ?? null, plans.find((plan) => plan.nextDueOn)?.nextDueOn ?? null),
    manufacturer: asset.manufacturer,
    model: asset.model,
    serialNo: asset.serialNo,
    installedOn: asset.installedOn,
    notes: asset.notes,
    hoursPerDay: meter?.hoursPerDay ?? null,
    plans,
    workOrders: orders.items,
    readings: readings.map((reading) => ({ ...reading, readAt: reading.readAt.toISOString() })),
    reliability: reliability(stops, year),
    partsCost: cost?.total ?? 0,
  };
}

async function checkAsset(ctx: Context, input: AssetInput): Promise<void> {
  const [area] = await ctx.db.select().from(areas).where(eq(areas.id, input.areaId));
  if (!area) throw new HttpError(422, "Choose an area", { areaId: "Choose an area" });
  if (input.installedOn > today(ctx)) {
    const message = "The installation date cannot be in the future";
    throw new HttpError(422, message, { installedOn: message });
  }
}

export async function createAsset(ctx: Context, input: AssetInput): Promise<string> {
  await checkAsset(ctx, input);
  await ctx.db.insert(assets).values({ ...input, retiredAt: input.status === "retired" ? ctx.now() : null });
  return input.code;
}

export async function updateAsset(ctx: Context, code: string, input: AssetInput): Promise<string> {
  await checkAsset(ctx, input);
  return ctx.db.transaction(async (tx) => {
    const db = tx as Db;
    const [asset] = await db.select().from(assets).where(eq(assets.code, code.toUpperCase())).for("update");
    if (!asset) throw notFound(`Machine ${code}`);
    if (input.status === "retired" && asset.status !== "retired") {
      const [active] = await db
        .select({ id: workOrders.id })
        .from(workOrders)
        .where(and(eq(workOrders.assetId, asset.id), inArray(workOrders.status, [...ACTIVE_STATUSES])))
        .limit(1);
      if (active) throw conflict("Finish or cancel this machine's open work orders before you retire it");
    }
    if (asset.hasMeter && !input.hasMeter) {
      const [metered] = await db
        .select({ id: planTable.id })
        .from(planTable)
        .where(and(eq(planTable.assetId, asset.id), eq(planTable.trigger, "meter")))
        .limit(1);
      if (metered) throw conflict("This machine has services scheduled by running hours, so it needs its meter");
    }
    // A stopped machine stays "down" until the work order that stopped it is cleared.
    const status = asset.status === "down" ? "down" : input.status;
    await db
      .update(assets)
      .set({ ...input, status, retiredAt: status === "retired" ? (asset.retiredAt ?? ctx.now()) : null })
      .where(eq(assets.id, asset.id));
    return input.code;
  });
}
