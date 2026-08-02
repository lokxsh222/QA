/**
 * Integration test: verify DB connection is reachable.
 * Run with: npx tsx tests/integration/test_db_connection.ts
 */
import "../../src/loadEnv";
import { getPool } from "../../src/core/db";

async function main() {
  const pool = getPool();
  if (!pool) {
    console.log("⚠️  DATABASE_URL not set — skipping DB connection test.");
    process.exit(0);
  }
  try {
    const client = await pool.connect();
    const res = await client.query("SELECT NOW() AS now");
    console.log(`✅ DB connection OK — server time: ${res.rows[0].now}`);
    client.release();
    process.exit(0);
  } catch (e: any) {
    console.error(`❌ DB connection failed: ${e.message}`);
    process.exit(1);
  }
}

main();
