import { apiUrl } from '@/apiBase';

export interface JiraProjectRow {
  id?: string;
  key: string;
  name?: string;
  avatar_url?: string | null;
  archived?: boolean;
  project_type_key?: string | null;
  lead_display_name?: string | null;
}

export interface JiraEpicRow {
  key: string;
  summary: string;
}

export interface JiraStoryRow {
  key: string;
  id?: string;
  summary?: string;
  description?: string | null;
  epic_key?: string | null;
  status?: string | null;
  priority?: string | null;
  labels?: unknown[];
  assignee?: unknown;
  reporter?: unknown;
  created?: string | null;
  updated?: string | null;
  issue_type?: string | null;
  acceptance_criteria?: string | null;
}

async function jiraFetch(path: string, accessToken: string | null, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };
  const resp = await fetch(apiUrl(path), { ...init, headers });
  if (resp.status === 401) {
    try {
      window.localStorage.removeItem('jira_access_token');
    } catch {
      /* ignore */
    }
  }
  return resp;
}

export async function fetchJiraProjects(accessToken: string | null): Promise<{
  projects: JiraProjectRow[];
  jiraConfigured: boolean;
  jiraSiteUrl: string | null;
}> {
  const resp = await jiraFetch('/api/jira/projects', accessToken);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error((data as { detail?: string }).detail || 'Failed to load Jira projects');
  }
  const projects = Array.isArray((data as { projects?: unknown }).projects)
    ? ((data as { projects: JiraProjectRow[] }).projects as JiraProjectRow[])
    : [];
  const rawSite = (data as { jira_site_url?: unknown }).jira_site_url;
  const jiraSiteUrl =
    typeof rawSite === 'string' && rawSite.trim() ? rawSite.trim().replace(/\/$/, '') : null;
  return {
    projects,
    jiraConfigured: Boolean((data as { jira_configured?: boolean }).jira_configured),
    jiraSiteUrl,
  };
}

export interface JiraProjectIssueCounts {
  project_key: string;
  epic_total: number;
  story_total: number;
  open_bug_total: number;
  jira_configured: boolean;
}

export async function fetchJiraProjectIssueCounts(
  projectKey: string,
  accessToken: string | null
): Promise<JiraProjectIssueCounts> {
  const resp = await jiraFetch(
    `/api/jira/projects/${encodeURIComponent(projectKey)}/issue-counts`,
    accessToken
  );
  const data = (await resp.json().catch(() => ({}))) as JiraProjectIssueCounts & { detail?: string };
  if (!resp.ok) {
    throw new Error(typeof data.detail === 'string' ? data.detail : 'Failed to load project issue counts');
  }
  return {
    project_key: String(data.project_key || projectKey),
    epic_total: Number(data.epic_total) || 0,
    story_total: Number(data.story_total) || 0,
    open_bug_total: Number(data.open_bug_total) || 0,
    jira_configured: Boolean(data.jira_configured),
  };
}

export async function fetchJiraEpics(projectKey: string, accessToken: string | null): Promise<JiraEpicRow[]> {
  const resp = await jiraFetch(`/api/jira/projects/${encodeURIComponent(projectKey)}/epics`, accessToken);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error((data as { detail?: string }).detail || 'Failed to load epics');
  }
  const epics = (data as { epics?: { key: string; summary?: string }[] }).epics || [];
  return epics.map((e) => ({ key: e.key, summary: e.summary || e.key }));
}

export interface JiraActiveSprintRow {
  id: number;
  name: string;
  state?: string | null;
  board_id: number;
}

/** Prefer API `primary_board_id`, else first sprint row `board_id` (team-managed board URLs). */
export function pickJiraPrimaryBoardId(
  primaryBoardId: number | null,
  sprints: JiraActiveSprintRow[]
): number | null {
  if (typeof primaryBoardId === 'number' && Number.isFinite(primaryBoardId) && primaryBoardId > 0) {
    return Math.floor(primaryBoardId);
  }
  for (const s of sprints) {
    const b = Number(s.board_id);
    if (Number.isFinite(b) && b > 0) return Math.floor(b);
  }
  return null;
}

export async function fetchJiraActiveSprints(
  projectKey: string,
  accessToken: string | null
): Promise<{ sprints: JiraActiveSprintRow[]; jiraConfigured: boolean; primaryBoardId: number | null }> {
  const resp = await jiraFetch(
    `/api/jira/projects/${encodeURIComponent(projectKey)}/sprints/active`,
    accessToken
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error((data as { detail?: string }).detail || 'Failed to load active sprints');
  }
  const raw = (data as { sprints?: JiraActiveSprintRow[] }).sprints || [];
  const sprints = raw.map((s) => ({
    id: Number(s.id),
    name: String(s.name ?? ''),
    state: s.state ?? null,
    board_id: Number(s.board_id),
  }));
  const rawBoard = (data as { primary_board_id?: unknown }).primary_board_id;
  let primaryBoardId: number | null =
    typeof rawBoard === 'number' && Number.isFinite(rawBoard) && rawBoard > 0
      ? rawBoard
      : typeof rawBoard === 'string' && /^\d+$/.test(rawBoard.trim())
        ? Number(rawBoard.trim())
        : null;
  primaryBoardId = pickJiraPrimaryBoardId(primaryBoardId, sprints);
  return {
    sprints,
    jiraConfigured: Boolean((data as { jira_configured?: boolean }).jira_configured),
    primaryBoardId,
  };
}

export async function fetchJiraStories(
  epicKeys: string[],
  accessToken: string | null,
  options?: { status?: string; sprintId?: number | null }
): Promise<JiraStoryRow[]> {
  const body: Record<string, unknown> = { epic_keys: epicKeys };
  if (options?.status) body.status = options.status;
  if (options?.sprintId != null && Number.isFinite(options.sprintId)) {
    body.sprint_id = options.sprintId;
  }
  const resp = await jiraFetch('/api/jira/stories', accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error((data as { detail?: string }).detail || 'Failed to load stories');
  }
  const stories = (data as { stories?: JiraStoryRow[] }).stories || [];
  return stories;
}

export interface JiraLinkedBugRow {
  id: string;
  bug_key: string;
  story_key: string;
  test_case: string;
  severity: string;
  reason: string;
}

export async function fetchJiraLinkedBugs(
  storyKeys: string[],
  accessToken: string | null
): Promise<{ bugs: JiraLinkedBugRow[]; jiraConfigured: boolean }> {
  const resp = await jiraFetch('/api/jira/linked-bugs', accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ story_keys: storyKeys }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    bugs?: JiraLinkedBugRow[];
    jira_configured?: boolean;
    detail?: string;
  };
  if (!resp.ok) {
    throw new Error(typeof data.detail === 'string' ? data.detail : 'Failed to load linked bugs from Jira');
  }
  return {
    bugs: Array.isArray(data.bugs) ? data.bugs : [],
    jiraConfigured: Boolean(data.jira_configured),
  };
}

export async function fetchJiraIssue(issueKey: string, accessToken: string | null): Promise<Record<string, unknown>> {
  const resp = await jiraFetch(`/api/jira/issue/${encodeURIComponent(issueKey)}`, accessToken);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error((data as { detail?: string }).detail || 'Failed to load issue');
  }
  return data as Record<string, unknown>;
}

export async function postJiraIssueComment(
  issueKey: string,
  body: string,
  accessToken: string | null
): Promise<{ id: string | null; self: string | null }> {
  const resp = await jiraFetch(`/api/jira/issue/${encodeURIComponent(issueKey)}/comment`, accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const d = (data as { detail?: unknown }).detail;
    const msg =
      typeof d === 'string' ? d : d != null ? JSON.stringify(d) : 'Failed to post comment to Jira';
    throw new Error(msg);
  }
  return {
    id: (data as { id?: string | null }).id ?? null,
    self: (data as { self?: string | null }).self ?? null,
  };
}
