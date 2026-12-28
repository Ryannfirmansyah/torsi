import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { simulatePlant } from "../src/seed/simulate.js";
import { plantOverview } from "../src/services/overview.js";
import { freshDatabase } from "./helpers.js";

/**
 * The sample year doubles as a long test: hundreds of jobs go through the real
 * services, at different times of day, and the books must balance at the end.
 */
describe.each(["2026-12-28T18:00:00Z", "2026-07-15T03:30:00Z", "2028-03-01T10:00:00Z"])("a simulated year ending %s", (end) => {
  it("leaves consistent records", async () => {
    const database = await freshDatabase();
    const config = loadConfig({ NODE_ENV: "test" });
    await simulatePlant({ db: database.db, config }, new Date(end));

    const count = async (query: ReturnType<typeof sql>) =>
      ((await database.db.execute(query)) as unknown as { rows: { count: number }[] }).rows[0]!.count;

    expect(await count(sql`select count(*)::int as count from work_orders`)).toBeGreaterThan(200);
    // Stock equals the sum of its ledger.
    expect(
      await count(sql`select count(*)::int as count from parts p where p.stock <> (select sum(delta) from stock_movements m where m.part_id = p.id)`),
    ).toBe(0);
    // A machine is down exactly when an unfinished work order stops it.
    expect(
      await count(sql`select count(*)::int as count from assets a where (a.status = 'down') <> exists (
        select 1 from work_orders w where w.asset_id = a.id and w.stopped_at is not null and w.restored_at is null and w.status <> 'cancelled')`),
    ).toBe(0);
    // Nobody signed off their own work, and nothing happened in the future.
    expect(await count(sql`select count(*)::int as count from work_orders where verified_by = completed_by`)).toBe(0);
    expect(await count(sql`select count(*)::int as count from work_order_events where at > ${end}::timestamptz`)).toBe(0);
    // Meters only count up.
    expect(
      await count(sql`select count(*)::int as count from (
        select hours - lag(hours) over (partition by asset_id order by read_at, id) as step from meter_readings) s where step < 0`),
    ).toBe(0);

    const overview = await plantOverview({ db: database.db, config, now: () => new Date(end) });
    expect(overview.strips).toHaveLength(21);
    expect(overview.counts.down).toBeGreaterThanOrEqual(1);
    for (const strip of overview.strips) for (const stop of strip.stops) expect(stop.to).toBeGreaterThanOrEqual(stop.from);
    await database.close();
  }, 120_000);
});
