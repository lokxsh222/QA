/** Behave JSON helpers — ported from QA-Agent-Frontend/src/utils/behaveReport.js */

import { buildScenarioLabel } from '@/lib/behaveStreamScenarioParser';

export function getBehaveFeatureList(reportData: unknown): unknown[] {
  if (reportData == null) return [];
  if (Array.isArray(reportData)) return reportData;
  if (typeof reportData === 'object' && reportData !== null && Array.isArray((reportData as { features?: unknown[] }).features)) {
    return (reportData as { features: unknown[] }).features;
  }
  return [];
}

function isScenarioElement(el: { type?: string; name?: string } | null): boolean {
  if (!el) return false;
  if (el.type === 'background') return false;
  if (!el.name) return false;
  if (el.type == null || el.type === '') return true;
  const t = String(el.type).toLowerCase();
  return t === 'scenario' || t === 'scenario_outline';
}

export function listScenarioLabelsFromBehaveReport(reportData: unknown, status: 'passed' | 'failed'): string[] {
  const features = getBehaveFeatureList(reportData);
  const out: string[] = [];
  for (const feature of features) {
    const f = feature as { name?: string; elements?: { type?: string; name?: string; status?: string }[] };
    for (const el of f.elements || []) {
      if (!isScenarioElement(el)) continue;
      const st = (el.status || '').toLowerCase();
      if (status === 'passed' && st !== 'passed') continue;
      if (status === 'failed' && st !== 'failed' && st !== 'error') continue;
      const featureName = (f.name || '').trim() || 'Feature';
      out.push(`${featureName} — ${el.name}`);
    }
  }
  return out;
}

export function aggregateScenarioStats(featureList: unknown[]) {
  let total = 0;
  let passed = 0;
  let failed = 0;
  for (const feature of featureList) {
    const f = feature as { elements?: { status?: string; type?: string; name?: string }[] };
    for (const el of f.elements || []) {
      if (!isScenarioElement(el)) continue;
      const st = (el.status || 'unknown').toLowerCase();
      total += 1;
      if (st === 'passed') passed += 1;
      else if (st === 'failed' || st === 'error') failed += 1;
    }
  }
  const successRate = total > 0 ? Math.round((passed / total) * 100) : 0;
  return { total, passed, failed, success_rate: successRate };
}

export function basenameFromBehaveLocation(location: string | undefined): string {
  if (!location || typeof location !== 'string') return '';
  const filePart = location.split(':')[0].trim();
  const norm = filePart.replace(/\\/g, '/');
  const parts = norm.split('/');
  return parts[parts.length - 1] || '';
}

export function behaveFeatureLocationBasename(feature: { location?: string }): string {
  return basenameFromBehaveLocation(feature?.location);
}

export function collectFeatureBasenamesFromEpic(epic: unknown) {
  if (!epic || typeof epic !== 'object') return null;
  const e = epic as { stories?: { features?: { fileName?: string }[] }[] };
  if (!Array.isArray(e.stories)) return null;
  const s = new Set<string>();
  for (const st of e.stories) {
    for (const ft of st.features || []) {
      if (ft?.fileName) s.add(String(ft.fileName));
    }
  }
  return s.size > 0 ? s : null;
}

export function filterBehaveFeaturesForEpic(featureList: unknown[], epic: { stories?: unknown[] } | null) {
  if (!Array.isArray(featureList) || !featureList.length) return [];
  if (!epic) return featureList;
  const basenames = collectFeatureBasenamesFromEpic(epic);
  if (!basenames) return featureList;
  const scoped = featureList.filter((f) => {
    const bn = behaveFeatureLocationBasename(f as { location?: string });
    return bn && basenames.has(bn);
  });
  return scoped.length > 0 ? scoped : featureList;
}

/** Behave JSON `features` rows that belong to one story (by generated feature file basenames in hierarchy). */
export function filterBehaveFeaturesForStory(
  hierarchy: unknown[],
  storyId: string,
  featureList: unknown[]
): unknown[] {
  const sid = String(storyId || '').trim();
  if (!sid || !Array.isArray(featureList) || featureList.length === 0) return [];

  const basenames = new Set<string>();
  for (const epic of hierarchy || []) {
    const e = epic as { stories?: { storyId?: string; features?: { fileName?: string }[] }[] };
    for (const st of e.stories || []) {
      if (String(st.storyId || '').trim() !== sid) continue;
      for (const ft of st.features || []) {
        if (ft?.fileName) basenames.add(String(ft.fileName).trim());
      }
    }
  }
  if (basenames.size === 0) return [];

  return featureList.filter((f) => {
    const bn = behaveFeatureLocationBasename(f as { location?: string });
    return bn && basenames.has(bn);
  });
}

export function behaveScenarioReportKey(fileBasename: string, scenarioName: string): string {
  return `${String(fileBasename || '')}\u0000${String(scenarioName || '')}`;
}

function perFileScenarioStats(feature: { elements?: { status?: string; type?: string; name?: string }[]; location?: string }) {
  let p = 0;
  let f = 0;
  let t = 0;
  for (const el of feature.elements || []) {
    if (!isScenarioElement(el)) continue;
    const st = (el.status || 'unknown').toLowerCase();
    t += 1;
    if (st === 'passed') p += 1;
    else if (st === 'failed' || st === 'error') f += 1;
  }
  const base = basenameFromBehaveLocation(feature.location);
  return { basename: base, passed: p, failed: f, total: t };
}

export function mergeTestExecutionIntoHierarchy(
  bulkHierarchy: unknown[],
  featureList: unknown[]
): unknown[] {
  if (!Array.isArray(bulkHierarchy) || bulkHierarchy.length === 0) return bulkHierarchy;
  if (!Array.isArray(featureList) || featureList.length === 0) {
    return bulkHierarchy.map((epic) => {
      const e = epic as { stories?: Record<string, unknown>[] };
      return {
        ...e,
        stories: (e.stories || []).map((s) => {
          const { testExecution: _t, ...rest } = s;
          return rest;
        }),
      };
    });
  }

  const fileMap = new Map<string, { passed: number; failed: number; total: number }>();
  for (const feature of featureList) {
    const { basename, passed, failed, total } = perFileScenarioStats(feature as { elements?: never[]; location?: string });
    if (!basename) continue;
    const prev = fileMap.get(basename) || { passed: 0, failed: 0, total: 0 };
    fileMap.set(basename, {
      passed: prev.passed + passed,
      failed: prev.failed + failed,
      total: prev.total + total,
    });
  }

  return bulkHierarchy.map((epic) => {
    const e = epic as {
      stories?: {
        features?: { fileName?: string }[];
        storyId?: string;
        key?: string;
        testExecution?: unknown;
      }[];
    };
    return {
      ...e,
      stories: (e.stories || []).map((story) => {
        const fileNames = new Set(
          (story.features || []).map((ft) => (ft && ft.fileName ? String(ft.fileName) : '')).filter(Boolean)
        );
        let tp = 0;
        let tf = 0;
        let tt = 0;
        for (const fn of fileNames) {
          const s = fileMap.get(fn);
          if (s) {
            tp += s.passed;
            tf += s.failed;
            tt += s.total;
          }
        }
        if (tt === 0) {
          return story;
        }
        const testExecution = {
          total: tt,
          passed: tp,
          failed: tf,
          status: tf > 0 ? 'failed' : tp + tf === tt && tt > 0 ? 'passed' : 'unknown',
        };
        return { ...story, testExecution };
      }),
    };
  });
}

export function buildScenarioStatusMapFromReport(featureList: unknown[]) {
  const map: Record<string, { status: string; steps: unknown[] }> = {};
  for (const feature of featureList) {
    const f = feature as { location?: string; elements?: { status?: string; type?: string; name?: string; steps?: unknown[] }[] };
    const basename = basenameFromBehaveLocation(f.location);
    if (!basename) continue;
    for (const el of f.elements || []) {
      if (!isScenarioElement(el)) continue;
      const name = el.name;
      if (!name) continue;
      map[behaveScenarioReportKey(basename, name)] = {
        status: (el.status || 'unknown').toLowerCase(),
        steps: el.steps || [],
      };
    }
  }
  return map;
}

/** Deep-ish clone sufficient for Mutating Behave JSON (plain data only). */
function cloneBehaveJson(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  try {
    return JSON.parse(JSON.stringify(value)) as unknown;
  } catch {
    return value;
  }
}

function mutateFeatureListForScenarioPatch(features: unknown[], patchByKey: Map<string, unknown>): void {
  for (const feature of features) {
    const f = feature as {
      location?: string;
      elements?: Record<string, unknown>[];
    };
    const basename = basenameFromBehaveLocation(f.location);
    if (!basename) continue;
    const elements = f.elements;
    if (!Array.isArray(elements)) continue;
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      if (!el || typeof el !== 'object') continue;
      if (!isScenarioElement(el)) continue;
      const name = (el as { name?: string }).name;
      if (!name) continue;
      const replacement = patchByKey.get(behaveScenarioReportKey(basename, name));
      if (replacement !== undefined) {
        elements[i] = cloneBehaveJson(replacement) as Record<string, unknown>;
      }
    }
  }
}

/**
 * Overlay scenario outcomes from a partial Behave rerun onto a full-report snapshot.
 * Keys scenarios by `(feature_file_basename)\\0scenario_name` — same as `-n` name matching scope.
 *
 * Duplicate scenario titles across different `.feature` files collide on key; Behave `-n` has the same limitation.
 */
/**
 * Merge two Behave JSON payloads by concatenating feature entries (sequential multi-story runs each overwrite the session report).
 * Deduplicates by `feature.location` when both are present.
 */
export function mergeBehaveReportsConcatFeatures(prev: unknown | null, next: unknown | null): unknown {
  const nextFeatures = getBehaveFeatureList(next ?? []);
  if (prev == null) {
    return next == null ? null : cloneBehaveJson(next);
  }
  if (nextFeatures.length === 0) {
    return cloneBehaveJson(prev);
  }

  const prevFeatures = getBehaveFeatureList(prev);
  const seenLoc = new Set<string>();
  for (const f of prevFeatures) {
    const loc = String((f as { location?: string }).location || '').trim();
    if (loc) seenLoc.add(loc);
  }

  const merged: unknown[] = [...prevFeatures.map((x) => cloneBehaveJson(x)) as unknown[]];
  for (const f of nextFeatures) {
    const loc = String((f as { location?: string }).location || '').trim();
    if (loc && seenLoc.has(loc)) continue;
    if (loc) seenLoc.add(loc);
    merged.push(cloneBehaveJson(f));
  }

  if (Array.isArray(prev)) {
    return merged;
  }
  if (typeof prev === 'object' && prev !== null && Array.isArray((prev as { features?: unknown[] }).features)) {
    return { ...cloneBehaveJson(prev) as Record<string, unknown>, features: merged };
  }
  return merged;
}

export function applyBehaveReportScenarioPatch(baseReport: unknown, patchReport: unknown): unknown {
  const patchFeatures = getBehaveFeatureList(patchReport);
  const patchByKey = new Map<string, unknown>();

  for (const feature of patchFeatures) {
    const f = feature as { location?: string; elements?: unknown[] };
    const basename = basenameFromBehaveLocation(f.location);
    if (!basename) continue;
    for (const el of f.elements || []) {
      if (!el || typeof el !== 'object') continue;
      if (!isScenarioElement(el)) continue;
      const name = (el as { name?: string }).name;
      if (!name) continue;
      patchByKey.set(behaveScenarioReportKey(basename, name), el);
    }
  }

  if (patchByKey.size === 0) {
    return baseReport == null ? patchReport : cloneBehaveJson(baseReport);
  }

  if (baseReport == null) {
    return cloneBehaveJson(patchReport);
  }

  const baseClone = cloneBehaveJson(baseReport);

  if (Array.isArray(baseClone)) {
    mutateFeatureListForScenarioPatch(baseClone, patchByKey);
    return baseClone;
  }

  if (typeof baseClone === 'object' && baseClone !== null && Array.isArray((baseClone as { features?: unknown[] }).features)) {
    mutateFeatureListForScenarioPatch((baseClone as { features: unknown[] }).features, patchByKey);
    return baseClone;
  }

  return baseClone;
}

/** Build Behave json.pretty-shaped features from a Web App (Playwright) stream parser snapshot. */
export function buildBehaveReportFromWebAppRun(opts: {
  sessionId: string;
  storyId: string;
  bulkHierarchy: unknown[];
  passedScenarioLabels: string[];
  failedScenarioLabels: string[];
}): unknown[] {
  const sid = String(opts.sessionId || '').trim();
  const storyId = String(opts.storyId || '').trim();
  if (!sid || !storyId) return [];

  const passedSet = new Set(opts.passedScenarioLabels);
  const failedSet = new Set(opts.failedScenarioLabels);
  const featuresByFile = new Map<
    string,
    { name: string; location: string; elements: { type: string; name: string; status: string; steps: unknown[] }[] }
  >();

  for (const epic of opts.bulkHierarchy || []) {
    const e = epic as {
      stories?: {
        storyId?: string;
        features?: { fileName?: string; parsedFeatures?: { name?: string; scenarios?: { name?: string }[] }[] }[];
      }[];
    };
    for (const story of e.stories || []) {
      if (String(story.storyId || '').trim() !== storyId) continue;
      for (const mf of story.features || []) {
        const fileName = String(mf.fileName || 'generated.feature').trim() || 'generated.feature';
        const location = `features/${sid}/${storyId}/${fileName}`;
        for (const fe of mf.parsedFeatures || []) {
          const featureName = String(fe.name || '').trim() || 'Feature';
          let bucket = featuresByFile.get(fileName);
          if (!bucket) {
            bucket = { name: featureName, location, elements: [] };
            featuresByFile.set(fileName, bucket);
          } else if (featureName && bucket.name === 'Feature') {
            bucket.name = featureName;
          }
          for (const sc of fe.scenarios || []) {
            const scenarioName = String(sc.name || '').trim();
            if (!scenarioName) continue;
            const label = buildScenarioLabel(featureName, scenarioName);
            const inPassed = passedSet.has(label);
            const inFailed = failedSet.has(label);
            if (!inPassed && !inFailed) continue;
            bucket.elements.push({
              type: 'scenario',
              name: scenarioName,
              status: inFailed ? 'failed' : 'passed',
              steps: [{ name: 'Web App Playwright run', result: { status: inFailed ? 'failed' : 'passed', duration: 0 } }],
            });
          }
        }
      }
    }
  }

  return [...featuresByFile.values()];
}
