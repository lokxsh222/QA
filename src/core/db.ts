import "../loadEnv";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "@shared/schema";

function resolveDatabaseUrl(): string | undefined {
  const primary = process.env.DATABASE_URL?.trim();
  if (primary) return primary;
  const alt = process.env.POSTGRES_URL?.trim();
  if (alt) return alt;
  return undefined;
}

/** Safe host label for logs (no credentials). */
export function getDatabaseHost(): string | null {
  const conn = resolveDatabaseUrl();
  if (!conn) return null;
  const match = conn.match(/@([^/?]+)/);
  return match?.[1] ?? null;
}

export function isAzureDatabase(): boolean {
  const host = getDatabaseHost() ?? "";
  return /\.postgres\.database\.azure\.com/i.test(host);
}

export function isDatabaseUnreachableError(e: unknown): boolean {
  const err = e as NodeJS.ErrnoException & { code?: string };
  const msg = e instanceof Error ? e.message : String(e);
  const code = err.code;
  return (
    code === "ETIMEDOUT" ||
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "EHOSTUNREACH" ||
    code === "28000" ||
    code === "3D000" ||
    code === "42P01" ||
    /timeout/i.test(msg) ||
    /Connection terminated/i.test(msg) ||
    /connection.*closed/i.test(msg) ||
    /role .* does not exist/i.test(msg) ||
    /database .* does not exist/i.test(msg) ||
    /relation .* does not exist/i.test(msg)
  );
}

export function localDatabaseSetupHint(): string {
  return (
    "Local Postgres not ready. From BA-UI/phtnai-agentic-ai run: docker compose up -d && npm run db:push"
  );
}

export function databaseSchemaSetupHint(): string {
  return "Database tables missing. From BA-UI/phtnai-agentic-ai run: npm run db:push";
}

export function databaseUnreachableMessage(): string {
  const host = getDatabaseHost();
  if (isAzureDatabase()) {
    return (
      `Azure PostgreSQL (${host ?? "unknown"}) is unreachable from this network. ` +
      "Connect VPN, add your public IP to Azure Portal → phtnai-postgresdb-public-dev → " +
      "Networking → Firewall rules, then restart the app. " +
      "For local development, set DATABASE_URL in .env to 127.0.0.1 and restart."
    );
  }
  return (
    `Database unreachable (${host ?? "unknown"}). ` +
    `${localDatabaseSetupHint()} ` +
    "Check DATABASE_URL in .env matches your local Postgres credentials, then restart the app."
  );
}

/** TLS for Azure Database for PostgreSQL and other hosts that require encrypted connections. */
function sslOptionForUrl(connectionString: string): pg.PoolConfig["ssl"] {
  if (/sslmode=disable/i.test(connectionString)) {
    return undefined;
  }
  const needsTls =
    /\.postgres\.database\.azure\.com/i.test(connectionString) ||
    /sslmode=(require|verify-full|verify-ca)/i.test(connectionString);
  if (!needsTls) {
    return undefined;
  }
  return { rejectUnauthorized: false };
}

const conn = resolveDatabaseUrl();
let pool: pg.Pool | null = null;

if (conn) {
  const timeoutMs = Number(process.env.DATABASE_CONNECTION_TIMEOUT_MS ?? "15000");
  const safeTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 15000;
  const queryTimeoutMs = Number(process.env.DATABASE_QUERY_TIMEOUT_MS ?? "300000");
  const safeQueryTimeout =
    Number.isFinite(queryTimeoutMs) && queryTimeoutMs > 0 ? queryTimeoutMs : 300_000;
  pool = new pg.Pool({
    connectionString: conn,
    max: 20,
    ssl: sslOptionForUrl(conn),
    // How long to wait to acquire/create a connection from the pool.
    connectionTimeoutMillis: safeTimeout,
    // Azure Container Apps silently drops TCP connections idle for ~4 min (NAT timeout).
    // Recycle idle connections after 20s so stale sockets are never reused.
    idleTimeoutMillis: 20_000,
    // Hard cap on individual query execution time (pipeline + full project hydrate).
    // Scope creep sessions clone large baselines — 30s was causing "Query read timeout".
    query_timeout: safeQueryTimeout,
    // Allow pending pool.connect() calls to fail fast when DB is unreachable.
    allowExitOnIdle: false,
  });

  // Surface connection errors immediately instead of swallowing them.
  pool.on("error", (err) => {
    console.error("[db] Idle pool client error:", err.message);
  });

  // Ensure every connection uses UTC so timestamps are stored/read consistently.
  pool.on("connect", (client) => {
    client.query("SET timezone = 'UTC'").catch(() => {});
  });
}

/** Drizzle client when `DATABASE_URL` is set; otherwise null (FileStorage). */
export const db = pool ? drizzle(pool, { schema }) : null;

export function getPool(): pg.Pool | null {
  return pool;
}

/** Verify DB is reachable at startup; logs result without exposing secrets. */
export async function verifyDatabaseConnection(): Promise<boolean> {
  if (!pool) return false;
  try {
    const client = await pool.connect();
    try {
      await client.query("SELECT 1");
      return true;
    } finally {
      client.release();
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[db] Connection failed (${getDatabaseHost() ?? "unknown"}): ${msg}`);
    return false;
  }
}

/** True when Postgres is up but BA tables (users_table) were never created via db:push. */
export async function verifyDatabaseSchema(): Promise<boolean> {
  if (!pool) return false;
  try {
    const client = await pool.connect();
    try {
      const result = await client.query<{ exists: boolean }>(
        `SELECT EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'users_table'
        ) AS exists`,
      );
      return result.rows[0]?.exists === true;
    } finally {
      client.release();
    }
  } catch {
    return false;
  }
}
