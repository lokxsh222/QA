/** Normalize Jira Cloud site URL for comparison (lowercase, no trailing slash). */
export function normalizeJiraSiteUrl(url: string | null | undefined): string {
  return (url ?? "").trim().replace(/\/$/, "").toLowerCase();
}

/** Legacy executions without jira_site_url are assumed to belong to this site (TPNP / test). */
export function defaultLegacyJiraSiteUrl(): string {
  return normalizeJiraSiteUrl(
    process.env.BA_DEFAULT_JIRA_SITE_URL ||
      process.env.BA_DEFAULT_JIRA_PROJECT_SITE ||
      "https://photontest.atlassian.net",
  );
}
