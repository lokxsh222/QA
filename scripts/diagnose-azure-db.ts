/**
 * One-off Azure Postgres connectivity diagnostic (reads DATABASE_URL from .env).
 * Usage: npx tsx scripts/diagnose-azure-db.ts
 */
import "../src/loadEnv";
import pg from "pg";

const LOG = "/Users/monisha.ramakrishna/Documents/BA Agent/.cursor/debug-beed09.log";

function debugLog(hypothesisId: string, message: string, data: Record<string, unknown>) {
  const line = JSON.stringify({
    sessionId: "beed09",
    hypothesisId,
    location: "scripts/diagnose-azure-db.ts",
    message,
    data,
    timestamp: Date.now(),
    runId: "azure-diagnose",
  });
  // #region agent log
  fetch("http://127.0.0.1:7821/ingest/fd47abfd-fc23-40db-8644-5edafaadead0", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "beed09" },
    body: line,
  }).catch(() => {});
  // #endregion
}

async function tryConnect(label: string, connectionString: string, hypothesisId: string) {
  const client = new pg.Client({
    connectionString,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 12000,
  });
  const started = Date.now();
  try {
    await client.connect();
    const r = await client.query("SELECT current_database() AS db, current_user AS usr");
    await client.end();
    debugLog(hypothesisId, "connect_ok", { label, ms: Date.now() - started, ...r.rows[0] });
    console.log(`✅ ${label}: connected as ${r.rows[0].usr} db=${r.rows[0].db} (${Date.now() - started}ms)`);
    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    debugLog(hypothesisId, "connect_fail", { label, ms: Date.now() - started, error: msg });
    console.log(`❌ ${label}: ${msg} (${Date.now() - started}ms)`);
    try {
      await client.end();
    } catch {
      /* ignore */
    }
    return false;
  }
}

const base = process.env.DATABASE_URL?.trim();
if (!base) {
  console.error("DATABASE_URL not set in .env");
  process.exit(1);
}

const hostMatch = base.match(/@([^/]+)\//);
const host = hostMatch?.[1] ?? "";
const serverName = host.split(".")[0] ?? "phtnai-postgresdb-public-dev";

debugLog("H1", "diagnose_start", {
  publicIpHint: "136.226.253.83",
  host,
  serverName,
  hasAtInUser: /\/[^/@]+@[^/@]+:/.test(base),
});

const variants: { label: string; url: string; hypothesisId: string }[] = [
  { label: "env DATABASE_URL as-is", url: base, hypothesisId: "H1" },
  {
    label: "Azure username@server format",
    url: base.replace(
      /postgresql:\/\/([^:]+):([^@]+)@/,
      `postgresql://postgres_admin%40${serverName}:$2@`,
    ),
    hypothesisId: "H2",
  },
  {
    label: "uselibpqcompat sslmode",
    url: base.includes("?")
      ? `${base}&uselibpqcompat=true`
      : `${base}?uselibpqcompat=true`,
    hypothesisId: "H3",
  },
];

(async () => {
  console.log(`Testing Azure host: ${host}\n`);
  for (const v of variants) {
    const ok = await tryConnect(v.label, v.url, v.hypothesisId);
    if (ok) process.exit(0);
  }
  console.log("\nAll variants failed — likely Azure firewall/VPN (add IP 136.226.253.83).");
  process.exit(1);
})();
