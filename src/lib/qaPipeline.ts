import type { GherkinFeature, GherkinScenario } from '@/lib/gherkin';
import { listScenarioLabelsFromBehaveReport } from '@/lib/behaveReport';
import { parseGherkin, serializeGherkin } from '@/lib/gherkin';
import {
  classificationFromTags,
  type ScenarioKind,
} from '@/lib/refinementTargetTypes';

export interface GenerationItem {
  jira_story_id: string;
  jira_internal_id?: string | null;
  key?: string;
  id?: string | null;
  summary?: string | null;
  description?: string | null;
  epic_id?: string | null;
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
  testing_url: string;
}

export function humanizeFetchError(message: string | undefined): string {
  const m = message || '';
  if (m === 'Failed to fetch' || m === 'NetworkError when attempting to fetch resource.') {
    return 'Could not reach the API server. Check that the QA backend is running and VITE_API_BASE / the dev proxy points at it.';
  }
  return m || 'Failed';
}

export function buildUserTextFromItem(item: GenerationItem): string {
  const parts: string[] = [];
  if (item.summary) parts.push(`Summary: ${item.summary}`);
  if (item.description) parts.push(`Description:\n${item.description}`);
  if (item.acceptance_criteria) parts.push(`Acceptance criteria:\n${item.acceptance_criteria}`);
  if (parts.length === 0) return `Story: ${item.jira_story_id || item.key || 'unnamed'}`;
  return parts.join('\n\n');
}

export function buildGenerationItemForStoryKey(
  storyKey: string,
  jiraStories: GenerationItem[],
  storyTestUrls: Record<string, string>,
  testUrl: string
): GenerationItem {
  const storyData = (jiraStories || []).find((item) => item.key === storyKey) || ({} as GenerationItem);
  const resolvedTestingUrl = (storyTestUrls?.[storyKey] || testUrl || '').trim();
  return {
    jira_story_id: storyData.key || storyKey,
    jira_internal_id: storyData.id ?? null,
    key: storyData.key || storyKey,
    id: storyData.id ?? null,
    summary: storyData.summary ?? null,
    description: storyData.description ?? null,
    epic_id: storyData.epic_key ?? storyData.epic_id ?? null,
    epic_key: storyData.epic_key ?? null,
    status: storyData.status ?? null,
    priority: storyData.priority ?? null,
    labels: storyData.labels || [],
    assignee: storyData.assignee ?? null,
    reporter: storyData.reporter ?? null,
    created: storyData.created ?? null,
    updated: storyData.updated ?? null,
    issue_type: storyData.issue_type ?? null,
    acceptance_criteria: storyData.acceptance_criteria ?? null,
    testing_url: resolvedTestingUrl,
  };
}

/** Prefer stored parse; fall back to parsing raw Gherkin `content` (e.g. after reload). */
export function parsedFeaturesForMappedFile(mf: {
  content?: string;
  parsedFeatures?: GherkinFeature[];
}): GherkinFeature[] {
  const parsed = mf.parsedFeatures;
  if (Array.isArray(parsed) && parsed.some((f) => (f.scenarios?.length || 0) > 0)) {
    return parsed;
  }
  const content = typeof mf.content === 'string' ? mf.content : '';
  if (!content.trim()) return [];
  return parseGherkin(content);
}

export function mapOutputFilesToRunResult(
  item: GenerationItem,
  files: { path?: string; content?: string }[],
  extras: { qaReuseSummary?: unknown; coverageAnalysis?: unknown } = {}
): {
  item: GenerationItem;
  ok: boolean;
  mappedStory: Record<string, unknown>;
  flat: unknown[];
  scCount: number;
  stCount: number;
  qaReuseSummary: unknown;
} {
  const { qaReuseSummary = null, coverageAnalysis = null } = extras;
  const mappedFeatureFiles: { fileName: string; content: string; parsedFeatures: GherkinFeature[] }[] = [];
  let scCount = 0;
  let stCount = 0;
  const flatStory: unknown[] = [];
  const list = Array.isArray(files) ? files : [];
  for (const fileEntry of list) {
    const content = fileEntry?.content || '';
    const fileName = (fileEntry?.path && fileEntry.path.split('/').pop()) || 'feature.feature';
    let parsed = parseGherkin(content);
    if (parsed.length === 0 && content.trim()) {
      parsed = parseGherkin(content.replace(/^\uFEFF/, ''));
    }
    parsed.forEach((fe) => {
      const featureWithFile = { ...fe, fileName };
      flatStory.push(featureWithFile);
      scCount += fe.scenarios.length;
      fe.scenarios.forEach((scenario) => {
        stCount += scenario.steps.length;
      });
    });
    mappedFeatureFiles.push({ fileName, content, parsedFeatures: parsed });
  }
  return {
    item,
    ok: true,
    mappedStory: {
      storyId: item.jira_story_id,
      status: 'completed',
      message: '',
      features: mappedFeatureFiles,
      test_count: scCount,
      ...(coverageAnalysis && typeof coverageAnalysis === 'object' ? { coverage_analysis: coverageAnalysis } : {}),
    },
    flat: flatStory,
    scCount,
    stCount,
    qaReuseSummary,
  };
}

export function mergeStoryResultIntoBulkHierarchy(
  prevHierarchy: unknown[],
  item: GenerationItem,
  mappedStory: Record<string, unknown>
): unknown[] {
  const sid = String(item.jira_story_id || item.key || '');
  const epicId = item.epic_id || 'UNASSIGNED';
  const mergedStory = { ...mappedStory, storyId: (mappedStory.storyId as string) || sid };
  if (!sid || !Array.isArray(prevHierarchy) || prevHierarchy.length === 0) {
    return [{ epicId, stories: [mergedStory] }];
  }
  let found = false;
  const next = prevHierarchy.map((epic) => {
    const e = epic as { stories?: Record<string, unknown>[]; epicId?: string };
    const stories = Array.isArray(e.stories) ? e.stories : [];
    const ix = stories.findIndex((s) => String(s.storyId) === sid);
    if (ix === -1) return epic;
    found = true;
    const newStories = [...stories];
    newStories[ix] = { ...newStories[ix], ...mergedStory, storyId: sid };
    return { ...e, stories: newStories };
  });
  if (!found) {
    const eIx = next.findIndex((e) => (e as { epicId?: string }).epicId === epicId);
    if (eIx >= 0) {
      const e = next[eIx] as { stories?: unknown[] };
      const stories = [...(e.stories || []), mergedStory];
      next[eIx] = { ...e, stories };
    } else {
      next.push({ epicId, stories: [mergedStory] });
    }
  }
  return next;
}

export function aggregateScenarioStepCountsFromHierarchy(hierarchy: unknown[]) {
  let scenarioCount = 0;
  let stepCount = 0;
  let featureBlocks = 0;
  for (const epic of hierarchy || []) {
    const e = epic as { stories?: { features?: { parsedFeatures?: GherkinFeature[] }[] }[] };
    for (const story of e.stories || []) {
      for (const mf of story.features || []) {
        const parsed = mf.parsedFeatures || [];
        featureBlocks += parsed.length;
        parsed.forEach((fe) => {
          scenarioCount += fe.scenarios?.length || 0;
          fe.scenarios?.forEach((sc) => {
            stepCount += sc.steps?.length || 0;
          });
        });
      }
    }
  }
  return { featureBlocks, scenarioCount, stepCount };
}

/** Behave-executable scenario count for one story (parsed Gherkin in `bulkHierarchy`). */
export function aggregateScenarioCountForStory(hierarchy: unknown[], storyId: string): number {
  const sid = String(storyId || '').trim();
  if (!sid) return 0;
  let scenarioCount = 0;
  for (const epic of hierarchy || []) {
    const e = epic as { stories?: { storyId?: string; features?: { parsedFeatures?: GherkinFeature[] }[] }[] };
    for (const story of e.stories || []) {
      if (String(story.storyId || '').trim() !== sid) continue;
      for (const mf of story.features || []) {
        for (const fe of mf.parsedFeatures || []) {
          scenarioCount += fe.scenarios?.length || 0;
        }
      }
    }
  }
  return scenarioCount;
}

/** Map Behave feature file basename (e.g. `login.feature`) to workspace `storyId` using generated hierarchy. */
export function storyKeyForFeatureBasename(hierarchy: unknown[], basename: string): string | null {
  const bn = String(basename || '').trim();
  if (!bn) return null;
  for (const epic of hierarchy || []) {
    const e = epic as { stories?: { storyId?: string; features?: { fileName?: string }[] }[] };
    for (const story of e.stories || []) {
      const sid = String(story.storyId || '').trim();
      if (!sid) continue;
      for (const ft of story.features || []) {
        const fn = String((ft && ft.fileName) || '').trim();
        if (!fn) continue;
        const leaf = fn.split(/[/\\]/).pop() || fn;
        if (leaf === bn || fn === bn || fn.endsWith(`/${bn}`) || fn.endsWith(`\\${bn}`)) {
          return sid;
        }
      }
    }
  }
  return null;
}

export function normalizePlannerScenarioLabelKey(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Scenario title suitable for Behave `-n`, from `"Feature — Scenario"` planner labels or plain titles. */
export function extractScenarioTitleFromPlannerLabel(label: string): string {
  const t = label.trim();
  const sep = ' — ';
  if (t.includes(sep)) {
    const rest = t.split(sep).slice(1).join(sep).trim();
    return rest || t;
  }
  return t;
}

/** Compare generated Gherkin plan labels to Behave JSON; return scenario titles absent from passed/failed. */
export function pendingScenarioTitlesNotInBehaveReport(
  reportData: unknown | null | undefined,
  plannedScenarioLabels: string[]
): string[] {
  if (reportData == null) return [];
  const passed = listScenarioLabelsFromBehaveReport(reportData, 'passed');
  const failed = listScenarioLabelsFromBehaveReport(reportData, 'failed');
  const done = new Set([...passed, ...failed].map(normalizePlannerScenarioLabelKey));
  const names: string[] = [];
  const seen = new Set<string>();
  for (const label of plannedScenarioLabels) {
    const lit = label.trim();
    if (!lit) continue;
    if (done.has(normalizePlannerScenarioLabelKey(lit))) continue;
    const title = extractScenarioTitleFromPlannerLabel(lit).trim();
    if (!title) continue;
    const k = title.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    names.push(title);
  }
  return names;
}

/** From `pendingScenarioTitlesNotInBehaveReport`, titles that belong to a given story (match generated Gherkin labels). */
export function gapScenarioTitlesForStory(gapTitles: string[], hierarchy: unknown[], storyId: string): string[] {
  const planned = listPlannedScenarioLabelsForStory(hierarchy, storyId);
  const allowed = new Set(
    planned.map((l) => extractScenarioTitleFromPlannerLabel(l).trim().toLowerCase()).filter(Boolean)
  );
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of gapTitles) {
    const k = t.trim().toLowerCase();
    if (!k || !allowed.has(k)) continue;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t.trim());
  }
  return out;
}

/** Stable ordered "Feature — Scenario" labels from generated Gherkin in the hierarchy (for queue hints in execute UI). */
export function listPlannedScenarioLabelsForStory(hierarchy: unknown[], storyId: string): string[] {
  const sid = String(storyId || '').trim();
  if (!sid) return [];
  const labels: string[] = [];
  for (const epic of hierarchy || []) {
    const e = epic as { stories?: { storyId?: string; features?: { parsedFeatures?: GherkinFeature[] }[] }[] };
    for (const story of e.stories || []) {
      if (String(story.storyId || '').trim() !== sid) continue;
      for (const mf of story.features || []) {
        for (const fe of mf.parsedFeatures || []) {
          const fname = (fe.name || '').trim() || 'Feature';
          for (const sc of fe.scenarios || []) {
            const sname = (sc.name || '').trim();
            if (!sname) continue;
            labels.push(`${fname} — ${sname}`);
          }
        }
      }
    }
  }
  return labels;
}

/** Checkbox list for Retest: one entry per Gherkin scenario across selected stories (deduped). */
export function listSanityRegressionItemsForStories(
  hierarchy: unknown[],
  storyKeys: string[]
): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  const seen = new Set<string>();
  for (const sk of storyKeys) {
    const sid = String(sk || '').trim();
    if (!sid) continue;
    const labels = listPlannedScenarioLabelsForStory(hierarchy, sid);
    labels.forEach((label, i) => {
      const dedupe = `${sid}\0${label}`;
      if (seen.has(dedupe)) return;
      seen.add(dedupe);
      out.push({ id: `sanity:${sid}:${i}`, label });
    });
  }
  return out;
}

/** Scenario titles for Behave `-n` from checked sanity rows (`Feature — Scenario` labels). */
export function scenarioNamesFromSanitySelection(
  sanityItems: { id: string; label: string }[],
  sanityIds: string[]
): string[] {
  const pick = new Set(sanityIds);
  const names: string[] = [];
  const seen = new Set<string>();
  for (const item of sanityItems) {
    if (!pick.has(item.id)) continue;
    const label = (item.label || '').trim();
    const scenarioPart = extractScenarioTitleFromPlannerLabel(label);
    const name = scenarioPart.trim() || label.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

/** Behave `-n` titles for one story only (sanity row ids are `sanity:<storyKey>:<index>`). */
export function scenarioNamesFromSanitySelectionForStory(
  sanityItems: { id: string; label: string }[],
  sanityIds: string[],
  storyKey: string
): string[] {
  const sid = String(storyKey || '').trim();
  if (!sid) return [];
  const pick = new Set(sanityIds);
  const prefix = `sanity:${sid}:`;
  const names: string[] = [];
  const seen = new Set<string>();
  for (const item of sanityItems) {
    if (!pick.has(item.id)) continue;
    if (!String(item.id).startsWith(prefix)) continue;
    const label = (item.label || '').trim();
    const scenarioPart = extractScenarioTitleFromPlannerLabel(label);
    const name = scenarioPart.trim() || label.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

export interface ScenarioFileRef {
  storyId: string;
  fileName: string;
  featureIndex: number;
  scenarioIndex: number;
}

export function serializedContentAfterScenarioReplace(
  parsedFeatures: GherkinFeature[],
  featureIndex: number,
  scenarioIndex: number,
  newScenario: GherkinScenario
): string {
  const cloned = structuredClone(parsedFeatures) as GherkinFeature[];
  const block = cloned[featureIndex];
  if (!block?.scenarios || scenarioIndex >= block.scenarios.length) {
    throw new Error('Invalid scenario coordinates for this feature file.');
  }
  block.scenarios[scenarioIndex] = newScenario;
  return serializeGherkin(cloned);
}

/** Update one story's mapped feature row by basename and replace file content + parsed tree. */
export function patchStoryFeatureFileInHierarchy(
  hierarchy: unknown[],
  storyId: string,
  fileName: string,
  newContent: string
): unknown[] {
  const parsedFeatures = parseGherkin(newContent);
  const sid = String(storyId).trim();
  const fname = String(fileName).trim();
  return hierarchy.map((epic) => {
    const e = epic as { epicId?: string; stories?: unknown[] };
    return {
      ...e,
      stories: (e.stories || []).map((storyRaw) => {
        const story = storyRaw as {
          storyId?: string;
          features?: { fileName?: string; content?: string; parsedFeatures?: GherkinFeature[] }[];
        };
        if (String(story.storyId) !== sid) return storyRaw;
        const nextFeatures = (story.features || []).map((mf) => {
          const base = String(mf.fileName || 'feature.feature').trim();
          if (base !== fname) return mf;
          return { ...mf, content: newContent, parsedFeatures };
        });
        return { ...story, features: nextFeatures };
      }),
    };
  });
}

/** Parsed feature blocks (`Feature:` ...) for one file row under a story. */
export function getMappedParsedFeaturesForFile(
  hierarchy: unknown[],
  storyId: string,
  fileName: string
): GherkinFeature[] | null {
  const sid = String(storyId).trim();
  const fname = String(fileName).trim();
  for (const epic of hierarchy || []) {
    const e = epic as {
      stories?: { storyId?: string; features?: { fileName?: string; parsedFeatures?: GherkinFeature[] }[] }[];
    };
    for (const story of e.stories || []) {
      if (String(story.storyId) !== sid) continue;
      for (const mf of story.features || []) {
        const base = String(mf.fileName || 'feature.feature').trim();
        if (base !== fname) continue;
        const p = mf.parsedFeatures;
        return Array.isArray(p) ? p : null;
      }
    }
  }
  return null;
}

/** Append refinement scenarios into existing Gherkin (dedupe by scenario title). */
export function mergeRefinementScenariosIntoFeatureContent(
  existingContent: string,
  newContent: string,
  targetTypes?: ScenarioKind[] | null
): string {
  const existing = parseGherkin(existingContent);
  const incoming = parseGherkin(newContent);
  if (!existing.length) return newContent;
  if (!incoming.length) return existingContent;

  const primary = existing[0];
  const newScenarios: GherkinScenario[] = [];
  for (const feat of incoming) {
    for (const sc of feat.scenarios || []) {
      if (targetTypes?.length) {
        const kind = classificationFromTags(sc.tags);
        if (!targetTypes.includes(kind)) continue;
      }
      newScenarios.push(sc);
    }
  }
  if (!newScenarios.length) return existingContent;

  const existingNames = new Set(
    (primary.scenarios || []).map((s) => String(s.name || '').trim().toLowerCase()).filter(Boolean)
  );
  for (const sc of newScenarios) {
    const key = String(sc.name || '').trim().toLowerCase();
    if (!key || existingNames.has(key)) continue;
    primary.scenarios.push(sc);
    existingNames.add(key);
  }
  return serializeGherkin(existing);
}

/** Feature file payloads for governance coverage (path + raw Gherkin content). */
export function extractFeatureFilesForStoryFromBulkHierarchy(
  hierarchy: unknown[],
  storyId: string
): { path: string; content: string }[] {
  const sid = String(storyId).trim();
  const out: { path: string; content: string }[] = [];
  for (const epic of hierarchy || []) {
    const e = epic as {
      stories?: { storyId?: string; features?: { fileName?: string; content?: string }[] }[];
    };
    for (const story of e.stories || []) {
      if (String(story.storyId) !== sid) continue;
      for (const mf of story.features || []) {
        const content = typeof mf.content === 'string' ? mf.content : '';
        if (!content.trim()) continue;
        const fileName = String(mf.fileName || 'generated.feature').trim() || 'generated.feature';
        out.push({ path: fileName, content });
      }
    }
  }
  return out;
}

/** Gherkin text for Web App POST /run when AKS pods do not share disk. */
export function primaryGeneratedFeatureContent(
  hierarchy: unknown[],
  storyId: string
): string | undefined {
  const files = extractFeatureFilesForStoryFromBulkHierarchy(hierarchy, storyId);
  const generated = files.find((f) => /generated\.feature$/i.test(f.path));
  const pick = generated || files[0];
  const content = pick?.content?.trim();
  return content || undefined;
}

/** Attach governance `coverage_analysis` to the matching story in bulkHierarchy (immutable). */
export function mergeCoverageAnalysisIntoStory(
  hierarchy: unknown[],
  storyId: string,
  coverageAnalysis: unknown
): unknown[] {
  const sid = String(storyId).trim();
  return hierarchy.map((epic) => {
    const e = epic as { stories?: unknown[] };
    return {
      ...e,
      stories: (e.stories || []).map((storyRaw) => {
        const story = storyRaw as { storyId?: string };
        if (String(story.storyId) !== sid) return storyRaw;
        return { ...story, coverage_analysis: coverageAnalysis };
      }),
    };
  });
}

export function flattenFeaturesFromBulkHierarchy(hierarchy: unknown[]): unknown[] {
  const flat: unknown[] = [];
  for (const epic of hierarchy || []) {
    const e = epic as {
      stories?: { features?: { parsedFeatures?: GherkinFeature[]; fileName?: string }[] }[];
    };
    for (const story of e.stories || []) {
      for (const mf of story.features || []) {
        const parsed = mf.parsedFeatures || [];
        const fileName = mf.fileName || 'feature.feature';
        parsed.forEach((fe) => {
          flat.push({ ...fe, fileName });
        });
      }
    }
  }
  return flat;
}

export function storyKeysEligibleForDbSave(bulkHierarchy: unknown[]): string[] {
  const keys = (bulkHierarchy || []).flatMap((epic) => {
    const e = epic as { stories?: { status?: string; storyId?: string; testExecution?: { total?: number } }[] };
    return (e.stories || [])
      .filter(
        (s) =>
          s &&
          s.status === 'completed' &&
          s.storyId &&
          s.testExecution &&
          Number(s.testExecution.total) > 0
      )
      .map((s) => String(s.storyId).trim())
      .filter(Boolean);
  });
  return Array.from(new Set(keys));
}
