import { existsSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db/client.js";
import { users } from "../db/schema.js";
import { serverRoot } from "../lib/paths.js";
import { DEMO_DOMAIN, DEMO_PASSWORD, people } from "./people.js";
import { simulatePlant } from "./simulate.js";

if (existsSync(join(serverRoot, ".env"))) process.loadEnvFile(join(serverRoot, ".env"));
const config = loadConfig();
if (config.NODE_ENV === "production" && !config.DEMO) {
  console.error("The sample accounts have a public password, so they do not belong in production. Set DEMO=true if this is a demonstration.");
  process.exit(1);
}
const { db, close } = await openDatabase({ url: config.DATABASE_URL, dataDir: config.DATA_DIR });

try {
  const [existing] = await db.select({ id: users.id }).from(users).limit(1);
  if (existing && !process.argv.includes("--reset")) {
    console.error("This database already has data. To erase it and start again, run: npm run seed -- --reset");
    process.exitCode = 1;
  } else {
    if (existing) {
      await db.execute(sql`truncate users, sessions, areas, assets, meter_readings, plans, work_orders,
        work_order_tasks, work_order_events, parts, stock_movements restart identity cascade`);
    }
    console.log("Running the sample plant through a year…");
    await simulatePlant({ db, config }, new Date(), console.log);
    console.log(`\nSample accounts (password: ${DEMO_PASSWORD})`);
    for (const person of people) console.log(`  ${`${person.key}@${DEMO_DOMAIN}`.padEnd(26)} ${person.role}`);
  }
} finally {
  await close();
}
