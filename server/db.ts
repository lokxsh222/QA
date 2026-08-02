import "./loadEnv";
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
