import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The server package's folder, whether the code runs from src/ or from the bundle in dist/. */
export const serverRoot = (() => {
  let folder = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(folder, "migrations"))) {
    const parent = dirname(folder);
    if (parent === folder) throw new Error("Could not find the server folder that holds migrations/");
    folder = parent;
  }
  return folder;
})();

export const migrationsDir = join(serverRoot, "migrations");
export const webDist = join(serverRoot, "..", "web", "dist");
