/**
 * QA pipeline subagents (order matches PHTNAI_ORCHESTRATION.json sequential workflow).
 * Status values come from superagent OrchestrationTracker: idle | processing | completed | error | skipped
 */

export const ORCHESTRATION_PROGRESS_DISCLAIMER =
  'Live steps reflect the shared orchestration service (best-effort). If several people generate at once, the display may not match only your run.';

export const QA_PIPELINE_SUBAGENTS = [
  { key: 'qa_endpoint_filtering', label: 'Endpoint filtering' },
  { key: 'qa_test_case_generation', label: 'Test case planning' },
  { key: 'qa_feature_creation', label: 'Feature / BDD generation' },
];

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
 * @param {object} payload superagent orchestration_tracker.get_status() shape
 */
export function buildPipelineStepsForUi(payload) {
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
