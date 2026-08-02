import { config } from "dotenv";
import { resolve } from "path";

function databaseHost(url: string | undefined): string | null {
  if (!url) return null;
  return url.match(/@([^/?]+)/)?.[1] ?? null;
}

/** Load `.env` before any module reads `process.env` (import this file first in entrypoints). */
const envPath = resolve(process.cwd(), ".env");
const priorDbHost = databaseHost(process.env.DATABASE_URL);
const result = config({ path: envPath, override: true, quiet: true });
const loadedDbHost = databaseHost(process.env.DATABASE_URL);

if (result.parsed && priorDbHost && loadedDbHost && priorDbHost !== loadedDbHost) {
  console.warn(
    `[env] .env overrides shell DATABASE_URL (${priorDbHost} → ${loadedDbHost}). ` +
      "Restart the server after editing .env.",
  );
}
