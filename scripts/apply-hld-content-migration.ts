/**
 * Adds hld_content column for PRD/HLD split without interactive db:push.
 * Usage: npx tsx scripts/apply-hld-content-migration.ts
 */
import "../src/loadEnv";
import pg from "pg";

const STATEMENTS = [
  `ALTER TABLE projects
     ADD COLUMN IF NOT EXISTS hld_content jsonb`,
];

async function main() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error("DATABASE_URL not set in .env");
    process.exit(1);
  }

  const client = new pg.Client({
    connectionString: url,
    ssl: url.includes("sslmode=disable") ? false : { rejectUnauthorized: false },
  });

  await client.connect();
  console.log("Connected. Applying hld_content migration...\n");

  for (const sql of STATEMENTS) {
    try {
      await client.query(sql);
      console.log("✅ Added projects.hld_content (jsonb) if missing");
    } catch (e) {
      console.error("Migration failed:", e instanceof Error ? e.message : e);
      process.exit(1);
    }
  }

  await client.end();
  console.log("\nDone.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
