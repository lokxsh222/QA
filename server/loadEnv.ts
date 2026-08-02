import { config } from "dotenv";
import { resolve } from "path";

/** Load `.env` before any module reads `process.env` (import this file first in entrypoints). */
config({ path: resolve(process.cwd(), ".env"), override: true, quiet: true });
