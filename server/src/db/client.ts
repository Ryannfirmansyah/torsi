import { mkdir, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import pg from "pg";
import { migrationsDir } from "../lib/paths.js";
import * as schema from "./schema.js";

/** Either a connection or an open transaction, on either driver. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface Database {
  db: Db;
  close: () => Promise<void>;
}

/**
 * Torsi speaks PostgreSQL only. With a DATABASE_URL it uses that server; without one
 * it runs PGlite, which is PostgreSQL compiled to WebAssembly, inside this process.
 * That way the project starts with nothing to install, on the same SQL.
 */
export async function openDatabase(options: { url?: string; dataDir?: string }): Promise<Database> {
  if (options.url) {
    const pool = new pg.Pool({ connectionString: options.url, max: 10 });
    const db = drizzlePg(pool, { schema }) as unknown as Db;
    await migrate(db, (text) => pool.query(text).then(() => undefined));
    return { db, close: () => pool.end() };
  }

  if (options.dataDir) await mkdir(options.dataDir, { recursive: true });
  const client = await PGlite.create(options.dataDir ?? "memory://");
  const db = drizzlePglite(client, { schema }) as unknown as Db;
  await migrate(db, (text) => client.exec(text).then(() => undefined));
  return { db, close: () => client.close() };
}

/** Applies every file in migrations/ that this database has not seen, each in one transaction. */
async function migrate(db: Db, run: (text: string) => Promise<void>): Promise<void> {
  await run("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  const done = new Set((await db.select({ name: sql<string>`name` }).from(sql`schema_migrations`)).map((row) => row.name));
  const files = (await readdir(migrationsDir)).filter((name) => /^\d{4}_\w+\.sql$/.test(name)).sort();
  for (const name of files) {
    if (done.has(name)) continue;
    const text = await readFile(join(migrationsDir, name), "utf8");
    await run(`begin;\n${text}\ninsert into schema_migrations (name) values ('${name}');\ncommit;`);
  }
}
