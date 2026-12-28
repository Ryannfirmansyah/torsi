import { existsSync } from "node:fs";
import { join } from "node:path";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import type { Context } from "./context.js";
import { openDatabase } from "./db/client.js";
import { HOUR_MS } from "./domain/dates.js";
import { serverRoot } from "./lib/paths.js";
import { raiseDueWorkOrders } from "./services/plans.js";
import { createFirstAdmin } from "./services/users.js";

if (existsSync(join(serverRoot, ".env"))) process.loadEnvFile(join(serverRoot, ".env"));
const config = loadConfig();
const { db, close } = await openDatabase({ url: config.DATABASE_URL, dataDir: config.DATA_DIR });
const ctx: Context = { db, config, now: () => new Date() };
const canSignIn = await createFirstAdmin(ctx);
const app = await buildApp(ctx);

/** Looks for services that have come close to due, now and then every hour. */
async function raise(): Promise<void> {
  try {
    const raised = await raiseDueWorkOrders(ctx);
    if (raised.length > 0) app.log.info({ raised: raised.length }, "raised planned work orders");
  } catch (error) {
    app.log.error(error, "could not raise planned work orders");
  }
}
await raise();
const timer = setInterval(raise, HOUR_MS);

await app.listen({ host: config.HOST, port: config.PORT });
console.log(`Torsi API on http://${config.HOST}:${config.PORT}, database: ${config.DATABASE_URL ? "PostgreSQL" : "PGlite"}`);
if (!canSignIn) {
  console.log("Nobody can sign in yet. Run `npm run seed` for a sample plant, or set ADMIN_EMAIL and ADMIN_PASSWORD in server/.env.");
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    clearInterval(timer);
    await app.close();
    await close();
    process.exit(0);
  });
}
