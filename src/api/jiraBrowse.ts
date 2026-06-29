import { apiUrl } from '@/apiBase';

const JIRA_CLOUD_ID_KEY = 'jira_cloud_id';

/** Call once after OAuth redirect — do not re-read URL on every API call. */
export function hydrateJiraCloudIdFromUrl(): void {
  if (typeof window === 'undefined') return;
  const fromUrl = new URLSearchParams(window.location.search).get('cloud_id');
  if (fromUrl?.trim()) {
    window.localStorage.setItem(JIRA_CLOUD_ID_KEY, fromUrl.trim());
  }
}

export function readJiraCloudId(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(JIRA_CLOUD_ID_KEY);
}

export function writeJiraCloudId(cloudId: string | null): void {
  if (typeof window === 'undefined') return;
  if (cloudId?.trim()) window.localStorage.setItem(JIRA_CLOUD_ID_KEY, cloudId.trim());
  else window.localStorage.removeItem(JIRA_CLOUD_ID_KEY);
}

function withCloudIdQuery(path: string, cloudId: string | null | undefined): string {
  const id = cloudId?.trim();
  if (!id) return path;
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}cloud_id=${encodeURIComponent(id)}`;
}

export interface JiraSiteRow {
  cloud_id: string;
  url: string;
  name: string;
}

/** Human-readable Jira Cloud site label (full URL, e.g. https://photon.atlassian.net). */
export function formatJiraSiteLabel(site: Pick<JiraSiteRow, 'url' | 'name'>): string {
  const raw = (site.url || site.name || '').trim().replace(/\/$/, '');
  if (!raw) return site.name || 'Jira site';
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
  return `https://${raw}`;
}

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

async function jiraFetch(
  path: string,
  accessToken: string | null,
  init: RequestInit = {},
  cloudIdOverride?: string | null,
): Promise<Response> {
  const cloudId = (cloudIdOverride ?? readJiraCloudId())?.trim() || null;
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };
  if (cloudId) headers['X-Jira-Cloud-Id'] = cloudId;
  const resp = await fetch(apiUrl(withCloudIdQuery(path, cloudId)), { ...init, headers });
  if (resp.status === 401) {
    try {
      window.localStorage.removeItem('jira_access_token');
    } catch {
      /* ignore */
    }
  }
  return resp;
}

export async function fetchJiraSites(accessToken: string | null): Promise<{
  sites: JiraSiteRow[];
  activeCloudId: string;
}> {
  const resp = await jiraFetch('/api/jira/sites', accessToken);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error((data as { detail?: string }).detail || 'Failed to load Jira sites');
  }
  const sites = Array.isArray((data as { sites?: unknown }).sites)
    ? ((data as { sites: JiraSiteRow[] }).sites as JiraSiteRow[])
    : [];
  const activeCloudId = String((data as { active_cloud_id?: string }).active_cloud_id || '');
  return { sites, activeCloudId };
}

export async function fetchJiraProjects(
  accessToken: string | null,
  cloudId?: string | null,
): Promise<{
  projects: JiraProjectRow[];
  jiraConfigured: boolean;
}> {
  const resp = await jiraFetch('/api/jira/projects', accessToken, {}, cloudId);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error((data as { detail?: string }).detail || 'Failed to load Jira projects');
  }
  const projects = Array.isArray((data as { projects?: unknown }).projects)
    ? ((data as { projects: JiraProjectRow[] }).projects as JiraProjectRow[])
    : [];
  return {
    projects,
    jiraConfigured: Boolean((data as { jira_configured?: boolean }).jira_configured),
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

export async function fetchJiraActiveSprints(
  projectKey: string,
  accessToken: string | null
): Promise<{ sprints: JiraActiveSprintRow[]; jiraConfigured: boolean }> {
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
  return {
    sprints,
    jiraConfigured: Boolean((data as { jira_configured?: boolean }).jira_configured),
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
