/**
 * One-time backfill: stamp jira_project_key and jira_site_url on existing BA executions.
 *
 * 1. Copy projectKey from jira_payload when present.
 * 2. Set remaining rows to BA_DEFAULT_JIRA_PROJECT_KEY (default TPNP).
 * 3. Set jira_site_url on legacy TPNP rows to BA_DEFAULT_JIRA_SITE_URL (default photontest).
 *
 * Usage (after npm run db:push):
 *   npx tsx scripts/backfill-jira-project-key.ts
 */
import "../src/loadEnv";
import { sql } from "drizzle-orm";
import { db } from "../src/core/db";
import { defaultLegacyJiraSiteUrl } from "../src/core/jiraSite";

const DEFAULT_KEY = (process.env.BA_DEFAULT_JIRA_PROJECT_KEY || "TPNP").trim().toUpperCase();
const DEFAULT_SITE = defaultLegacyJiraSiteUrl();

async function main(): Promise<void> {
  if (!db) {
    console.error("DATABASE_URL is not configured.");
    process.exit(1);
  }

  const fromPayload = await db.execute(sql`
    UPDATE projects
    SET jira_project_key = upper(trim(jira_payload->>'projectKey'))
    WHERE jira_project_key IS NULL
      AND jira_payload->>'projectKey' IS NOT NULL
      AND trim(jira_payload->>'projectKey') <> ''
  `);
  console.info("[backfill] copied from jira_payload:", fromPayload.rowCount ?? 0, "row(s)");

  const defaulted = await db.execute(sql`
    UPDATE projects
    SET jira_project_key = ${DEFAULT_KEY}
    WHERE jira_project_key IS NULL
  `);
  console.info("[backfill] set default", DEFAULT_KEY + ":", defaulted.rowCount ?? 0, "row(s)");

  const siteFromPayload = await db.execute(sql`
    UPDATE projects
    SET jira_site_url = lower(trim(regexp_replace(jira_payload->>'projectUrl', '/browse/.*$', '')))
    WHERE (jira_site_url IS NULL OR trim(jira_site_url) = '')
      AND jira_payload->>'projectUrl' IS NOT NULL
      AND trim(jira_payload->>'projectUrl') <> ''
  `);
  console.info("[backfill] copied site from jira_payload:", siteFromPayload.rowCount ?? 0, "row(s)");

  const siteDefaulted = await db.execute(sql`
    UPDATE projects
    SET jira_site_url = ${DEFAULT_SITE}
    WHERE (jira_site_url IS NULL OR trim(jira_site_url) = '')
      AND upper(coalesce(jira_project_key, '')) = ${DEFAULT_KEY}
  `);
  console.info("[backfill] set default site", DEFAULT_SITE + ":", siteDefaulted.rowCount ?? 0, "row(s)");

  const countResult = await db.execute(sql`
    SELECT count(*)::text AS count FROM projects WHERE jira_project_key IS NOT NULL
  `);
  const count =
    (countResult as { rows?: { count: string }[] }).rows?.[0]?.count ?? "unknown";
  console.info("[backfill] done —", count, "execution(s) now have jira_project_key");
}

main().catch((e) => {
  console.error("[backfill] failed:", e);
  process.exit(1);
});
