import type { Config } from "./config.js";
import type { Db } from "./db/client.js";
import { dayIn } from "./domain/dates.js";

/** What every service needs. The clock is passed in so that tests can set the time. */
export interface Context {
  db: Db;
  config: Config;
  now: () => Date;
}

export const today = (ctx: Context): string => dayIn(ctx.config.PLANT_TZ, ctx.now());
