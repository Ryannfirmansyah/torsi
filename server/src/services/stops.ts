import { and, gte, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import type { Context } from "../context.js";
import { workOrders, type AssetRow, type WorkOrderRow } from "../db/schema.js";
import { startOfDay } from "../domain/dates.js";
import type { Window } from "../domain/reliability.js";

export type StopOrder = WorkOrderRow & { stoppedAt: Date };

/** Every breakdown that touches the window. A cancelled report was not a real breakdown. */
export async function stopsInWindow(ctx: Context, window: Window): Promise<Map<number, StopOrder[]>> {
  const rows = await ctx.db
    .select()
    .from(workOrders)
    .where(
      and(
        isNotNull(workOrders.stoppedAt),
        ne(workOrders.status, "cancelled"),
        lt(workOrders.stoppedAt, window.to),
        or(isNull(workOrders.restoredAt), gte(workOrders.restoredAt, window.from)),
      ),
    );
  return Map.groupBy(rows as StopOrder[], (row) => row.assetId);
}

/** A machine is measured from the day it was installed until the moment it was retired. */
export function windowFor(ctx: Context, asset: Pick<AssetRow, "installedOn" | "retiredAt">, window: Window): Window {
  const installed = startOfDay(asset.installedOn, ctx.config.PLANT_TZ);
  const to = asset.retiredAt && asset.retiredAt < window.to ? asset.retiredAt : window.to;
  const from = installed > window.from ? installed : window.from;
  return { from: from < to ? from : to, to };
}
