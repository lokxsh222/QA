/** Live Behave stdout/stderr → scenario pass/fail counts (from QA-Agent-Frontend ExecuteStepPanel). */

export function buildScenarioLabel(featureName: string, scenarioTitle: string): string {
  const f = featureName.trim();
  const s = scenarioTitle.trim();
  if (f && s) return `${f} — ${s}`;
  return s || f || 'Scenario';
}

type ScenarioStreamState = {
  active: boolean;
  scenarioFailed: boolean;
  completedPass: number;
  completedFail: number;
  /** True when log looks like a scenario/step is executing (Behave "Running …" without a prior Scenario: line). */
  stepPulse: boolean;
  /**
   * Upper bound on scenarios in this run, parsed from Behave summary lines (e.g. "4 scenarios passed, 0 failed").
   * When hierarchy over-counts, this reconciles queue/progress with actual execution.
   */
  summaryScenarioCap: number;
  /** Last Feature: title seen in the stream (Behave often prefixes lines with "Running:"). */
  lastFeatureName: string;
  /** Title of the scenario currently open (from Scenario: / Scenario Outline:). */
  currentScenarioTitle: string;
  /** Scenario labels completed with pass (same order as Behave ran when parseable). */
  passedScenarioLabels: string[];
  /** Scenario labels completed with fail. */
  failedScenarioLabels: string[];
};

function applySummaryLineOverrides(trimmed: string, state: ScenarioStreamState) {
  /** Behave summary shape: "5 scenarios passed, 1 failed, 0 skipped" (failed count has no "scenario" prefix). */
  const scenarioComma = trimmed.match(/(\d+)\s+scenarios?\s+passed(?:\s*,\s*(\d+)\s+failed)?(?:\s*,\s*\d+\s+skipped)?/i);
  if (scenarioComma) {
    const p = parseInt(scenarioComma[1], 10);
    const f = scenarioComma[2] != null && scenarioComma[2] !== '' ? parseInt(scenarioComma[2], 10) : 0;
    if (Number.isFinite(p)) state.completedPass = Math.max(state.completedPass, p);
    if (Number.isFinite(f)) state.completedFail = Math.max(state.completedFail, f);
  }

  const bump = (re: RegExp, field: 'completedPass' | 'completedFail') => {
    const m = trimmed.match(re);
    if (!m) return;
    const n = parseInt(m[1], 10);
    if (!Number.isFinite(n)) return;
    state[field] = Math.max(state[field], n);
  };
  bump(/(\d+)\s+scenario[s]?\s+passed/i, 'completedPass');
  bump(/(\d+)\s+scenario[s]?\s+failed/i, 'completedFail');
  // Feature pass/fail lines are not scenario counts — ignore for Status Overview totals.
}

/** Total scenarios implied by a Behave-style summary fragment (passed + failed). */
function parseSummaryScenarioTotal(trimmed: string): number {
  const compact = trimmed.match(/(\d+)\s+scenarios?\s+passed(?:\s*,\s*(\d+)\s+failed)?(?:\s*,\s*\d+\s+skipped)?/i);
  if (compact) {
    const p = parseInt(compact[1], 10);
    const f = compact[2] != null && compact[2] !== '' ? parseInt(compact[2], 10) : 0;
    if (Number.isFinite(p) || Number.isFinite(f)) {
      const tot = (Number.isFinite(p) ? p : 0) + (Number.isFinite(f) ? f : 0);
      if (tot > 0) return tot;
    }
  }
  const combined = trimmed.match(
    /(\d+)\s+scenario[s]?\s+passed(?:,?\s*(\d+)\s+scenario[s]?\s+failed)?/i
  );
  if (combined) {
    const p = parseInt(combined[1], 10);
    const f = combined[2] ? parseInt(combined[2], 10) : 0;
    if (Number.isFinite(p) && p + f > 0) return p + f;
  }
  const failedOnly = trimmed.match(/(\d+)\s+scenario[s]?\s+failed/i);
  if (failedOnly) {
    const f = parseInt(failedOnly[1], 10);
    if (Number.isFinite(f) && f > 0) return f;
  }
  return 0;
}

export function createScenarioParser() {
  const state: ScenarioStreamState = {
    active: false,
    scenarioFailed: false,
    completedPass: 0,
    completedFail: 0,
    stepPulse: false,
    summaryScenarioCap: 0,
    lastFeatureName: '',
    currentScenarioTitle: '',
    passedScenarioLabels: [],
    failedScenarioLabels: [],
  };

  const closeCurrentScenario = () => {
    if (!state.active) return;
    const label = buildScenarioLabel(state.lastFeatureName, state.currentScenarioTitle);
    if (state.scenarioFailed) {
      state.completedFail += 1;
      state.failedScenarioLabels.push(label);
    } else {
      state.completedPass += 1;
      state.passedScenarioLabels.push(label);
    }
    state.active = false;
    state.scenarioFailed = false;
    state.stepPulse = false;
  };

  const onLine = (line: string) => {
    const trimmed = line.trimEnd();

    const summaryTotal = parseSummaryScenarioTotal(trimmed);
    if (summaryTotal > 0) {
      state.summaryScenarioCap = Math.max(state.summaryScenarioCap, summaryTotal);
      // Close the open scenario before summary totals — otherwise flush() double-counts the last one.
      closeCurrentScenario();
    }

    const featureMatch = trimmed.match(/\bFeature\s*:\s*(.+)$/i);
    if (featureMatch) {
      const name = featureMatch[1].trim();
      if (name) state.lastFeatureName = name;
    }

    const scenarioMatch = trimmed.match(/\b(?:Scenario|Scenario Outline)\s*:\s*(.+)$/i);
    if (scenarioMatch) {
      closeCurrentScenario();
      state.active = true;
      state.scenarioFailed = false;
      state.stepPulse = false;
      state.currentScenarioTitle = scenarioMatch[1].trim();
      return;
    }

    const looksLikeRunningLine =
      /^\s*Running\b/i.test(trimmed) ||
      /\]\s*Running\b/i.test(trimmed) ||
      /\bRunning:\s*/i.test(trimmed) ||
      /\bRunning\s+scenario\b/i.test(trimmed);
    if (looksLikeRunningLine) {
      state.stepPulse = true;
    }

    if (/\.\.\.\s+passed\b/i.test(trimmed) || /\.\.\.\s+failed\b/i.test(trimmed) || /\.\.\.\s+error\b/i.test(trimmed)) {
      state.stepPulse = false;
    }

    if (!state.active) {
      applySummaryLineOverrides(trimmed, state);
      return;
    }
    if (
      /\.\.\.\s+failed\b/i.test(trimmed) ||
      /\.\.\.\s+error\b/i.test(trimmed) ||
      /\bAssertionError\b/i.test(trimmed) ||
      /\bassert\s+False\b/i.test(trimmed)
    ) {
      state.scenarioFailed = true;
      closeCurrentScenario();
      return;
    }
    applySummaryLineOverrides(trimmed, state);
  };

  const flush = () => {
    closeCurrentScenario();
  };

  return { state, onLine, flush };
}
