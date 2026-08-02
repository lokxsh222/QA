import type { AgentId, AgentStatus } from '@/core-ui/interface/types';

/** Map fractional wizard steps (3.5, 7.5) to the primary stepper index used for DAG visibility. */
export function normalizeWizardStepForDag(wizardStep: number): number {
  if (wizardStep === 3.5) return 3;
  if (wizardStep === 7.5 || wizardStep === 9.5 || wizardStep >= 8) return 7;
  return Math.max(1, Math.floor(wizardStep));
}

/** Earliest wizard step on which each agent may appear when idle (not in a live run). */
const MIN_WIZARD_STEP_BY_AGENT: Record<AgentId, number> = {
  super: 1,
  codereader: 2,
  docreader: 2,
  struct: 2,
  quality: 2,
  export: 2,
  decomp: 4,
  stories: 5,
  jira: 7,
};

export const PARALLEL_PHASE_AGENTS: AgentId[] = ['docreader', 'struct'];

/**
 * Limit visible DAG progress to the current wizard step (UI-only orchestration).
 * During a live run, agents that are already running/success stay visible.
 */
export function capAgentStatusesForWizardStep(
  statuses: Record<AgentId, AgentStatus>,
  wizardStep: number,
  calculateSuper: (s: Record<AgentId, AgentStatus>) => AgentStatus,
  options?: { currentRunId?: string | null; codeAwareWorkflow?: boolean },
): Record<AgentId, AgentStatus> {
  const displayStep = normalizeWizardStepForDag(wizardStep);
  const capped = { ...statuses };
  const liveRun = Boolean(options?.currentRunId);
  const codeAware = Boolean(options?.codeAwareWorkflow);

  // Code-aware ingestion: Code Reader runs under Super Agent on step 2.
  if (codeAware && displayStep === 2 && statuses.codereader === 'running') {
    const isolated = { ...statuses };
    for (const id of Object.keys(MIN_WIZARD_STEP_BY_AGENT) as AgentId[]) {
      if (id !== 'codereader' && id !== 'super') {
        isolated[id] = 'queued';
      }
    }
    isolated.codereader = 'running';
    isolated.super = isolated.super === 'queued' ? 'running' : isolated.super;
    return isolated;
  }

  for (const id of Object.keys(MIN_WIZARD_STEP_BY_AGENT) as AgentId[]) {
    if (id === 'super') continue;
    if (!codeAware && id === 'codereader') {
      capped.codereader = 'queued';
      continue;
    }
    if (displayStep < MIN_WIZARD_STEP_BY_AGENT[id]) {
      const raw = statuses[id];
      const keepLive = liveRun && (raw === 'running' || raw === 'success');
      if (!keepLive) {
        capped[id] = 'queued';
      }
    }
  }

  // During live ingestion, keep parallel agents visible as running once the run has started.
  if (displayStep === 2 && liveRun && !(codeAware && statuses.codereader === 'running')) {
    for (const id of PARALLEL_PHASE_AGENTS) {
      const raw = statuses[id];
      if (raw === 'success') {
        capped[id] = 'success';
      } else if (raw === 'running' || statuses.super === 'running') {
        capped[id] = 'running';
      }
    }
  }

  capped.super = calculateSuper(capped);
  return capped;
}

export type AnalyzePrdDagFlags = {
  docReaderDone: boolean;
  structStarted: boolean;
  qualityStarted: boolean;
  exportStarted: boolean;
};

/** Advance analyze-prd SSE progress through the parallel then sequential agents. */
export function applyAnalyzePrdProgressToDag(
  msg: string,
  pct: number,
  runId: string,
  addEvent: (event: {
    runId: string;
    type: 'AGENT_STARTED' | 'AGENT_COMPLETED';
    agentId: AgentId;
    timestamp: string;
    message: string;
  }) => void,
  getStatus: (id: AgentId) => AgentStatus,
  flags: AnalyzePrdDagFlags,
  options?: { deferStructComplete?: (complete: () => void) => void },
): AnalyzePrdDagFlags {
  const next = { ...flags };
  const ts = () => new Date().toISOString();
  let completedDocReaderThisTick = false;

  // Document Reader — extraction phase (~10–25% SSE).
  const docPhaseDone =
    !next.docReaderDone &&
    (pct >= 25 ||
      msg.includes('Building analysis input') ||
      msg.includes('Document reading complete'));
  if (docPhaseDone && getStatus('docreader') === 'running') {
    next.docReaderDone = true;
    completedDocReaderThisTick = true;
    addEvent({
      runId,
      type: 'AGENT_COMPLETED',
      agentId: 'docreader',
      timestamp: ts(),
      message: 'Document reading complete.',
    });
  }

  // Structuring Agent — starts when structuring work begins (~40% SSE).
  const structPhaseStart = msg.includes('Structuring PRD content');
  if (structPhaseStart && !next.structStarted && getStatus('struct') === 'queued') {
    next.structStarted = true;
    addEvent({
      runId,
      type: 'AGENT_STARTED',
      agentId: 'struct',
      timestamp: ts(),
      message: 'Structuring raw PRD text...',
    });
  }

  const structCompleteMsg =
    (msg.includes('PRD structuring complete') && !msg.includes('Structuring PRD content')) ||
    msg.includes('PRD structuring skipped');

  // Catch-up: structuring finished but struct never received AGENT_STARTED (missed 40% event).
  if (structCompleteMsg && !next.structStarted && getStatus('struct') === 'queued') {
    next.structStarted = true;
    addEvent({
      runId,
      type: 'AGENT_STARTED',
      agentId: 'struct',
      timestamp: ts(),
      message: 'Structuring raw PRD text...',
    });
  }

  const completeStruct = () => {
    if (!next.docReaderDone || getStatus('struct') !== 'running') return;
    addEvent({
      runId,
      type: 'AGENT_COMPLETED',
      agentId: 'struct',
      timestamp: ts(),
      message: 'Structuring complete.',
    });
  };

  // Structuring Agent — finishes at ~44–46% SSE, never on the same tick as doc reader completion.
  if (structCompleteMsg) {
    if (completedDocReaderThisTick && options?.deferStructComplete) {
      options.deferStructComplete(completeStruct);
    } else {
      completeStruct();
    }
  }

  const qualityPhase =
    msg.includes('PRD structuring complete') ||
    msg.includes('Analyzing PRD quality');
  if (qualityPhase && !next.qualityStarted && getStatus('quality') === 'queued') {
    next.qualityStarted = true;
    addEvent({
      runId,
      type: 'AGENT_STARTED',
      agentId: 'quality',
      timestamp: ts(),
      message: 'Checking PRD quality...',
    });
  }

  const qualityDone =
    msg.includes('PRD quality check complete') ||
    msg.includes('PRD quality check skipped');
  if (qualityDone && getStatus('quality') === 'running') {
    addEvent({
      runId,
      type: 'AGENT_COMPLETED',
      agentId: 'quality',
      timestamp: ts(),
      message: qualityDone && msg.includes('skipped')
        ? 'Quality step skipped (agent unavailable).'
        : 'Quality check complete.',
    });
  }

  if (qualityDone && !next.exportStarted && getStatus('export') === 'queued') {
    next.exportStarted = true;
    addEvent({
      runId,
      type: 'AGENT_STARTED',
      agentId: 'export',
      timestamp: ts(),
      message: 'Preparing PRD export...',
    });
  }

  if (msg.includes('Finalizing PRD export') && !next.exportStarted && getStatus('export') === 'queued') {
    next.exportStarted = true;
    addEvent({
      runId,
      type: 'AGENT_STARTED',
      agentId: 'export',
      timestamp: ts(),
      message: 'Preparing PRD export...',
    });
  }

  return next;
}
