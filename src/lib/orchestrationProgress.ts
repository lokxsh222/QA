/** Ported from QA-Agent-Frontend/src/utils/orchestrationProgress.js */

export type PipelineStepRow = { key: string; label: string; ui: string; raw: string };

export const QA_PIPELINE_SUBAGENTS = [
  { key: 'qa_endpoint_filtering', label: 'Endpoint filtering' },
  { key: 'qa_test_case_generation', label: 'Test case planning' },
  { key: 'qa_feature_creation', label: 'Feature / BDD generation' },
  { key: 'qa_coverage_analysis', label: 'Coverage analysis' },
] as const;

export const PIPELINE_INDEX_ENDPOINT = 0;
export const PIPELINE_INDEX_PLANNING = 1;
export const PIPELINE_INDEX_BDD = 2;
export const PIPELINE_INDEX_COVERAGE = 3;

export function guessActivePipelineIndex(agentStatuses: Record<string, { status?: string }>, orchestrationActive: boolean): number | null {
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

function normalizeLoadingStepUi(steps: PipelineStepRow[]): PipelineStepRow[] {
  return steps.map((s) => {
    if (s.ui === 'error' || s.ui === 'skipped') {
      return { ...s, ui: 'completed', raw: s.raw };
    }
    return s;
  });
}

function mapPayloadToPipelineSteps(payload: { agent_statuses?: Record<string, { status?: string }>; orchestration_active?: boolean }) {
  const agentStatuses = payload?.agent_statuses || {};
  const orchestrationActive = Boolean(payload?.orchestration_active);
  const highlightIdx = guessActivePipelineIndex(agentStatuses, orchestrationActive);

  return QA_PIPELINE_SUBAGENTS.map(({ key, label }, index) => {
    const raw = (agentStatuses[key]?.status || 'idle').toLowerCase();
    let ui: string;
    if (raw === 'processing') ui = 'active';
    else if (raw === 'completed') ui = 'completed';
    else if (raw === 'error') ui = 'error';
    else if (raw === 'skipped') ui = 'skipped';
    else if (highlightIdx === index && orchestrationActive) ui = 'active';
    else ui = 'pending';
    return { key, label, ui, raw };
  });
}

function gateBddRowUntilPlanningComplete(steps: PipelineStepRow[]): PipelineStepRow[] {
  const planningDone = steps[PIPELINE_INDEX_PLANNING]?.ui === 'completed';
  return steps.map((s, i) => {
    if (i !== PIPELINE_INDEX_BDD) return s;
    if (planningDone) return s;
    return { ...s, ui: 'pending', raw: 'awaiting_planning' };
  });
}

function gateCoverageRowUntilBddComplete(steps: PipelineStepRow[]): PipelineStepRow[] {
  const bddDone = steps[PIPELINE_INDEX_BDD]?.ui === 'completed';
  return steps.map((s, i) => {
    if (i !== PIPELINE_INDEX_COVERAGE) return s;
    if (bddDone) return s;
    return { ...s, ui: 'pending', raw: 'awaiting_bdd' };
  });
}

function applyParallelBatchLastStepHold(steps: PipelineStepRow[], holdParallelBatch: boolean): PipelineStepRow[] {
  if (!holdParallelBatch || steps.length === 0) return steps;
  const planningDone = steps[PIPELINE_INDEX_PLANNING]?.ui === 'completed';
  if (!planningDone) return steps;
  return steps.map((s, i) =>
    i === PIPELINE_INDEX_COVERAGE ? { ...s, ui: 'active', raw: 'waiting_parallel' } : s
  );
}

export function buildPipelineStepsForUi(
  payload: { agent_statuses?: Record<string, { status?: string }>; orchestration_active?: boolean },
  options: { holdLastStepForParallelBatch?: boolean } = {}
): PipelineStepRow[] {
  let steps: PipelineStepRow[] = mapPayloadToPipelineSteps(payload) as PipelineStepRow[];
  steps = normalizeLoadingStepUi(steps);
  steps = gateBddRowUntilPlanningComplete(steps);
  steps = gateCoverageRowUntilBddComplete(steps);
  steps = applyParallelBatchLastStepHold(steps, Boolean(options.holdLastStepForParallelBatch));
  return steps;
}
