/**
 * QA pipeline subagents (order matches PHTNAI_ORCHESTRATION.json sequential workflow).
 * Status values come from superagent OrchestrationTracker: idle | processing | completed | error | skipped
 */

/** Sequential pipeline order (index 0 → 1 → 2). */
export const QA_PIPELINE_SUBAGENTS = [
  { key: 'qa_endpoint_filtering', label: 'Endpoint filtering' },
  { key: 'qa_test_case_generation', label: 'Test case planning' },
  { key: 'qa_feature_creation', label: 'Feature / BDD generation' },
];

export const PIPELINE_INDEX_ENDPOINT = 0;
export const PIPELINE_INDEX_PLANNING = 1;
export const PIPELINE_INDEX_BDD = 2;

/**
 * @param {Record<string, { status?: string }>} agentStatuses
 * @param {boolean} orchestrationActive
 * @returns {number | null} index into QA_PIPELINE_SUBAGENTS for best-guess "current" step
 */
export function guessActivePipelineIndex(agentStatuses, orchestrationActive) {
  const keys = QA_PIPELINE_SUBAGENTS.map((s) => s.key);
  const statuses = keys.map((k) => (agentStatuses[k]?.status || 'idle').toLowerCase());

  const processingIdx = statuses.findIndex((s) => s === 'processing');
  if (processingIdx >= 0) return processingIdx;

  if (!orchestrationActive) return null;

  for (let i = 0; i < keys.length; i++) {
    const s = statuses[i];
    if (s === 'completed' || s === 'skipped') continue;
    if (s === 'error') return i;
    return i;
  }
  return null;
}

/**
 * Loading modal should never show ✕ — e.g. endpoint filtering with no matching routes is not a
 * failure for UX here; keep the stepper to ticks and spinners only.
 */
function normalizeLoadingStepUi(steps) {
  return steps.map((s) => {
    if (s.ui === 'error' || s.ui === 'skipped') {
      return { ...s, ui: 'completed', raw: s.raw };
    }
    return s;
  });
}

/**
 * Map superagent tracker payload to one row per pipeline agent (before UX rules).
 */
function mapPayloadToPipelineSteps(payload) {
  const agentStatuses = payload?.agent_statuses || {};
  const orchestrationActive = Boolean(payload?.orchestration_active);
  const highlightIdx = guessActivePipelineIndex(agentStatuses, orchestrationActive);

  return QA_PIPELINE_SUBAGENTS.map(({ key, label }, index) => {
    const raw = (agentStatuses[key]?.status || 'idle').toLowerCase();
    let ui;
    if (raw === 'processing') ui = 'active';
    else if (raw === 'completed') ui = 'completed';
    else if (raw === 'error') ui = 'error';
    else if (raw === 'skipped') ui = 'skipped';
    else if (highlightIdx === index && orchestrationActive) ui = 'active';
    else ui = 'pending';
    return { key, label, ui, raw };
  });
}

/**
 * Feature/BDD (last row) must not show a spinner or "done" until test case planning (row 1) is
 * complete — matches the real sequential pipeline and avoids the global tracker showing BDD
 * activity before planning when multiple runs overlap.
 */
function gateBddRowUntilPlanningComplete(steps) {
  const planningDone = steps[PIPELINE_INDEX_PLANNING]?.ui === 'completed';
  return steps.map((s, i) => {
    if (i !== PIPELINE_INDEX_BDD) return s;
    if (planningDone) return s;
    return { ...s, ui: 'pending', raw: 'awaiting_planning' };
  });
}

/**
 * Multi-story: after test case planning is complete for the visible tracker state, keep BDD
 * spinning until every browser-side orchestrate call has finished (Promise.all).
 * (`gateBddRowUntilPlanningComplete` already pins BDD to pending until planning completes.)
 */
function applyParallelBatchBddHold(steps, holdParallelBatch) {
  if (!holdParallelBatch || steps.length === 0) return steps;
  const planningDone = steps[PIPELINE_INDEX_PLANNING]?.ui === 'completed';
  if (!planningDone) return steps;
  return steps.map((s, i) =>
    i === PIPELINE_INDEX_BDD ? { ...s, ui: 'active', raw: 'waiting_parallel' } : s
  );
}

/**
 * @param {object} payload superagent orchestration_tracker.get_status() shape
 * @param {{ holdLastStepForParallelBatch?: boolean }} [options]
 */
export function buildPipelineStepsForUi(payload, options = {}) {
  let steps = mapPayloadToPipelineSteps(payload);
  steps = normalizeLoadingStepUi(steps);
  steps = gateBddRowUntilPlanningComplete(steps);
  steps = applyParallelBatchBddHold(steps, Boolean(options.holdLastStepForParallelBatch));
  return steps;
}
