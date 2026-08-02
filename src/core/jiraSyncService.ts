import type { Request } from "express";
import { and, desc, eq, or, sql } from "drizzle-orm";
import type { Epic, JiraIdMaps, JiraPayload, Project, UserStory } from "@shared/schema";
import { projects, jiraAuthSettingsTable } from "@shared/schema";
import { db } from "./db";
import { getJiraRemoteAuth, type JiraRemoteAuth } from "./jiraCredentialAuth";
import { accessTokenFromRequest, jiraRemoteAuthFromAccessToken } from "./jiraBearerAuth";
import { fetchAccessibleResources, pickJiraCloudResource } from "./jiraOAuth";
import { outboundFetch } from "./outboundFetch";
import { storage } from "./storage";
import { defaultLegacyJiraSiteUrl, normalizeJiraSiteUrl } from "./jiraSite";
import { parseJiraDescriptionForUsqa, splitAcceptanceCriteria, type UsqaJiraStoryRow } from "./usqaJiraExcel";

type JiraIssueFields = {
  summary?: string;
  description?: unknown;
  issuetype?: { name?: string; subtask?: boolean };
  parent?: { key?: string; fields?: { summary?: string } };
  status?: { name?: string };
  updated?: string;
};

export type JiraIssueKeySnapshot = {
  jira_key: string;
  summary: string;
  description?: string;
  status?: string;
  updated?: string;
  issuetype?: string;
};

type JiraSearchIssue = {
  key: string;
  fields: JiraIssueFields;
};

function extractPlainDescription(desc: unknown): string {
  if (!desc) return "";
  if (typeof desc === "string") return desc.trim();
  if (typeof desc !== "object" || desc === null) return String(desc).trim();

  if ("content" in desc) {
    try {
      const walk = (node: any): string => {
        if (!node) return "";
        if (node.type === "text") return node.text ?? "";

        const inner = Array.isArray(node.content)
          ? node.content.map((child: any) => walk(child)).join("")
          : "";

        switch (node.type) {
          case "paragraph":
          case "heading":
            return `${inner}\n`;
          case "bulletList":
          case "orderedList":
            return `\n${inner}`;
          case "listItem": {
            const text = inner.trim();
            return text ? `- ${text}\n` : "";
          }
          case "hardBreak":
            return "\n";
          case "rule":
            return "\n---\n";
          case "codeBlock":
            return `\n${inner}\n`;
          case "doc":
          case "document":
            return inner;
          default:
            return inner;
        }
      };

      return walk(desc).replace(/\n{3,}/g, "\n\n").trim();
    } catch {
      return "";
    }
  }

  return String(desc).trim();
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function jiraAuthHeaders(auth: JiraRemoteAuth): Record<string, string> {
  if (auth.kind === "oauth") {
    return { Authorization: `Bearer ${auth.accessToken}`, Accept: "application/json" };
  }
  const token = Buffer.from(`${auth.email}:${auth.apiToken}`).toString("base64");
  return { Authorization: `Basic ${token}`, Accept: "application/json" };
}

function jiraApiBase(auth: JiraRemoteAuth): string {
  if (auth.kind === "oauth") {
    return `https://api.atlassian.com/ex/jira/${auth.cloudId}/rest/api/3`;
  }
  return `${auth.jiraBaseUrl.replace(/\/$/, "")}/rest/api/3`;
}

async function jiraGet<T>(
  auth: JiraRemoteAuth,
  path: string,
  query?: Record<string, string>,
): Promise<T> {
  const url = new URL(`${jiraApiBase(auth)}${path}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  }
  const res = await outboundFetch(url.toString(), { headers: jiraAuthHeaders(auth) });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Jira API ${path} failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

async function jiraPost<T>(auth: JiraRemoteAuth, path: string, body: unknown): Promise<T> {
  const res = await outboundFetch(`${jiraApiBase(auth)}${path}`, {
    method: "POST",
    headers: { ...jiraAuthHeaders(auth), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Jira API POST ${path} failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

const JIRA_SEARCH_FIELDS = ["summary", "issuetype", "parent", "description", "status"];

async function searchJiraIssuesByJql(
  auth: JiraRemoteAuth,
  jql: string,
  maxResults = 500,
): Promise<JiraSearchIssue[]> {
  const issues: JiraSearchIssue[] = [];
  let nextPageToken: string | undefined;

  while (issues.length < maxResults) {
    const pageSize = Math.min(100, maxResults - issues.length);
    const data = await jiraPost<{
      issues?: JiraSearchIssue[];
      nextPageToken?: string;
    }>(auth, "/search/jql", {
      jql,
      maxResults: pageSize,
      fields: JIRA_SEARCH_FIELDS,
      ...(nextPageToken ? { nextPageToken } : {}),
    });

    issues.push(...(data.issues ?? []));
    if (!data.nextPageToken || (data.issues?.length ?? 0) === 0) break;
    nextPageToken = data.nextPageToken;
  }

  return issues;
}

async function countJiraIssuesByJql(auth: JiraRemoteAuth, jql: string): Promise<number> {
  const data = await jiraPost<{ count?: number }>(auth, "/search/approximate-count", {
    jql,
  });
  return data.count ?? 0;
}

export async function resolveJiraAuthForRequest(
  req: Request,
  userId?: string,
  options?: { preferredSiteUrl?: string },
): Promise<JiraRemoteAuth> {
  const cloudIdQuery =
    typeof req.query.cloudId === "string" ? req.query.cloudId.trim() : undefined;
  const preferredSiteUrl = options?.preferredSiteUrl?.trim().replace(/\/$/, "") || undefined;
  const bearer = accessTokenFromRequest(req);
  if (bearer) {
    return jiraRemoteAuthFromAccessToken(bearer, {
      preferredCloudId: cloudIdQuery,
      preferredSiteUrl,
      userId,
    });
  }
  if (!userId) {
    throw new Error("Jira is not connected. Sign in with your Atlassian account first.");
  }
  const auth = await getJiraRemoteAuth(userId);
  if (!auth) {
    throw new Error("Jira is not connected. Sign in with your Atlassian account first.");
  }
  if (auth.kind === "oauth" && preferredSiteUrl) {
    return jiraRemoteAuthFromAccessToken(auth.accessToken, {
      preferredCloudId: auth.cloudId,
      preferredSiteUrl,
      userId,
    });
  }
  return auth;
}

/**
 * Scope creep / deploy-safe Jira auth: server-stored OAuth (refreshable) before browser Bearer.
 * Matches how jira-push should behave when sessionStorage token is stale or from another origin.
 */
export async function resolveJiraAuthPreferringStoredUser(
  req: Request,
  userId?: string,
  options?: { preferredSiteUrl?: string },
): Promise<JiraRemoteAuth> {
  const preferredSiteUrl = options?.preferredSiteUrl?.trim().replace(/\/$/, "") || undefined;

  if (userId) {
    const stored = await getJiraRemoteAuth(userId);
    if (stored) {
      if (stored.kind === "oauth") {
        return jiraRemoteAuthFromAccessToken(stored.accessToken, {
          preferredCloudId: stored.cloudId,
          preferredSiteUrl,
          userId,
        });
      }
      return stored;
    }
  }

  return resolveJiraAuthForRequest(req, userId, { preferredSiteUrl });
}

type JiraIssueApiResponse = {
  key?: string;
  fields?: {
    summary?: string;
    description?: unknown;
    status?: { name?: string };
    updated?: string;
    issuetype?: { name?: string };
  };
};

function jiraIssueKeySnapshotFromApi(issue: JiraIssueApiResponse): JiraIssueKeySnapshot | null {
  if (!issue.key?.trim()) return null;
  return {
    jira_key: issue.key,
    summary: issue.fields?.summary ?? "",
    description: extractPlainDescription(issue.fields?.description),
    status: issue.fields?.status?.name,
    updated: issue.fields?.updated,
    issuetype: issue.fields?.issuetype?.name,
  };
}

async function fetchJiraIssueByKeyWithAuth(
  auth: JiraRemoteAuth,
  jiraKey: string,
): Promise<JiraIssueKeySnapshot | null> {
  try {
    const issue = await jiraGet<JiraIssueApiResponse>(auth, `/issue/${encodeURIComponent(jiraKey)}`, {
      fields: JIRA_SEARCH_FIELDS.join(","),
    });
    return jiraIssueKeySnapshotFromApi(issue);
  } catch {
    return null;
  }
}

/** Fetch specific Jira issues by key (scope creep / mapped jiraIdMaps). */
export async function fetchJiraIssuesByKeysWithAuth(
  auth: JiraRemoteAuth,
  jiraKeys: string[],
): Promise<JiraIssueKeySnapshot[]> {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of jiraKeys) {
    const key = raw.trim().toUpperCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    normalized.push(key);
  }
  if (!normalized.length) return [];

  const all: JiraIssueKeySnapshot[] = [];
  const foundKeys = new Set<string>();

  for (const batch of chunkArray(normalized, 50)) {
    const keysJql = batch.map((k) => `"${k}"`).join(", ");
    const jql = `key in (${keysJql})`;
    const issues = await searchJiraIssuesByJql(auth, jql, batch.length);
    for (const issue of issues) {
      const snapshot = jiraIssueKeySnapshotFromApi(issue);
      if (!snapshot) continue;
      const key = snapshot.jira_key.trim().toUpperCase();
      if (foundKeys.has(key)) continue;
      foundKeys.add(key);
      all.push(snapshot);
    }
  }

  if (all.length < normalized.length) {
    const missing = normalized.filter((key) => !foundKeys.has(key));
    for (const batch of chunkArray(missing, 10)) {
      const rows = await Promise.all(batch.map((key) => fetchJiraIssueByKeyWithAuth(auth, key)));
      for (const snapshot of rows) {
        if (!snapshot) continue;
        const key = snapshot.jira_key.trim().toUpperCase();
        if (foundKeys.has(key)) continue;
        foundKeys.add(key);
        all.push(snapshot);
      }
    }
  }

  return all;
}

/**
 * Fetch mapped issue keys, trying the project's Jira site first then other OAuth sites.
 * Fixes deploy when the user's default Atlassian site differs from the project's publish site.
 */
export async function fetchJiraIssuesByKeysResolvingSite(
  auth: JiraRemoteAuth,
  jiraKeys: string[],
  options?: { preferredSiteUrl?: string },
): Promise<JiraIssueKeySnapshot[]> {
  const primary = await fetchJiraIssuesByKeysWithAuth(auth, jiraKeys);
  if (primary.length > 0 || auth.kind !== "oauth") {
    return primary;
  }

  const resources = await fetchAccessibleResources(auth.accessToken);
  if (!resources.length) return primary;

  const preferred = options?.preferredSiteUrl?.trim().replace(/\/$/, "").toLowerCase();
  const tried = new Set<string>([auth.cloudId]);

  const ordered = [...resources].sort((a, b) => {
    const score = (r: (typeof resources)[number]) => {
      const url = r.url?.replace(/\/$/, "").toLowerCase() ?? "";
      if (preferred && url === preferred) return 0;
      if (preferred) {
        try {
          if (new URL(url).hostname === new URL(preferred).hostname) return 1;
        } catch {
          /* ignore */
        }
      }
      return 2;
    };
    return score(a) - score(b);
  });

  for (const resource of ordered) {
    if (!resource.id || tried.has(resource.id)) continue;
    tried.add(resource.id);
    const siteAuth: JiraRemoteAuth = {
      kind: "oauth",
      accessToken: auth.accessToken,
      cloudId: resource.id,
      jiraBaseUrl: resource.url?.replace(/\/$/, "") ?? null,
    };
    const found = await fetchJiraIssuesByKeysWithAuth(siteAuth, jiraKeys);
    if (found.length > 0) {
      console.info(
        `[scope-creep] Resolved Jira site ${siteAuth.jiraBaseUrl} for ${found.length}/${jiraKeys.length} mapped keys`,
      );
      return found;
    }
  }

  if (preferred) {
    const picked = pickJiraCloudResource(resources, { preferredSiteUrl: options?.preferredSiteUrl });
    if (picked?.url) {
      console.warn(
        `[scope-creep] No mapped issues on preferred site ${picked.url} (${jiraKeys.length} keys)`,
      );
    }
  }

  return primary;
}

function snapshotFromSearchIssue(issue: JiraSearchIssue): JiraIssueKeySnapshot | null {
  if (!issue.key?.trim()) return null;
  return {
    jira_key: issue.key,
    summary: issue.fields?.summary ?? "",
    description: extractPlainDescription(issue.fields?.description),
    status: issue.fields?.status?.name,
    updated: issue.fields?.updated,
    issuetype: issue.fields?.issuetype?.name,
  };
}

/**
 * Scope creep: fetch mapped keys, then project-wide JQL filter as fallback.
 * Local used the Jira Sync Agent env creds; deploy must use the user's OAuth (this path).
 */
export async function fetchJiraMappedIssuesForScopeCreep(
  auth: JiraRemoteAuth,
  jiraProjectKey: string,
  jiraKeys: string[],
  options?: { preferredSiteUrl?: string },
): Promise<JiraIssueKeySnapshot[]> {
  const byKeys = await fetchJiraIssuesByKeysResolvingSite(auth, jiraKeys, options);
  if (byKeys.length > 0) return byKeys;

  const projectKey = jiraProjectKey.trim().toUpperCase();
  if (!projectKey) return byKeys;

  const keySet = new Set(jiraKeys.map((k) => k.trim().toUpperCase()).filter(Boolean));

  const filterProjectIssues = async (tryAuth: JiraRemoteAuth): Promise<JiraIssueKeySnapshot[]> => {
    const jql = `project = "${projectKey}" ORDER BY updated DESC`;
    const issues = await searchJiraIssuesByJql(tryAuth, jql, Math.min(500, Math.max(jiraKeys.length + 20, 100)));
    const matched: JiraIssueKeySnapshot[] = [];
    const seen = new Set<string>();
    for (const issue of issues) {
      const snapshot = snapshotFromSearchIssue(issue);
      if (!snapshot) continue;
      const norm = snapshot.jira_key.trim().toUpperCase();
      if (!keySet.has(norm) || seen.has(norm)) continue;
      seen.add(norm);
      matched.push(snapshot);
    }
    return matched;
  };

  let found = await filterProjectIssues(auth);
  if (found.length > 0) {
    console.info(
      `[scope-creep] Project-wide JQL on ${auth.jiraBaseUrl ?? "jira"} matched ${found.length}/${jiraKeys.length} mapped keys`,
    );
    return found;
  }

  if (auth.kind !== "oauth") return byKeys;

  const resources = await fetchAccessibleResources(auth.accessToken);
  const tried = new Set<string>([auth.cloudId]);
  for (const resource of resources) {
    if (!resource.id || tried.has(resource.id)) continue;
    tried.add(resource.id);
    const siteAuth: JiraRemoteAuth = {
      kind: "oauth",
      accessToken: auth.accessToken,
      cloudId: resource.id,
      jiraBaseUrl: resource.url?.replace(/\/$/, "") ?? null,
    };
    found = await filterProjectIssues(siteAuth);
    if (found.length > 0) {
      console.info(
        `[scope-creep] Project-wide JQL on ${siteAuth.jiraBaseUrl} matched ${found.length}/${jiraKeys.length} mapped keys`,
      );
      return found;
    }
  }

  return byKeys;
}

export async function listJiraProjectsWithAuth(
  auth: JiraRemoteAuth,
): Promise<{ key: string; name: string; id: string }[]> {
  const projects: { key: string; name: string; id: string }[] = [];
  let startAt = 0;
  const pageSize = 50;

  while (true) {
    const data = await jiraGet<{
      values: { id: string; key: string; name: string }[];
      isLast?: boolean;
      total?: number;
    }>(auth, "/project/search", {
      maxResults: String(pageSize),
      startAt: String(startAt),
      orderBy: "name",
    });

    projects.push(...(data.values ?? []).map((p) => ({ id: p.id, key: p.key, name: p.name })));

    const pageCount = data.values?.length ?? 0;
    if (data.isLast || pageCount === 0) break;
    startAt += pageCount;
    if (data.total != null && startAt >= data.total) break;
    if (projects.length >= 500) break;
  }

  return projects;
}

/** Projects the user recently opened in Jira (matches sidebar "Recent"), not every browsable project. */
export async function listJiraRecentProjectsWithAuth(
  auth: JiraRemoteAuth,
): Promise<{ key: string; name: string; id: string }[]> {
  try {
    const data = await jiraGet<
      | { id: string; key: string; name: string }[]
      | { values?: { id: string; key: string; name: string }[] }
    >(auth, "/project/recent", { maxResults: "50" });

    const rows = Array.isArray(data) ? data : (data.values ?? []);
    return rows
      .filter((p) => p.key?.trim())
      .map((p) => ({ id: p.id, key: p.key, name: p.name?.trim() || p.key }));
  } catch (e) {
    console.warn("[jira-sync] /project/recent failed, falling back to empty list:", e);
    return [];
  }
}

export type JiraProjectListItem = {
  key: string;
  name: string;
  id: string;
  /** Present when the card was added because BA has executions under this key. */
  fromExecutions?: boolean;
};

async function fetchJiraProjectOnSite(
  auth: JiraRemoteAuth,
  key: string,
): Promise<{ id: string; key: string; name: string } | null> {
  try {
    const data = await jiraGet<{ id?: string; key?: string; name?: string }>(
      auth,
      `/project/${encodeURIComponent(key)}`,
    );
    if (!data.key?.trim()) return null;
    return {
      id: data.id ?? key,
      key: data.key,
      name: data.name?.trim() || data.key,
    };
  } catch {
    return null;
  }
}

/**
 * Jira projects for the BA Projects page: recently used in Jira + projects with BA executions
 * on this site. Use includeAllBrowsable to list every project the user can browse (sandbox noise).
 */
export async function listJiraProjectsForBaUser(
  auth: JiraRemoteAuth,
  listOwnerFilter: string | undefined,
  options?: { includeAllBrowsable?: boolean },
): Promise<JiraProjectListItem[]> {
  const activeSite = normalizeJiraSiteUrl(auth.jiraBaseUrl);
  const [jiraList, executions] = await Promise.all([
    options?.includeAllBrowsable
      ? listJiraProjectsWithAuth(auth)
      : listJiraRecentProjectsWithAuth(auth),
    storage.listProjects(listOwnerFilter, undefined, activeSite || undefined),
  ]);
  const byKey = new Map<string, JiraProjectListItem>(
    jiraList.map((p) => [p.key.toUpperCase(), { ...p, fromExecutions: false }]),
  );

  const execKeys = new Set<string>();
  for (const e of executions) {
    const k = (e.jiraProjectKey ?? e.jiraPayload?.projectKey ?? "").trim().toUpperCase();
    if (k) execKeys.add(k);
  }

  await Promise.all(
    [...execKeys].map(async (key) => {
      if (byKey.has(key)) return;
      const onSite = await fetchJiraProjectOnSite(auth, key);
      if (!onSite) return;
      byKey.set(key, { ...onSite, fromExecutions: true });
    }),
  );

  return Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export async function listJiraProjectsForUser(userId: string): Promise<
  { key: string; name: string; id: string }[]
> {
  const auth = await getJiraRemoteAuth(userId);
  if (!auth) throw new Error("Jira is not connected. Sign in with your Jira credentials first.");
  return listJiraProjectsWithAuth(auth);
}

export async function previewJiraSyncWithAuth(
  auth: JiraRemoteAuth,
  jiraProjectKey: string,
): Promise<{ epicCount: number; storyCount: number; totalIssues: number }> {
  const key = jiraProjectKey.trim().toUpperCase();
  const jql = `project = ${key} ORDER BY issuetype DESC, created DESC`;
  const issues = await searchJiraIssuesByJql(auth, jql);
  const totalIssues = await countJiraIssuesByJql(auth, jql);

  let epicCount = 0;
  let storyCount = 0;
  for (const issue of issues) {
    const typeName = (issue.fields?.issuetype?.name ?? "").toLowerCase();
    if (typeName === "epic") epicCount++;
    else storyCount++;
  }
  return { epicCount, storyCount, totalIssues: totalIssues || issues.length };
}

export type JiraEpicListItem = {
  key: string;
  name: string;
  id: string;
};

/** Epics in a Jira project (for USQA project picker). */
export async function listJiraEpicsForProjectWithAuth(
  auth: JiraRemoteAuth,
  jiraProjectKey: string,
): Promise<JiraEpicListItem[]> {
  const key = jiraProjectKey.trim().toUpperCase();
  const jql = `project = ${key} AND issuetype = Epic ORDER BY created DESC`;
  const issues = await searchJiraIssuesByJql(auth, jql, 200);
  return issues
    .filter((issue) => (issue.fields?.issuetype?.name ?? "").toLowerCase() === "epic")
    .map((issue) => ({
      key: issue.key,
      id: issue.key,
      name: issue.fields?.summary?.trim() || issue.key,
    }));
}

/** User stories under selected epics (for USQA Jira assessment). */
export async function fetchJiraStoriesForEpicsWithAuth(
  auth: JiraRemoteAuth,
  jiraProjectKey: string,
  epicKeys: string[],
  epicTitleByKey: Record<string, string> = {},
): Promise<UsqaJiraStoryRow[]> {
  const key = jiraProjectKey.trim().toUpperCase();
  const normalizedEpics = [...new Set(epicKeys.map((k) => k.trim().toUpperCase()).filter(Boolean))];
  if (!normalizedEpics.length) return [];

  const issueByKey = new Map<string, { issue: JiraSearchIssue; epicKey: string }>();

  const absorbIssues = (issues: JiraSearchIssue[], epicKey: string) => {
    for (const issue of issues) {
      const typeName = (issue.fields?.issuetype?.name ?? "").toLowerCase();
      if (typeName === "epic") continue;
      if (!issueByKey.has(issue.key)) {
        issueByKey.set(issue.key, { issue, epicKey });
      }
    }
  };

  for (const epicKey of normalizedEpics) {
    const parentJql = `project = ${key} AND parent = ${epicKey} AND issuetype != Epic ORDER BY rank`;
    absorbIssues(await searchJiraIssuesByJql(auth, parentJql, 500), epicKey);

    try {
      const epicLinkJql = `project = ${key} AND "Epic Link" = ${epicKey} AND issuetype != Epic ORDER BY rank`;
      absorbIssues(await searchJiraIssuesByJql(auth, epicLinkJql, 500), epicKey);
    } catch (err) {
      console.warn(
        `[jira-usqa] Epic Link query skipped for ${epicKey}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  const storyKeys = [...issueByKey.keys()];
  const subtaskAcByParent = new Map<string, string[]>();

  for (const chunk of chunkArray(storyKeys, 40)) {
    if (!chunk.length) continue;
    const subtaskJql = `project = ${key} AND parent in (${chunk.join(", ")}) ORDER BY rank`;
    try {
      const subtasks = await searchJiraIssuesByJql(auth, subtaskJql, 200);
      for (const sub of subtasks) {
        const parentKey = sub.fields?.parent?.key;
        if (!parentKey) continue;
        const subDesc = extractPlainDescription(sub.fields?.description);
        const subSummary = sub.fields?.summary?.trim();
        const parts: string[] = [];
        if (subSummary) parts.push(`${sub.key}: ${subSummary}`);
        if (subDesc) parts.push(subDesc);
        const merged = parts.join("\n").trim();
        if (!merged) continue;
        const existing = subtaskAcByParent.get(parentKey) ?? [];
        existing.push(merged);
        subtaskAcByParent.set(parentKey, existing);
      }
    } catch (err) {
      console.warn(
        "[jira-usqa] Sub-task fetch skipped:",
        err instanceof Error ? err.message : err,
      );
    }
  }

  const rows: UsqaJiraStoryRow[] = [];

  for (const { issue, epicKey } of issueByKey.values()) {
    const epicTitle =
      epicTitleByKey[epicKey] ||
      issue.fields?.parent?.fields?.summary?.trim() ||
      epicKey;
    const title = issue.fields?.summary?.trim() || issue.key;
    const desc = extractPlainDescription(issue.fields?.description);
    const parsed = parseJiraDescriptionForUsqa(desc, title);

    const acList = [...parsed.acList];
    const subtaskAcs = subtaskAcByParent.get(issue.key) ?? [];
    for (const subAc of subtaskAcs) {
      acList.push(...splitAcceptanceCriteria(subAc));
    }

    const uniqueAcs = [...new Set(acList.map((a) => a.trim()).filter(Boolean))];

    rows.push({
      storyId: issue.key,
      epicId: epicKey,
      epicTitle,
      title,
      asA: parsed.asA,
      iWant: parsed.iWant,
      soThat: parsed.soThat,
      acList: uniqueAcs,
      usDescription: parsed.usDescription,
    });
  }

  rows.sort((a, b) => {
    const epicCmp = a.epicTitle.localeCompare(b.epicTitle);
    if (epicCmp !== 0) return epicCmp;
    return a.storyId.localeCompare(b.storyId, undefined, { numeric: true });
  });

  return rows;
}

export async function previewJiraSync(
  userId: string,
  jiraProjectKey: string,
): Promise<{ epicCount: number; storyCount: number; totalIssues: number }> {
  const auth = await getJiraRemoteAuth(userId);
  if (!auth) throw new Error("Jira is not connected.");
  return previewJiraSyncWithAuth(auth, jiraProjectKey);
}

function mapJiraIssuesToBa(
  issues: JiraSearchIssue[],
  jiraProjectKey: string,
  jiraBaseUrl: string | null,
): {
  epics: Epic[];
  stories: UserStory[];
  jiraIdMaps: JiraIdMaps;
  jiraPayload: JiraPayload;
} {
  const epics: Epic[] = [];
  const stories: UserStory[] = [];
  const epicMaps: Record<string, string> = {};
  const storyMaps: Record<string, string> = {};
  const epicKeyToLocal = new Map<string, string>();
  let defaultEpicId: string | null = null;

  for (const issue of issues) {
    const typeName = (issue.fields?.issuetype?.name ?? "").toLowerCase();
    if (typeName !== "epic") continue;
    const localId = issue.key;
    epics.push({
      id: localId,
      name: issue.fields?.summary || issue.key,
      priority: "Medium",
      features: [],
    });
    epicKeyToLocal.set(issue.key, localId);
    epicMaps[localId] = issue.key;
  }

  if (epics.length === 0) {
    defaultEpicId = `${jiraProjectKey}-DEFAULT-EPIC`;
    epics.push({
      id: defaultEpicId,
      name: `${jiraProjectKey} — Imported work`,
      priority: "Medium",
      features: [],
    });
  }

  for (const issue of issues) {
    const typeName = (issue.fields?.issuetype?.name ?? "").toLowerCase();
    if (typeName === "epic") continue;

    const parentKey = issue.fields?.parent?.key;
    let epicId =
      (parentKey && epicKeyToLocal.get(parentKey)) ||
      defaultEpicId ||
      epics[0]?.id ||
      `${jiraProjectKey}-DEFAULT-EPIC`;

    if (!epicKeyToLocal.has(epicId) && !epics.find((e) => e.id === epicId)) {
      epics.push({
        id: epicId,
        name: issue.fields?.parent?.fields?.summary || parentKey || "Linked epic",
        priority: "Medium",
        features: [],
      });
      if (parentKey) epicKeyToLocal.set(parentKey, epicId);
    }

    const localStoryId = issue.key;
    const desc = extractPlainDescription(issue.fields?.description);
    stories.push({
      id: localStoryId,
      epicId,
      title: issue.fields?.summary || issue.key,
      asA: "user",
      iWant: issue.fields?.summary || issue.key,
      soThat: desc.slice(0, 500) || "Imported from Jira",
      ac: desc ? [desc.slice(0, 2000)] : [],
      confidence: 80,
      quality: 80,
      type: "FE",
    });
    storyMaps[localStoryId] = issue.key;
  }

  const jiraPayload: JiraPayload = {
    projectKey: jiraProjectKey.trim().toUpperCase(),
    projectUrl: jiraBaseUrl ? `${jiraBaseUrl.replace(/\/$/, "")}/browse/${jiraProjectKey}` : undefined,
    issues: issues.slice(0, 100).map((i) => ({
      type: i.fields?.issuetype?.name ?? "Issue",
      summary: i.fields?.summary ?? i.key,
      description: extractPlainDescription(i.fields?.description),
      priority: "Medium",
      labels: ["jira-import"],
    })),
    syncStatus: "synced",
  };

  return {
    epics,
    stories,
    jiraIdMaps: { epics: epicMaps, stories: storyMaps },
    jiraPayload,
  };
}

async function findExistingProjectByJiraKey(
  userId: string,
  jiraProjectKey: string,
): Promise<string | null> {
  if (!db) return null;
  const key = jiraProjectKey.trim().toUpperCase();
  const descMatch = `Synced from Jira project ${key}`;
  const rows = await db
    .select({ projectId: projects.projectId })
    .from(projects)
    .where(
      and(
        eq(projects.ownerUserId, userId),
        or(
          sql`upper(coalesce(${projects.jiraPayload}->>'projectKey', '')) = ${key}`,
          eq(projects.projectDescription, descMatch),
        ),
      ),
    )
    .orderBy(desc(projects.projectCreatedAt))
    .limit(1);
  return rows[0]?.projectId ?? null;
}

/** Remove duplicate BA rows for the same Jira project key (keeps newest). */
export async function dedupeJiraSyncedProjects(userId: string): Promise<number> {
  if (!db) return 0;

  const rows = await db
    .select({
      projectId: projects.projectId,
      createdAt: projects.projectCreatedAt,
      jiraPayload: projects.jiraPayload,
      description: projects.projectDescription,
    })
    .from(projects)
    .where(eq(projects.ownerUserId, userId));

  const byKey = new Map<string, { id: string; createdAt: number }[]>();

  for (const row of rows) {
    const payload = row.jiraPayload as JiraPayload | null;
    let key = payload?.projectKey?.trim().toUpperCase();
    if (!key && row.description) {
      const match = row.description.match(/Synced from Jira project ([A-Za-z][A-Za-z0-9]+)/i);
      if (match) key = match[1].toUpperCase();
    }
    if (!key) continue;

    const list = byKey.get(key) ?? [];
    list.push({
      id: row.projectId,
      createdAt: row.createdAt ? new Date(row.createdAt).getTime() : 0,
    });
    byKey.set(key, list);
  }

  let deleted = 0;
  for (const list of byKey.values()) {
    if (list.length <= 1) continue;
    list.sort((a, b) => b.createdAt - a.createdAt);
    for (const dupe of list.slice(1)) {
      const ok = await storage.deleteProject(dupe.id, userId);
      if (ok) deleted += 1;
    }
  }

  if (deleted > 0) {
    console.info(`[jira-sync] removed ${deleted} duplicate project row(s) for user ${userId}`);
  }
  return deleted;
}

export async function syncJiraProjectIntoBaWithAuth(
  auth: JiraRemoteAuth,
  userId: string,
  jiraProjectKey: string,
  userEmail?: string,
): Promise<Project> {
  const key = jiraProjectKey.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]+$/.test(key)) {
    throw new Error("Invalid Jira project key (e.g. PROJ, AFLOW).");
  }

  await dedupeJiraSyncedProjects(userId);

  const projectMeta = await jiraGet<{ key: string; name: string; description?: string }>(
    auth,
    `/project/${key}`,
  );

  const searchIssues = await searchJiraIssuesByJql(
    auth,
    `project = ${key} ORDER BY issuetype DESC, created DESC`,
  );

  const jiraBaseUrl = auth.jiraBaseUrl;
  const mapped = mapJiraIssuesToBa(searchIssues, key, jiraBaseUrl);

  if (db) {
    await db
      .update(jiraAuthSettingsTable)
      .set({ projectKey: key, updatedAt: new Date() })
      .where(eq(jiraAuthSettingsTable.userId, userId));
  }

  const existingId = await findExistingProjectByJiraKey(userId, key);
  const patch = {
    name: projectMeta.name || key,
    description: extractPlainDescription(projectMeta.description) || `Synced from Jira project ${key}`,
    epics: mapped.epics,
    stories: mapped.stories,
    jiraIdMaps: mapped.jiraIdMaps,
    jiraPayload: mapped.jiraPayload,
    jiraProjectKey: key,
    jiraSiteUrl: jiraBaseUrl?.replace(/\/$/, "") || null,
    pipelineStatus: "jira_synced" as const,
    currentStep: 7,
    projectPublished: new Date(),
  };

  if (existingId) {
    const updated = await storage.updateProject(existingId, patch, undefined, userId);
    if (!updated) throw new Error("Failed to update synced project.");
    return updated;
  }

  const created = await storage.createProject(
    {
      name: projectMeta.name || key,
      domain: "Jira",
      platform: "Jira Cloud",
      description: patch.description,
      createdBy: userEmail,
      attachments: [],
      config: {
        grounded: true,
        feStoriesOnly: false,
        autoGenerateAssets: true,
        generateUiPrompt: false,
      },
    },
    userId,
  );

  const updated = await storage.updateProject(created.id, patch, undefined, userId);
  if (!updated) throw new Error("Failed to save Jira sync data.");
  return updated;
}

export async function syncJiraProjectIntoBa(
  userId: string,
  jiraProjectKey: string,
  userEmail?: string,
): Promise<Project> {
  const auth = await getJiraRemoteAuth(userId);
  if (!auth) throw new Error("Jira is not connected. Sign in with your Atlassian account first.");
  return syncJiraProjectIntoBaWithAuth(auth, userId, jiraProjectKey, userEmail);
}
