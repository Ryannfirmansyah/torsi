import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { dayIn, DAY_MS, HOUR_MS } from "../domain/dates.js";
import { runningHoursPerDay, type Reading } from "../domain/schedule.js";
import type { Context } from "../context.js";
import { assets, meterReadings, plans } from "../db/schema.js";
import { conflict, HttpError, notFound } from "../lib/errors.js";

export interface Meter {
  hours: number | null;
  readOn: string | null;
  hoursPerDay: number | null;
}

export const NO_METER: Meter = { hours: null, readOn: null, hoursPerDay: null };

/** The latest reading and running rate of every machine that has a meter. */
export async function loadMeters(ctx: Context, assetIds?: number[]): Promise<Map<number, Meter>> {
  if (assetIds?.length === 0) return new Map();
  const only = and(isNull(meterReadings.voidedBy), assetIds ? inArray(meterReadings.assetId, assetIds) : undefined);
  const latest = await ctx.db
    .selectDistinctOn([meterReadings.assetId])
    .from(meterReadings)
    .where(only)
    .orderBy(meterReadings.assetId, desc(meterReadings.readAt), desc(meterReadings.id));
  const since = new Date(ctx.now().getTime() - 60 * DAY_MS);
  const recent = await ctx.db
    .select()
    .from(meterReadings)
    .where(and(only, gte(meterReadings.readAt, since)));

  const byAsset = Map.groupBy(recent, (row) => row.assetId);
  return new Map(
    latest.map((row) => [
      row.assetId,
      {
        hours: row.hours,
        readOn: dayIn(ctx.config.PLANT_TZ, row.readAt),
        hoursPerDay: runningHoursPerDay((byAsset.get(row.assetId) ?? []) as Reading[], ctx.now()),
      },
    ]),
  );
}

/** For services by running hours that are due: the day a reading first reached that number, by plan. */
export async function hoursReachedOn(ctx: Context): Promise<Map<number, string>> {
  const rows = await ctx.db
    .select({ planId: plans.id, at: sql<string>`min(${meterReadings.readAt})::text` })
    .from(plans)
    .innerJoin(
      meterReadings,
      and(
        eq(meterReadings.assetId, plans.assetId),
        isNull(meterReadings.voidedBy),
        sql`${meterReadings.hours} >= greatest(${plans.lastDoneHours}, coalesce(${plans.skippedHours}, 0)) + ${plans.intervalHours}`,
      ),
    )
    .where(eq(plans.trigger, "meter"))
    .groupBy(plans.id);
  return new Map(rows.map((row) => [row.planId, dayIn(ctx.config.PLANT_TZ, new Date(row.at))]));
}

/**
 * Saves a reading after checking it against the last one: a meter only counts up, one hour per hour.
 * With `correction`, the last reading was a mistake: it stops counting and the new one is checked against the one before.
 */
export async function recordReading(ctx: Context, assetId: number, hours: number, userId: number, correction = false): Promise<void> {
  const [asset] = await ctx.db.select().from(assets).where(eq(assets.id, assetId)).for("update");
  if (!asset) throw notFound("The machine");
  if (!asset.hasMeter) throw conflict("This machine has no hour meter");

  const latest = () =>
    ctx.db
      .select()
      .from(meterReadings)
      .where(and(eq(meterReadings.assetId, assetId), isNull(meterReadings.voidedBy)))
      .orderBy(desc(meterReadings.readAt), desc(meterReadings.id))
      .limit(1);
  let [last] = await latest();
  if (correction) {
    if (!last) throw conflict("There is no reading to correct yet");
    await ctx.db.update(meterReadings).set({ voidedBy: userId }).where(eq(meterReadings.id, last.id));
    [last] = await latest();
  }
  const now = ctx.now();
  if (last) {
    const lastDay = dayIn(ctx.config.PLANT_TZ, last.readAt);
    if (hours < last.hours) {
      const message = `The meter cannot go down. It read ${last.hours} h on ${lastDay}`;
      throw new HttpError(422, message, { hours: message, meterHours: message });
    }
    const possible = last.hours + Math.ceil((now.getTime() - last.readAt.getTime()) / HOUR_MS) + 1;
    if (hours > possible) {
      const message = `Check the number. The meter read ${last.hours} h on ${lastDay}, so it can be at most ${possible} h now`;
      throw new HttpError(422, message, { hours: message, meterHours: message });
    }
  }
  await ctx.db.insert(meterReadings).values({ assetId, hours, readAt: now, userId });
}
