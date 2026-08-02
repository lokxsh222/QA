/**
 * Adds code_workspace column for repo tree + blob snapshot metadata.
 * Usage: npm run db:apply-code-workspace
 */
import "../src/loadEnv";
import pg from "pg";

const STATEMENTS = [
  `ALTER TABLE projects
     ADD COLUMN IF NOT EXISTS code_workspace jsonb`,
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
  console.log("Connected. Applying code_workspace migration...\n");

  for (const sql of STATEMENTS) {
    try {
      await client.query(sql);
      console.log("✅ Added projects.code_workspace (jsonb) if missing");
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
