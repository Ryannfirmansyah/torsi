import { join } from "node:path";
import { z } from "zod";
import { serverRoot } from "./lib/paths.js";

const flag = z.enum(["true", "false"]).transform((value) => value === "true");

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

const env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  /** A PostgreSQL connection string. Leave it out to use the built-in PGlite database. */
  DATABASE_URL: z.string().optional(),
  DATA_DIR: z.string().default(join(serverRoot, "data", "pglite")),
  /** The plant's time zone decides which calendar day "today" is. */
  PLANT_TZ: z.string().refine(isTimeZone, "Use a name such as Asia/Makassar").default("Asia/Makassar"),
  /** The address people open in the browser. QR labels point here. */
  PUBLIC_URL: z
    .url()
    .transform((value) => value.replace(/\/+$/, ""))
    .optional(),
  /** Lists the sample accounts on the sign-in page. On by default, except in production. */
  DEMO: flag.optional(),
  /** Creates the first administrator when the database has no accounts yet. */
  ADMIN_EMAIL: z.email().optional(),
  ADMIN_PASSWORD: z.string().min(10).optional(),
  /** Set to true when the app is served over HTTPS. */
  COOKIE_SECURE: flag.default(false),
  /** Set to true behind a reverse proxy, so that limits count each visitor and not the proxy. */
  TRUST_PROXY: flag.default(false),
});

export type Config = z.infer<typeof env> & { DEMO: boolean };

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const parsed = env.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`);
  }
  return { ...parsed.data, DEMO: parsed.data.DEMO ?? parsed.data.NODE_ENV !== "production" };
}
