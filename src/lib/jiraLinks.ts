/** Jira Cloud issue / epic / story page: `{site}/browse/{KEY}`. */
export function jiraIssueBrowseUrl(siteBase: string, issueKey: string): string {
  const site = siteBase.trim().replace(/\/$/, '');
  const key = issueKey.trim();
  return `${site}/browse/${encodeURIComponent(key)}`;
}

/** Parse standard Jira issue key `PROJ-123` → project key `PROJ`. */
export function projectKeyFromIssueKey(issueKey: string): string | null {
  const s = issueKey.trim();
  const i = s.lastIndexOf('-');
  if (i <= 0) return null;
  if (!/^\d+$/.test(s.slice(i + 1))) return null;
  const prefix = s.slice(0, i).trim();
  return prefix || null;
}

/**
 * True if `s` looks like a Jira project key (e.g. `QA`, `PHTNAI13456`), not a workspace session id / UUID.
 * Prevents treating `/workflow/{sessionId}` resume values as Jira `projectKeyOrId`.
 */
export function looksLikeJiraProjectKey(s: string): boolean {
  const t = s.trim();
  if (!t || t === '_none') return false;
  if (t.length > 32) return false;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) return false;
  if (/^sess-/i.test(t)) return false;
  return /^[A-Za-z][A-Za-z0-9_]*$/.test(t);
}

/** Jira Software board URL for a project (Jira Cloud). */
export function jiraSoftwareProjectBoardUrl(
  siteBase: string,
  projectKey: string,
  boardId?: number | null
): string {
  const site = siteBase.trim().replace(/\/$/, '');
  const key = projectKey.trim();
  if (typeof boardId === 'number' && Number.isFinite(boardId) && boardId > 0) {
    return `${site}/jira/software/c/projects/${encodeURIComponent(key)}/boards/${Math.floor(boardId)}`;
  }
  // `/jira/software/projects/{key}` often 404s on team-managed; issue navigator works without Agile board id.
  return `${site}/issues/?jql=${encodeURIComponent(`project = ${key} ORDER BY created DESC`)}`;
}
