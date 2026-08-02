/**
 * Adds Jira auth columns to Azure/local Postgres without dropping existing data.
 * Usage: npm run db:apply-jira-auth
 */
import "../src/loadEnv";
import pg from "pg";

const STATEMENTS = [
  `ALTER TABLE users_table
     ADD COLUMN IF NOT EXISTS auth_provider text NOT NULL DEFAULT 'local'`,
  `ALTER TABLE users_table
     ADD COLUMN IF NOT EXISTS jira_account_id text`,
  `CREATE UNIQUE INDEX IF NOT EXISTS users_table_jira_account_id_unique
     ON users_table (jira_account_id)
     WHERE jira_account_id IS NOT NULL`,
  `ALTER TABLE users_table
     ALTER COLUMN password_hash DROP NOT NULL`,
  `ALTER TABLE projects
     ADD COLUMN IF NOT EXISTS owner_user_id uuid`,
  `ALTER TABLE projects
     ADD COLUMN IF NOT EXISTS jira_project_key text`,
  `ALTER TABLE projects
     ADD COLUMN IF NOT EXISTS jira_site_url text`,
  `ALTER TABLE jira_auth_settings_table
     ADD COLUMN IF NOT EXISTS auth_type text DEFAULT 'api_token'`,
  `ALTER TABLE jira_auth_settings_table
     ADD COLUMN IF NOT EXISTS jira_cloud_id text`,
  `ALTER TABLE jira_auth_settings_table
     ADD COLUMN IF NOT EXISTS oauth_access_token_enc text`,
  `ALTER TABLE jira_auth_settings_table
     ADD COLUMN IF NOT EXISTS oauth_refresh_token_enc text`,
  `ALTER TABLE jira_auth_settings_table
     ADD COLUMN IF NOT EXISTS oauth_expires_at timestamptz`,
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
  console.log("Connected. Applying safe Jira auth migration...\n");

  for (const sql of STATEMENTS) {
    const label = sql.trim().split("\n")[0].slice(0, 72);
    try {
      await client.query(sql);
      console.log(`✅ ${label}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/already exists/i.test(msg)) {
        console.log(`⏭️  ${label} (already exists)`);
      } else {
        console.error(`❌ ${label}\n   ${msg}`);
        await client.end();
        process.exit(1);
      }
    }
  }

  const check = await client.query(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_name = 'users_table'
      AND column_name IN ('auth_provider', 'jira_account_id')
    ORDER BY column_name
  `);
  console.log("\nusers_table columns present:", check.rows.map((r) => r.column_name).join(", ") || "(none)");
  await client.end();
  console.log("\nDone. Restart npm run dev and sign in with Jira again.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
