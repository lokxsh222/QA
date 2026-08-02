import "../src/loadEnv";
import pg from "pg";

async function main() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL not set");
  const c = new pg.Client({
    connectionString: url,
    ssl: url.includes("sslmode=disable") ? false : { rejectUnauthorized: false },
  });
  await c.connect();
  const total = await c.query("SELECT count(*)::int AS n FROM projects");
  const byOwner = await c.query(`
    SELECT coalesce(owner_user_id::text, 'NULL') AS owner, count(*)::int AS n
    FROM projects GROUP BY 1 ORDER BY n DESC`);
  const bySite = await c.query(`
    SELECT coalesce(nullif(trim(jira_site_url), ''), 'NULL') AS site, count(*)::int AS n
    FROM projects GROUP BY 1`);
  const byKey = await c.query(`
    SELECT coalesce(upper(coalesce(nullif(trim(jira_project_key), ''), jira_payload->>'projectKey')), 'NULL') AS k,
           count(*)::int AS n
    FROM projects GROUP BY 1 ORDER BY n DESC`);
  const tpnp = await c.query(`
    SELECT count(*)::int AS n FROM projects
    WHERE upper(coalesce(nullif(trim(jira_project_key), ''), jira_payload->>'projectKey', '')) = 'TPNP'`);
  console.log("total", total.rows[0]);
  console.log("byOwner", byOwner.rows);
  console.log("bySite", bySite.rows);
  console.log("byKey", byKey.rows);
  console.log("tpnp", tpnp.rows[0]);
  await c.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
