/**
 * Behave JSON (json / json.pretty) is a top-level array of feature objects.
 * Accept that shape and a few defensive fallbacks.
 */
export function getBehaveFeatureList(reportData) {
  if (reportData == null) return [];
  if (Array.isArray(reportData)) return reportData;
  if (Array.isArray(reportData.features)) return reportData.features;
  return [];
}

function isScenarioElement(el) {
  if (!el) return false;
  if (el.type === 'background') return false;
  if (el.type && el.type !== 'scenario') return false;
  return Boolean(el.name);
}

export function aggregateScenarioStats(featureList) {
  let total = 0;
  let passed = 0;
  let failed = 0;
  for (const feature of featureList) {
    for (const el of feature.elements || []) {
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

export function basenameFromBehaveLocation(location) {
  if (!location || typeof location !== 'string') return '';
  const filePart = location.split(':')[0].trim();
  const norm = filePart.replace(/\\/g, '/');
  const parts = norm.split('/');
  return parts[parts.length - 1] || '';
}

/** Basename of the `.feature` file from a Behave JSON feature object (matches `story.features[].fileName`). */
export function behaveFeatureLocationBasename(feature) {
  return basenameFromBehaveLocation(feature?.location);
}

/** Collect `.feature` basenames from stories under one epic (matches Behave `feature.location` basename). */
export function collectFeatureBasenamesFromEpic(epic) {
  if (!epic || !Array.isArray(epic.stories)) return null;
  const s = new Set();
  for (const st of epic.stories) {
    for (const ft of st.features || []) {
      if (ft?.fileName) s.add(String(ft.fileName));
    }
  }
  return s.size > 0 ? s : null;
}

/**
 * Behave JSON features that belong to the given epic (by story feature file names).
 * If epic is null or has no feature files to match, returns the full list.
 */
export function filterBehaveFeaturesForEpic(featureList, epic) {
  if (!Array.isArray(featureList) || !featureList.length) return [];
  if (!epic) return featureList;
  const basenames = collectFeatureBasenamesFromEpic(epic);
  if (!basenames) return featureList;
  const scoped = featureList.filter((f) => {
    const bn = behaveFeatureLocationBasename(f);
    return bn && basenames.has(bn);
  });
  return scoped.length > 0 ? scoped : featureList;
}

/**
 * Key for joining Behave JSON to parsed Gherkin: basename must match
 * `story.features[].fileName` and Behave `feature.location` (same as mergeTestExecutionIntoHierarchy).
 */
export function behaveScenarioReportKey(fileBasename, scenarioName) {
  return `${String(fileBasename || '')}\u0000${String(scenarioName || '')}`;
}

/**
 * For each feature file in a Behave feature object, count scenario pass/fail.
 */
function perFileScenarioStats(feature) {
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

/**
 * Attach per-story `testExecution` (pass/fail totals) by matching .feature basenames
 * in the Behave report to `story.features[].fileName`. Generation `status` is unchanged.
 */
export function mergeTestExecutionIntoHierarchy(bulkHierarchy, featureList) {
  if (!Array.isArray(bulkHierarchy) || bulkHierarchy.length === 0) return bulkHierarchy;
  if (!Array.isArray(featureList) || featureList.length === 0) {
    return bulkHierarchy.map((epic) => ({
      ...epic,
      stories: (epic.stories || []).map((s) => {
        const { testExecution, ...rest } = s;
        return rest;
      }),
    }));
  }

  const fileMap = new Map();
  for (const feature of featureList) {
    const { basename, passed, failed, total } = perFileScenarioStats(feature);
    if (!basename) continue;
    const prev = fileMap.get(basename) || { passed: 0, failed: 0, total: 0 };
    fileMap.set(basename, {
      passed: prev.passed + passed,
      failed: prev.failed + failed,
      total: prev.total + total,
    });
  }

  return bulkHierarchy.map((epic) => ({
    ...epic,
    stories: (epic.stories || []).map((story) => {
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
  }));
}

/**
 * For FeaturePreview / hierarchy: (feature basename, scenario name) → status; excludes background elements.
 */
export function buildScenarioStatusMapFromReport(featureList) {
  const map = {};
  for (const feature of featureList) {
    const basename = basenameFromBehaveLocation(feature.location);
    if (!basename) continue;
    for (const el of feature.elements || []) {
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
