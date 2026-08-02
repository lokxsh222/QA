import type { Epic, JiraIdMaps, JiraPayload, UserStory } from "@shared/schema";
import { eq } from "drizzle-orm";
import type { JiraRemoteAuth } from "./jiraCredentialAuth";
import { getJiraRemoteAuth } from "./jiraCredentialAuth";
import { jiraRemoteAuthFromAccessToken } from "./jiraBearerAuth";
import { fetchJiraMappedIssuesForScopeCreep } from "./jiraSyncService";
import { jiraSyncAgentEndpoint } from "../config";
import { JIRA_BASE_URL } from "../config";
import { db } from "./db";
import { jiraAuthSettingsTable } from "@shared/schema";

export type ScopeCreepBaseline = {
  id: string;
  name: string;
  domain: string;
  platform: string;
  projectPublished: Date | null;
  pipelineStatus: string;
  jiraPayload: JiraPayload | null;
  jiraIdMaps: JiraIdMaps;
  jiraSiteUrl?: string | null;
  jiraProjectKey?: string | null;
  epicCount: number;
  storyCount: number;
  storyBaselines: { id: string; title: string }[];
};

export type JiraIssueRow = {
  jira_key: string;
  summary: string;
  description?: string;
  status?: string;
  updated?: string;
  issuetype?: string;
};

export type ScopeCreepJiraFetchResult = {
  jiraProjectKey: string;
  fetchMode: "mapped_keys";
  storyIssues: JiraIssueRow[];
  epicIssues: JiraIssueRow[];
  allIssues: JiraIssueRow[];
  storyKeys: string[];
  epicKeys: string[];
  mappedStoryKeysCount: number;
  mappedEpicKeysCount: number;
  jiraStoriesCount: number;
  jiraEpicsCount: number;
  dbBaselineStoriesCount: number;
  dbBaselineEpicsCount: number;
  changes: Array<{
    change_type: "modified";
    local_story_id: string;
    jira_key: string;
    field: string;
    db_value: string;
    jira_value: string;
    changed: true;
  }>;
  newInJira: Array<{ jira_key: string; summary: string; status?: string }>;
  missingInJira: Array<{ local_story_id: string; jira_key: string }>;
  unchangedCount: number;
  jiraFetchStatus: "success" | "warning" | "empty";
  warning: string | null;
  /** How Jira was queried (for deploy diagnostics). */
  authMode?: "user_oauth" | "agent" | "not_connected";
  resolvedSiteUrl?: string | null;
};

export function collectMappedJiraKeys(jiraIdMaps: JiraIdMaps): {
  storyKeys: string[];
  epicKeys: string[];
  allKeys: string[];
} {
  const storyKeys = Object.values(jiraIdMaps.stories ?? {}).filter(
    (k): k is string => typeof k === "string" && k.trim().length > 0,
  );
  const epicKeys = Object.values(jiraIdMaps.epics ?? {}).filter(
    (k): k is string => typeof k === "string" && k.trim().length > 0,
  );
  const allKeys = [...new Set([...storyKeys, ...epicKeys].map((k) => k.trim()))];
  return { storyKeys, epicKeys, allKeys };
}

export function resolveJiraProjectKeyFromBaseline(baseline: ScopeCreepBaseline): string {
  const fromRow = baseline.jiraProjectKey?.trim();
  if (fromRow) return fromRow.toUpperCase();

  const fromPayload = baseline.jiraPayload?.projectKey?.trim();
  if (fromPayload) return fromPayload.toUpperCase();

  const jiraKeys: string[] = [
    ...Object.values(baseline.jiraIdMaps?.stories ?? {}),
    ...Object.values(baseline.jiraIdMaps?.epics ?? {}),
    ...(baseline.jiraPayload?.issues ?? [])
      .map((issue) => (issue as { jiraKey?: string }).jiraKey)
      .filter((key): key is string => typeof key === "string" && key.length > 0),
  ];
  for (const key of jiraKeys) {
    const match = key.match(/^([A-Z][A-Z0-9]+)-\d+$/i);
    if (match) return match[1].toUpperCase();
  }

  const compact = baseline.name.replace(/[^a-zA-Z0-9]/g, "");
  return (compact.substring(0, 4) || "PROJ").toUpperCase();
}

export function compareJiraWithDbBaseline(
  jiraIssues: JiraIssueRow[],
  storyBaselines: { id: string; title: string }[],
  jiraIdMaps: JiraIdMaps,
) {
  const jiraKeyToLocal = new Map<string, string>();
  for (const [localId, jiraKey] of Object.entries(jiraIdMaps.stories ?? {})) {
    if (typeof jiraKey === "string" && jiraKey.trim()) {
      jiraKeyToLocal.set(jiraKey.trim().toUpperCase(), localId);
    }
  }

  const baselineById = new Map(storyBaselines.map((s) => [s.id, s]));
  const jiraKeysSeen = new Set<string>();

  const changes: ScopeCreepJiraFetchResult["changes"] = [];
  const newInJira: ScopeCreepJiraFetchResult["newInJira"] = [];
  let unchangedCount = 0;

  for (const issue of jiraIssues) {
    const jiraKeyRaw = issue.jira_key?.trim() ?? "";
    if (!jiraKeyRaw) continue;
    const jiraKeyNorm = jiraKeyRaw.toUpperCase();
    jiraKeysSeen.add(jiraKeyNorm);

    const localId = jiraKeyToLocal.get(jiraKeyNorm);
    if (!localId) {
      newInJira.push({
        jira_key: jiraKeyRaw,
        summary: issue.summary ?? "",
        status: issue.status,
      });
      continue;
    }

    const dbStory = baselineById.get(localId);
    if (!dbStory) {
      unchangedCount += 1;
      continue;
    }

    if ((dbStory.title ?? "").trim() !== (issue.summary ?? "").trim()) {
      changes.push({
        change_type: "modified",
        local_story_id: localId,
        jira_key: jiraKeyRaw,
        field: "summary",
        db_value: dbStory.title,
        jira_value: issue.summary ?? "",
        changed: true,
      });
    } else {
      unchangedCount += 1;
    }
  }

  const missingInJira: ScopeCreepJiraFetchResult["missingInJira"] = [];
  for (const [localId, jiraKey] of Object.entries(jiraIdMaps.stories ?? {})) {
    if (typeof jiraKey !== "string" || !jiraKey.trim()) continue;
    if (!jiraKeysSeen.has(jiraKey.trim().toUpperCase())) {
      missingInJira.push({ local_story_id: localId, jira_key: jiraKey });
    }
  }

  return { changes, newInJira, missingInJira, unchangedCount };
}

/** Scope creep: keep baseline stories/epics; append only new ids from agent output. */
export function mergeScopeCreepBaseline<T extends { id: string }>(
  baseline: T[],
  generated: T[],
): T[] {
  const baselineIds = new Set(baseline.map((item) => item.id));
  const appended = generated.filter((item) => !baselineIds.has(item.id));
  return [...baseline, ...appended];
}

function normalizeArtifactName(name: string | null | undefined): string {
  return (name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function featureName(f: Epic["features"][number]): string {
  return typeof f === "object" ? (f.name ?? "") : String(f);
}

function nextEpicId(epics: Epic[]): string {
  let max = 0;
  for (const epic of epics) {
    const match = (epic.id ?? "").match(/EPIC-(\d+)/i);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  }
  return `EPIC-${String(max + 1).padStart(3, "0")}`;
}

function nextStoryId(stories: UserStory[]): string {
  let max = 100;
  for (const story of stories) {
    const match = (story.id ?? "").match(/US-(\d+)/i);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  }
  return `US-${max + 1}`;
}

function renumberEpicFeatures(features: Epic["features"], epicNum: number, startIndex = 0): Epic["features"] {
  return (features ?? []).map((feature, index) => {
    const name = featureName(feature);
    const id = `FEAT-${String(epicNum).padStart(3, "0")}-${String(startIndex + index + 1).padStart(3, "0")}`;
    return typeof feature === "object" ? { ...feature, id, name } : { id, name };
  });
}

/** True when PRD section content differs from parent baseline (or section is new). */
export function isIncrementalPrdSection(
  section: { id: string; content?: string | null },
  baselineSections?: Array<{ id: string; content?: string | null }>,
): boolean {
  if (!baselineSections?.length) return true;
  const baseline = baselineSections.find((s) => s.id === section.id);
  if (!baseline) return true;
  return (section.content ?? "").trim() !== (baseline.content ?? "").trim();
}

/** PRD sections that changed vs parent baseline — used for incremental decompose. */
export function extractScopeCreepIncrementalPrdSections<T extends { id: string; title?: string | null; content?: string | null }>(
  current: T[],
  baselineSections?: Array<{ id: string; content?: string | null }>,
): T[] {
  return current.filter((section) => isIncrementalPrdSection(section, baselineSections));
}

const SCOPE_CREEP_ADDITIONS_MARKER = "### Additions from new uploads";

/** Pull only the net-new text from a merged scope-creep PRD section. */
export function extractScopeCreepSectionDelta(
  currentContent: string,
  parentContent: string,
): string {
  const current = currentContent.trim();
  const parent = parentContent.trim();
  if (!current) return "";
  const markerIdx = current.indexOf(SCOPE_CREEP_ADDITIONS_MARKER);
  if (markerIdx >= 0) {
    return current.slice(markerIdx + SCOPE_CREEP_ADDITIONS_MARKER.length).trim();
  }
  if (!parent) return current;
  if (current === parent) return "";
  if (current.startsWith(parent)) return current.slice(parent.length).trim();
  if (!current.includes(parent)) return current;
  return current.replace(parent, "").trim();
}

/** Build PRD sections containing only scope-creep delta for decomposition. */
export function buildScopeCreepDecomposeSections<T extends { id: string; title?: string | null; content?: string | null }>(
  currentSections: T[],
  parentSections: Array<{ id: string; title?: string | null; content?: string | null }>,
  incrementalExtractedText?: string | null,
): T[] {
  const parentById = new Map(parentSections.map((section) => [section.id, section]));
  const deltaSections: T[] = [];

  for (const section of currentSections) {
    const parent = parentById.get(section.id);
    const delta = parent
      ? extractScopeCreepSectionDelta(section.content ?? "", parent.content ?? "")
      : (section.content ?? "").trim();
    if (!delta) continue;
    deltaSections.push({ ...section, content: delta });
  }

  const fallbackText = (incrementalExtractedText ?? "").trim();
  if (!deltaSections.length && fallbackText) {
    deltaSections.push({
      id: "scope-creep-delta",
      title: "New Upload Requirements",
      content: fallbackText,
    } as T);
  }

  return deltaSections;
}

/** Text from new scope-creep uploads (session blob vs parent baseline). */
export function computeScopeCreepIncrementalExtractedText(
  currentText: string | null | undefined,
  baselineText: string | null | undefined,
): string {
  const current = (currentText ?? "").trim();
  const baseline = (baselineText ?? "").trim();
  if (!current) return "";
  if (!baseline) return current;
  if (current === baseline) return "";
  if (current.startsWith(baseline)) return current.slice(baseline.length).trim();
  return current;
}

export type MergeScopeCreepEpicsOptions = {
  /** Agent always restarts EPIC-001 — never match generated output to baseline by id. */
  ignoreGeneratedIds?: boolean;
};

/**
 * Scope creep epic merge: preserve baseline epics, append genuinely new epics
 * (matched by normalized name, not agent-reused EPIC-001 ids), and merge new
 * features into matching existing epics.
 */
export function mergeScopeCreepEpics(
  baseline: Epic[],
  generated: Epic[],
  options?: MergeScopeCreepEpicsOptions,
): Epic[] {
  const ignoreGeneratedIds = options?.ignoreGeneratedIds ?? false;
  const baselineById = new Map(baseline.map((epic) => [epic.id, epic]));
  const baselineByName = new Map(baseline.map((epic) => [normalizeArtifactName(epic.name), epic]));
  const merged = baseline.map((epic) => ({ ...epic, features: [...(epic.features ?? [])] }));
  const mergedNames = new Set(baseline.map((epic) => normalizeArtifactName(epic.name)));

  for (const generatedEpic of generated) {
    const generatedName = normalizeArtifactName(generatedEpic.name);
    const existing = ignoreGeneratedIds
      ? baselineByName.get(generatedName)
      : (baselineById.get(generatedEpic.id) ?? baselineByName.get(generatedName));

    if (existing) {
      const epicIndex = merged.findIndex((epic) => epic.id === existing.id);
      if (epicIndex < 0) continue;

      const existingFeatureNames = new Set(
        (merged[epicIndex].features ?? []).map((feature) => normalizeArtifactName(featureName(feature))),
      );
      const newFeatures = (generatedEpic.features ?? []).filter((feature) => {
        const name = normalizeArtifactName(featureName(feature));
        return name.length > 0 && !existingFeatureNames.has(name);
      });
      if (!newFeatures.length) continue;

      const epicNum = parseInt((existing.id.match(/EPIC-(\d+)/i) ?? ["", "0"])[1], 10) || epicIndex + 1;
      const startIndex = (merged[epicIndex].features ?? []).length;
      merged[epicIndex] = {
        ...merged[epicIndex],
        features: [
          ...(merged[epicIndex].features ?? []),
          ...renumberEpicFeatures(newFeatures, epicNum, startIndex),
        ],
      };
      continue;
    }

    if (!generatedName || mergedNames.has(generatedName)) continue;

    const newId = nextEpicId(merged);
    const epicNum = parseInt(newId.match(/EPIC-(\d+)/i)?.[1] ?? "0", 10);
    merged.push({
      ...generatedEpic,
      id: newId,
      features: renumberEpicFeatures(generatedEpic.features ?? [], epicNum),
    });
    mergedNames.add(generatedName);
    baselineById.set(newId, merged[merged.length - 1]!);
    baselineByName.set(generatedName, merged[merged.length - 1]!);
  }

  return merged;
}

/** Epics that need new stories in a scope creep session (new epics or new features on baseline epics). */
export function epicsNeedingScopeCreepStories(
  currentEpics: Epic[],
  baselineEpicIds: Set<string>,
  parentEpicsById: Map<string, Epic>,
): Epic[] {
  return currentEpics.filter((epic) => {
    if (!baselineEpicIds.has(epic.id)) return true;
    const parentEpic = parentEpicsById.get(epic.id);
    if (!parentEpic) return true;
    const parentFeatureNames = new Set(
      (parentEpic.features ?? []).map((feature) => normalizeArtifactName(featureName(feature))),
    );
    return (epic.features ?? []).some((feature) => {
      const name = normalizeArtifactName(featureName(feature));
      return name.length > 0 && !parentFeatureNames.has(name);
    });
  });
}

/** Scope creep story merge: append only stories with new ids and titles. */
export function mergeScopeCreepStories(baseline: UserStory[], generated: UserStory[]): UserStory[] {
  const baselineIds = new Set(baseline.map((story) => story.id));
  const baselineTitles = new Set(baseline.map((story) => normalizeArtifactName(story.title)));
  const merged = [...baseline];

  for (const generatedStory of generated) {
    if (baselineIds.has(generatedStory.id)) continue;
    const titleKey = normalizeArtifactName(generatedStory.title);
    if (!titleKey || baselineTitles.has(titleKey)) continue;
    const newId = nextStoryId(merged);
    merged.push({ ...generatedStory, id: newId });
    baselineIds.add(newId);
    baselineTitles.add(titleKey);
  }

  return merged;
}

/** Canonical PRD section ids (matches dashboard Step3 mandatory list). */
const PRD_SECTION_CATALOG: Array<{ id: string; title: string }> = [
  { id: "s1", title: "Document Header" },
  { id: "s2", title: "Executive Summary" },
  { id: "s3", title: "Problem Statement (AS-IS)" },
  { id: "s4", title: "Solution (TO-BE)" },
  { id: "s5", title: "Goals & Success Metrics" },
  { id: "s6", title: "Scope (In/Out)" },
  { id: "s7", title: "User Personas" },
  { id: "s8", title: "Functional Requirements" },
  { id: "s9", title: "Non-Functional Requirements" },
  { id: "s10", title: "Backend Requirements" },
  { id: "s11", title: "User Flows & Wireframes" },
  { id: "s12", title: "Dependencies" },
  { id: "s13", title: "Risks & Mitigation" },
  { id: "s14", title: "Compliance & Legal" },
  { id: "s15", title: "UI Design Foundation" },
];

function prdSectionTitleKey(title: string | null | undefined): string {
  return (title ?? "")
    .replace(/^\d+\.\s*/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 24);
}

function resolvePrdSectionId(section: { id: string; title?: string | null }): string {
  if (/^s(1[0-5]|[1-9])$/.test(section.id)) return section.id;
  const key = prdSectionTitleKey(section.title);
  if (!key) return section.id;
  const match = PRD_SECTION_CATALOG.find((m) => {
    const mk = prdSectionTitleKey(m.title);
    return key.includes(mk) || mk.includes(key);
  });
  return match?.id ?? section.id;
}

/** Map agent SEC-* / title-only sections onto canonical s1–s15 ids before merge. */
export function normalizePrdSectionIds<T extends { id: string; title?: string | null; content?: string | null }>(
  sections: T[],
): T[] {
  const byId = new Map<string, T>();
  for (const section of sections) {
    const id = resolvePrdSectionId(section);
    const content = (section.content ?? "").trim();
    if (!content) continue;
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, { ...section, id });
      continue;
    }
    const existingContent = (existing.content ?? "").trim();
    if (existingContent.includes(content)) continue;
    if (content.includes(existingContent)) {
      byId.set(id, { ...existing, ...section, id, content });
      continue;
    }
    byId.set(id, {
      ...existing,
      ...section,
      id,
      content: `${existingContent}\n\n${content}`,
    });
  }
  return [...byId.values()];
}

/** Combine baseline section body with agent output from new uploads only. */
function combineScopeCreepSectionContent(baseContent: string, genContent: string): string | null {
  const base = baseContent.trim();
  const gen = genContent.trim();
  if (!gen) return null;
  if (!base) return gen;
  if (gen === base) return null;
  if (base.includes(gen)) return null;
  if (gen.includes(base)) return gen;
  return `${base}\n\n### Additions from new uploads\n\n${gen}`;
}

/** Scope creep structuring input: baseline context + incremental extraction text. */
export function buildScopeCreepStructuringInput(
  baselineSections: Array<{ title?: string | null; content?: string | null }>,
  incrementalText: string,
): string {
  const baselineBlock = baselineSections
    .filter((s) => (s.content ?? "").trim())
    .map((s) => `## ${s.title ?? "Section"}\n${(s.content ?? "").trim()}`)
    .join("\n\n");
  const incremental = incrementalText.trim();
  if (!baselineBlock) return incremental;
  if (!incremental) return baselineBlock;
  return [
    "=== PUBLISHED BASELINE PRD (reference — preserve existing requirements; add deltas from new uploads) ===",
    baselineBlock,
    "",
    "=== NEW UPLOADS (incorporate additions into the matching PRD sections above) ===",
    incremental,
  ].join("\n");
}

/**
 * Scope creep PRD after analyze-prd: keep baseline section order, merge agent
 * updates from new uploads (append when needed), append wholly new section ids.
 */
export function mergeScopeCreepPrdSections<T extends { id: string; title?: string | null; content?: string | null }>(
  baseline: T[],
  generated: T[],
): T[] {
  const normalizedGenerated = normalizePrdSectionIds(generated);
  const generatedById = new Map(normalizedGenerated.map((g) => [g.id, g]));
  const merged: T[] = [];
  const seen = new Set<string>();

  for (const base of baseline) {
    const gen = generatedById.get(base.id);
    const combined = gen
      ? combineScopeCreepSectionContent(base.content ?? "", gen.content ?? "")
      : null;
    if (combined !== null) {
      merged.push({ ...base, ...gen, content: combined });
    } else {
      merged.push(base);
    }
    seen.add(base.id);
  }

  for (const gen of normalizedGenerated) {
    if (!seen.has(gen.id)) {
      merged.push(gen);
      seen.add(gen.id);
    }
  }

  return merged;
}

/** Align cloned child stories with live Jira titles (Jira truth for mapped keys). */
export function applyJiraTruthToStories(
  stories: UserStory[],
  jiraIssues: JiraIssueRow[],
  jiraIdMaps: JiraIdMaps,
): UserStory[] {
  const jiraByKey = new Map(
    jiraIssues.map((issue) => [(issue.jira_key ?? "").trim().toUpperCase(), issue]),
  );
  const localToJira = jiraIdMaps.stories ?? {};

  return stories.map((story) => {
    const jiraKey = localToJira[story.id];
    if (!jiraKey) return story;
    const issue = jiraByKey.get(jiraKey.trim().toUpperCase());
    if (!issue?.summary?.trim()) return story;
    return { ...story, title: issue.summary.trim() };
  });
}

export function buildJiraKeyToLocalMap(jiraIdMaps: JiraIdMaps): Map<string, string> {
  const map = new Map<string, string>();
  for (const [localId, jiraKey] of Object.entries(jiraIdMaps.stories ?? {})) {
    if (typeof jiraKey === "string" && jiraKey.trim()) {
      map.set(jiraKey.trim().toUpperCase(), localId);
    }
  }
  return map;
}

export function resolveJiraSiteUrlFromBaseline(baseline: ScopeCreepBaseline): string | undefined {
  const fromRow = baseline.jiraSiteUrl?.trim().replace(/\/$/, "");
  if (fromRow) return fromRow;

  const url = baseline.jiraPayload?.projectUrl?.trim();
  if (url) {
    try {
      return new URL(url).origin;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** Preferred Jira site: project row → jiraPayload URL → user's connected site → JIRA_BASE_URL env. */
export async function resolveScopeCreepPreferredSiteUrl(
  baseline: ScopeCreepBaseline,
  userId?: string | null,
): Promise<string | undefined> {
  const fromBaseline = resolveJiraSiteUrlFromBaseline(baseline);
  if (fromBaseline) return fromBaseline;

  if (userId && db) {
    const [row] = await db
      .select({ jiraBaseUrl: jiraAuthSettingsTable.jiraBaseUrl })
      .from(jiraAuthSettingsTable)
      .where(eq(jiraAuthSettingsTable.userId, userId))
      .limit(1);
    const fromUser = row?.jiraBaseUrl?.trim().replace(/\/$/, "");
    if (fromUser) return fromUser;
  }

  return JIRA_BASE_URL?.trim().replace(/\/$/, "") || undefined;
}

export function buildScopeCreepJiraFetchResult(
  baseline: ScopeCreepBaseline,
  jiraIssues: JiraIssueRow[],
  externalWarning?: string | null,
): ScopeCreepJiraFetchResult {
  const jiraProjectKey = resolveJiraProjectKeyFromBaseline(baseline);
  const { storyKeys, epicKeys } = collectMappedJiraKeys(baseline.jiraIdMaps);

  const storyKeySet = new Set(storyKeys.map((k) => k.trim().toUpperCase()));
  const epicKeySet = new Set(epicKeys.map((k) => k.trim().toUpperCase()));
  const storyIssues = jiraIssues.filter((issue) =>
    storyKeySet.has((issue.jira_key ?? "").trim().toUpperCase()),
  );
  const epicIssues = jiraIssues.filter((issue) =>
    epicKeySet.has((issue.jira_key ?? "").trim().toUpperCase()),
  );

  const { changes, newInJira, missingInJira, unchangedCount } = compareJiraWithDbBaseline(
    storyIssues,
    baseline.storyBaselines,
    baseline.jiraIdMaps,
  );

  let warning: string | null = externalWarning ?? null;
  if (!warning && jiraIssues.length === 0 && (storyKeys.length > 0 || epicKeys.length > 0)) {
    const siteHint = resolveJiraSiteUrlFromBaseline(baseline);
    warning =
      `No mapped Jira issues found for this project (${storyKeys.length + epicKeys.length} keys requested). ` +
      (siteHint
        ? `Verify the issues still exist on ${siteHint}.`
        : "Verify jiraIdMaps and that issues still exist in Jira.");
  }

  const jiraFetchStatus: ScopeCreepJiraFetchResult["jiraFetchStatus"] =
    jiraIssues.length > 0 ? "success" : warning ? "warning" : "empty";

  return {
    jiraProjectKey,
    fetchMode: "mapped_keys",
    storyIssues,
    epicIssues,
    allIssues: jiraIssues,
    storyKeys,
    epicKeys,
    mappedStoryKeysCount: storyKeys.length,
    mappedEpicKeysCount: epicKeys.length,
    jiraStoriesCount: storyIssues.length,
    jiraEpicsCount: epicIssues.length,
    dbBaselineStoriesCount: baseline.storyCount,
    dbBaselineEpicsCount: baseline.epicCount,
    changes,
    newInJira,
    missingInJira,
    unchangedCount,
    jiraFetchStatus,
    warning,
  };
}

/** Fetch mapped Jira issues using the signed-in user's OAuth / API token (same path as jira-push). */
export async function fetchScopeCreepJiraWithAuth(
  baseline: ScopeCreepBaseline,
  auth: JiraRemoteAuth,
  options?: { preferredSiteUrl?: string },
): Promise<ScopeCreepJiraFetchResult> {
  const { allKeys } = collectMappedJiraKeys(baseline.jiraIdMaps);
  if (allKeys.length === 0) {
    throw new Error("No Jira mappings for this project");
  }

  const preferredSiteUrl = options?.preferredSiteUrl ?? resolveJiraSiteUrlFromBaseline(baseline);
  const jiraProjectKey = resolveJiraProjectKeyFromBaseline(baseline);
  const jiraIssues = await fetchJiraMappedIssuesForScopeCreep(auth, jiraProjectKey, allKeys, {
    preferredSiteUrl,
  });

  let warning: string | null = null;
  if (jiraIssues.length === 0) {
    const siteHint = auth.jiraBaseUrl ?? preferredSiteUrl;
    warning =
      `No mapped Jira issues found for this project (${allKeys.length} keys requested). ` +
      (siteHint
        ? `Verify the issues still exist on ${siteHint}.`
        : "Verify jiraIdMaps and that issues still exist in Jira.");
  }

  return buildScopeCreepJiraFetchResult(baseline, jiraIssues, warning);
}

/** Build ordered Jira auth attempts: DB OAuth first (deploy-safe), then browser Bearer. */
export async function buildScopeCreepJiraAuthsForRequest(options: {
  bearer?: string | null;
  userId?: string | null;
  preferredSiteUrl?: string;
}): Promise<JiraRemoteAuth[]> {
  const auths: JiraRemoteAuth[] = [];
  const seenOAuthCloud = new Set<string>();
  const seenBasic = new Set<string>();

  const pushAuth = (auth: JiraRemoteAuth) => {
    if (auth.kind === "oauth") {
      if (seenOAuthCloud.has(auth.cloudId)) return;
      seenOAuthCloud.add(auth.cloudId);
    } else {
      const key = `${auth.jiraBaseUrl}|${auth.email}`;
      if (seenBasic.has(key)) return;
      seenBasic.add(key);
    }
    auths.push(auth);
  };

  if (options.userId) {
    const dbAuth = await getJiraRemoteAuth(options.userId);
    if (dbAuth) {
      if (dbAuth.kind === "oauth") {
        try {
          pushAuth(
            await jiraRemoteAuthFromAccessToken(dbAuth.accessToken, {
              preferredCloudId: dbAuth.cloudId,
              preferredSiteUrl: options.preferredSiteUrl,
              userId: options.userId,
            }),
          );
        } catch {
          /* skip invalid stored OAuth */
        }
      } else {
        pushAuth(dbAuth);
      }
    }
  }

  if (options.bearer?.trim()) {
    try {
      pushAuth(
        await jiraRemoteAuthFromAccessToken(options.bearer.trim(), {
          preferredSiteUrl: options.preferredSiteUrl,
          userId: options.userId ?? undefined,
        }),
      );
    } catch {
      /* skip invalid Bearer */
    }
  }

  return auths;
}

/** Try each auth source until mapped Jira keys resolve (multi-site fallback per auth). */
export async function fetchScopeCreepJiraWithAuths(
  baseline: ScopeCreepBaseline,
  auths: JiraRemoteAuth[],
): Promise<ScopeCreepJiraFetchResult> {
  const { allKeys } = collectMappedJiraKeys(baseline.jiraIdMaps);
  if (allKeys.length === 0) {
    throw new Error("No Jira mappings for this project");
  }

  const preferredSiteUrl = resolveJiraSiteUrlFromBaseline(baseline);
  let lastSiteHint: string | undefined = preferredSiteUrl;

  for (const auth of auths) {
    if (auth.jiraBaseUrl) lastSiteHint = auth.jiraBaseUrl;
    const jiraProjectKey = resolveJiraProjectKeyFromBaseline(baseline);
    const jiraIssues = await fetchJiraMappedIssuesForScopeCreep(auth, jiraProjectKey, allKeys, {
      preferredSiteUrl,
    });
    if (jiraIssues.length > 0) {
      return buildScopeCreepJiraFetchResult(baseline, jiraIssues);
    }
  }

  const warning =
    `No mapped Jira issues found for this project (${allKeys.length} keys requested). ` +
    (lastSiteHint
      ? `Verify the issues still exist on ${lastSiteHint} and that Jira is connected for that site.`
      : "Verify jiraIdMaps, connect Jira in Settings, and confirm issues exist in Jira.");

  return buildScopeCreepJiraFetchResult(baseline, [], warning);
}

export async function fetchScopeCreepJiraLive(
  baseline: ScopeCreepBaseline,
): Promise<ScopeCreepJiraFetchResult> {
  const jiraProjectKey = resolveJiraProjectKeyFromBaseline(baseline);
  const { allKeys } = collectMappedJiraKeys(baseline.jiraIdMaps);

  if (allKeys.length === 0) {
    throw new Error("No Jira mappings for this project");
  }

  const fetchUrl = jiraSyncAgentEndpoint("/fetch-and-sync");
  const response = await fetch(fetchUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      project_id: baseline.id,
      jira_project_key: jiraProjectKey,
      jira_keys: allKeys,
    }),
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(
      `Jira Sync Agent error (${response.status} at ${fetchUrl}): ${errBody}`,
    );
  }

  const result = await response.json();
  const jiraIssues: JiraIssueRow[] = Array.isArray(result.changes) ? result.changes : [];
  const agentWarning = typeof result.warning === "string" ? result.warning : null;

  return buildScopeCreepJiraFetchResult(baseline, jiraIssues, agentWarning);
}

export function toScopeCreepJiraApiResponse(result: ScopeCreepJiraFetchResult) {
  return {
    success: true,
    jiraProjectKey: result.jiraProjectKey,
    fetchMode: result.fetchMode,
    authMode: result.authMode ?? null,
    resolvedSiteUrl: result.resolvedSiteUrl ?? null,
    jiraStoriesCount: result.jiraStoriesCount,
    jiraEpicsCount: result.jiraEpicsCount,
    dbBaselineStoriesCount: result.dbBaselineStoriesCount,
    dbBaselineEpicsCount: result.dbBaselineEpicsCount,
    mappedStoryKeysCount: result.mappedStoryKeysCount,
    mappedEpicKeysCount: result.mappedEpicKeysCount,
    changesDetected: result.changes.length,
    changes: result.changes,
    newInJira: result.newInJira,
    missingInJira: result.missingInJira,
    unchangedCount: result.unchangedCount,
    newInJiraCount: result.newInJira.length,
    missingInJiraCount: result.missingInJira.length,
    jiraFetchStatus: result.jiraFetchStatus,
    warning: result.warning,
    jiraFetchWarning: result.warning,
    /** Passed back on session create to skip a second live Jira fetch. */
    storyIssues: result.storyIssues,
    epicIssues: result.epicIssues,
  };
}

/** Reconstruct fetch result from Start-page payload (avoids duplicate Jira round-trip). */
export function scopeCreepJiraResultFromClientPayload(
  payload: unknown,
  baseline: ScopeCreepBaseline,
): ScopeCreepJiraFetchResult | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  if (p.jiraFetchStatus !== "success") return null;
  if (!Array.isArray(p.storyIssues)) return null;

  const storyIssues = p.storyIssues as JiraIssueRow[];
  const epicIssues = Array.isArray(p.epicIssues) ? (p.epicIssues as JiraIssueRow[]) : [];
  const changes = Array.isArray(p.changes)
    ? (p.changes as ScopeCreepJiraFetchResult["changes"])
    : [];

  return {
    jiraProjectKey:
      typeof p.jiraProjectKey === "string" ? p.jiraProjectKey : resolveJiraProjectKeyFromBaseline(baseline),
    fetchMode: "mapped_keys",
    storyIssues,
    epicIssues,
    allIssues: [...storyIssues, ...epicIssues],
    storyKeys: collectMappedJiraKeys(baseline.jiraIdMaps).storyKeys,
    epicKeys: collectMappedJiraKeys(baseline.jiraIdMaps).epicKeys,
    mappedStoryKeysCount:
      typeof p.mappedStoryKeysCount === "number"
        ? p.mappedStoryKeysCount
        : collectMappedJiraKeys(baseline.jiraIdMaps).storyKeys.length,
    mappedEpicKeysCount:
      typeof p.mappedEpicKeysCount === "number"
        ? p.mappedEpicKeysCount
        : collectMappedJiraKeys(baseline.jiraIdMaps).epicKeys.length,
    jiraStoriesCount:
      typeof p.jiraStoriesCount === "number" ? p.jiraStoriesCount : storyIssues.length,
    jiraEpicsCount: typeof p.jiraEpicsCount === "number" ? p.jiraEpicsCount : epicIssues.length,
    dbBaselineStoriesCount:
      typeof p.dbBaselineStoriesCount === "number" ? p.dbBaselineStoriesCount : baseline.storyCount,
    dbBaselineEpicsCount:
      typeof p.dbBaselineEpicsCount === "number" ? p.dbBaselineEpicsCount : baseline.epicCount,
    changes,
    newInJira: Array.isArray(p.newInJira) ? (p.newInJira as ScopeCreepJiraFetchResult["newInJira"]) : [],
    missingInJira: Array.isArray(p.missingInJira)
      ? (p.missingInJira as ScopeCreepJiraFetchResult["missingInJira"])
      : [],
    unchangedCount: typeof p.unchangedCount === "number" ? p.unchangedCount : 0,
    jiraFetchStatus: "success",
    warning: typeof p.warning === "string" ? p.warning : null,
  };
}
