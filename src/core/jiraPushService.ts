import type { Epic, UserStory } from "@shared/schema";
import type { JiraRemoteAuth } from "./jiraCredentialAuth";
import { outboundFetch } from "./outboundFetch";

export type JiraPushAgentResult = {
  projectKey: string;
  projectUrl: string;
  createdIssues: {
    key: string;
    summary: string;
    type: string;
    status: string;
    error?: string;
    localId?: string;
  }[];
  epicCount: number;
  storyCount: number;
  testCaseCount: number;
  failedCount: number;
  syncStatus: string;
};

type CreatedIssue = JiraPushAgentResult["createdIssues"][number];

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

function jiraAgileBase(auth: JiraRemoteAuth): string {
  if (auth.kind === "oauth") {
    return `https://api.atlassian.com/ex/jira/${auth.cloudId}/rest/agile/1.0`;
  }
  return `${auth.jiraBaseUrl.replace(/\/$/, "")}/rest/agile/1.0`;
}

function browseBaseUrl(auth: JiraRemoteAuth, fallback?: string | null): string {
  if (auth.kind === "oauth") {
    return (auth.jiraBaseUrl ?? fallback ?? "").replace(/\/$/, "");
  }
  return auth.jiraBaseUrl.replace(/\/$/, "");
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

function buildAdfDescription(text: string): Record<string, unknown> {
  const lines = (text || "No description.").split("\n");
  const content = lines
    .map((line) => line.trimEnd())
    .filter((line, i, arr) => line.length > 0 || (i > 0 && arr[i - 1]?.length))
    .map((line) => ({
      type: "paragraph",
      content: [{ type: "text", text: line.trim() || " " }],
    }));
  if (!content.length) {
    content.push({ type: "paragraph", content: [{ type: "text", text: "No description." }] });
  }
  return { type: "doc", version: 1, content };
}

function buildEpicDescription(epic: Epic): string {
  const epicDefinition = (epic as Epic & { epic_definition?: string }).epic_definition?.trim();
  const features = epic.features ?? [];
  const featureText = features
    .map((f) => `- ${(f as { name?: string; id?: string }).name ?? (f as { id?: string }).id ?? ""}`)
    .filter(Boolean)
    .join("\n");

  if (epicDefinition) {
    return featureText ? `${epicDefinition}\n\nFeatures:\n${featureText}` : epicDefinition;
  }

  const desc = (epic as Epic & { description?: string }).description ?? epic.name ?? "";
  return featureText ? `${desc}\n\nFeatures:\n${featureText}`.trim() : desc;
}

function buildStoryDescription(story: UserStory): string {
  const parts: string[] = [];
  if (story.asA) parts.push(`As a ${story.asA}`);
  if (story.iWant) parts.push(`I want ${story.iWant}`);
  if (story.soThat) parts.push(`So that ${story.soThat}`);

  const acceptance = story.ac ?? [];
  if (acceptance.length) {
    parts.push("\nAcceptance Criteria");
    for (const ac of acceptance) {
      if (typeof ac === "object" && ac !== null) {
        const row = ac as { id?: string; title?: string; given?: string; when?: string; then?: string };
        const header = `${row.id ?? ""}: ${row.title ?? ""}`.replace(/^:\s*/, "").trim();
        if (header) parts.push(`\n${header}`);
        if (row.given) parts.push(`Given ${row.given}`);
        if (row.when) parts.push(`When ${row.when}`);
        if (row.then) parts.push(`Then ${row.then}`);
      } else if (typeof ac === "string") {
        parts.push(`  - ${ac}`);
      }
    }
  }

  return parts.length ? parts.join("\n") : story.title;
}

async function getProjectOrThrow(auth: JiraRemoteAuth, projectKey: string, siteHint: string): Promise<void> {
  try {
    await jiraGet(auth, `/project/${projectKey}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("404")) {
      throw new Error(
        `Jira project '${projectKey}' was not found at ${siteHint}. ` +
          "Confirm the project key, that you selected the correct Jira site, and that your account has Browse projects permission.",
      );
    }
    throw err;
  }
}

async function getBoardProjectUrl(
  auth: JiraRemoteAuth,
  projectKey: string,
  browseBase: string,
): Promise<string> {
  try {
    const url = new URL(`${jiraAgileBase(auth)}/board`);
    url.searchParams.set("projectKeyOrId", projectKey);
    const res = await outboundFetch(url.toString(), { headers: jiraAuthHeaders(auth) });
    if (res.ok) {
      const data = (await res.json()) as { values?: { id?: number }[] };
      const boardId = data.values?.[0]?.id;
      if (boardId) {
        return `${browseBase}/jira/software/projects/${projectKey}/boards/${boardId}`;
      }
    }
  } catch {
    /* fallback below */
  }
  return `${browseBase}/jira/software/projects/${projectKey}/summary`;
}

async function createIssue(
  auth: JiraRemoteAuth,
  projectKey: string,
  issueType: string,
  summary: string,
  description: string,
  options?: { labels?: string[]; parentKey?: string },
): Promise<{ key: string }> {
  const fields: Record<string, unknown> = {
    project: { key: projectKey },
    issuetype: { name: issueType },
    summary,
    description: buildAdfDescription(description),
    priority: { name: "Medium" },
  };
  if (options?.labels?.length) fields.labels = options.labels;
  if (options?.parentKey) fields.parent = { key: options.parentKey };

  return jiraPost<{ key: string }>(auth, "/issue", { fields });
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  if (!items.length) return [];
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) break;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Push epics and stories using the logged-in user's OAuth or API-token auth. */
export async function pushToJiraWithAuth(
  auth: JiraRemoteAuth,
  options: {
    projectKey: string;
    preferredSiteUrl?: string | null;
    epics: Epic[];
    stories: UserStory[];
    previouslyPushedEpics?: Record<string, string>;
    previouslyPushedStories?: Record<string, string>;
  },
): Promise<JiraPushAgentResult> {
  const projectKey = options.projectKey.trim().toUpperCase();
  if (!projectKey) throw new Error("Jira project key is required.");

  const browseBase = browseBaseUrl(auth, options.preferredSiteUrl);
  const siteHint = browseBase || options.preferredSiteUrl || "your Jira site";

  await getProjectOrThrow(auth, projectKey, siteHint);
  const projectUrl = browseBase
    ? await getBoardProjectUrl(auth, projectKey, browseBase)
    : `${siteHint}/browse/${projectKey}`;

  const previouslyPushedEpics = options.previouslyPushedEpics ?? {};
  const previouslyPushedStories = options.previouslyPushedStories ?? {};

  const createdIssues: CreatedIssue[] = [];
  const epicKeyMap: Record<string, string> = {};
  let epicCount = 0;
  let storyCount = 0;
  let failedCount = 0;

  const epicsToCreate: Epic[] = [];
  for (const epic of options.epics) {
    const epicId = epic.id ?? "";
    if (epicId && previouslyPushedEpics[epicId]) {
      const existingKey = previouslyPushedEpics[epicId];
      epicKeyMap[epicId] = existingKey;
      createdIssues.push({
        key: existingKey,
        summary: epic.name ?? "Unnamed Epic",
        type: "Epic",
        status: "created",
        localId: epicId,
      });
      epicCount += 1;
    } else {
      epicsToCreate.push(epic);
    }
  }

  const epicResults = await mapWithConcurrency(epicsToCreate, 5, async (epic) => {
    const epicId = epic.id ?? "";
    const epicName = epic.name ?? "Unnamed Epic";
    try {
      const result = await createIssue(auth, projectKey, "Epic", epicName, buildEpicDescription(epic), {
        labels: ["phtnai-generated"],
      });
      return { epicId, epicName, key: result.key, error: "" };
    } catch (e) {
      return { epicId, epicName, key: "", error: e instanceof Error ? e.message : String(e) };
    }
  });

  for (const row of epicResults) {
    if (row.key) {
      if (row.epicId) epicKeyMap[row.epicId] = row.key;
      createdIssues.push({
        key: row.key,
        summary: row.epicName,
        type: "Epic",
        status: "created",
        localId: row.epicId,
      });
      epicCount += 1;
    } else {
      createdIssues.push({
        key: "",
        summary: row.epicName,
        type: "Epic",
        status: "failed",
        error: row.error,
        localId: row.epicId,
      });
      failedCount += 1;
    }
  }

  const storiesToCreate: UserStory[] = [];
  for (const story of options.stories) {
    const storyId = story.id ?? "";
    if (storyId && previouslyPushedStories[storyId]) {
      const existingKey = previouslyPushedStories[storyId];
      createdIssues.push({
        key: existingKey,
        summary: story.title ?? "Unnamed Story",
        type: "Story",
        status: "created",
        localId: storyId,
      });
      storyCount += 1;
    } else {
      storiesToCreate.push(story);
    }
  }

  const storyResults = await mapWithConcurrency(storiesToCreate, 5, async (story) => {
    const storyId = story.id ?? "";
    const title = story.title ?? "Unnamed Story";
    const epicId = story.epicId ?? "";
    let parentEpicKey: string | undefined;
    if (epicId && epicKeyMap[epicId]) {
      parentEpicKey = epicKeyMap[epicId];
    } else if (Object.keys(epicKeyMap).length) {
      parentEpicKey = Object.values(epicKeyMap)[0];
    }

    try {
      const result = await createIssue(auth, projectKey, "Story", title, buildStoryDescription(story), {
        labels: ["phtnai-generated"],
        parentKey: parentEpicKey,
      });
      return { storyId, title, key: result.key, error: "" };
    } catch (e) {
      return { storyId, title, key: "", error: e instanceof Error ? e.message : String(e) };
    }
  });

  for (const row of storyResults) {
    if (row.key) {
      createdIssues.push({
        key: row.key,
        summary: row.title,
        type: "Story",
        status: "created",
        localId: row.storyId,
      });
      storyCount += 1;
    } else {
      createdIssues.push({
        key: "",
        summary: row.title,
        type: "Story",
        status: "failed",
        error: row.error,
        localId: row.storyId,
      });
      failedCount += 1;
    }
  }

  const syncStatus =
    failedCount === 0 ? "complete" : storyCount + epicCount > 0 ? "partial" : "failed";

  return {
    projectKey,
    projectUrl,
    createdIssues,
    epicCount,
    storyCount,
    testCaseCount: 0,
    failedCount,
    syncStatus,
  };
}
