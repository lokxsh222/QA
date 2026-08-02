/**
 * Wizard step indices after removing Test Cases + QA Governance.
 * Primary steps: 1–7 (Jira). Sub-step 7.5 = UI Design Prompt (like legacy 9.5).
 * Legacy persisted `currentStep` values 8–9 map to Jira (7); 9.5 → 7.5.
 */

export const WIZARD_JIRA_STEP = 7;
export const WIZARD_UI_PROMPT_STEP = 7.5;

export function normalizeWizardResumeStep(raw: number | string | undefined | null): number {
  if (raw == null || raw === '') return 1;
  const n = typeof raw === 'string' ? parseFloat(raw) : Number(raw);
  if (!Number.isFinite(n)) return 1;

  const isUiPrompt = Math.abs(n - 9.5) < 0.01 || Math.abs(n - 7.5) < 0.01;
  if (isUiPrompt) return WIZARD_UI_PROMPT_STEP;

  if (n >= 8) return WIZARD_JIRA_STEP;

  const rounded = Math.round(n);
  if (rounded >= 1 && rounded <= WIZARD_JIRA_STEP) return rounded;

  return Math.max(1, Math.min(WIZARD_JIRA_STEP, rounded));
}

/** Scope creep resume: use pipeline progress only — ignore cloned PRD/epics/stories counts. */
export function deriveScopeCreepResumeStep(project: {
  pipelineStatus?: string | null;
  currentStep?: number | null;
}): number {
  const ps = (project.pipelineStatus ?? 'idle').trim() || 'idle';

  const rawStep = Number(project.currentStep);
  const serverStep = Number.isFinite(rawStep) ? normalizeWizardResumeStep(rawStep) : 1;

  // Scope creep re-runs keep pipelineStatus idle on step 2 until analyze-prd starts (Step 1 may defer DB write).
  if (ps === 'idle') return serverStep >= 2 ? serverStep : 1;
  if (ps === 'analyzing') return Math.max(2, serverStep);

  const floorByPipeline: Record<string, number> = {
    prd_analyzed: 3,
    decomposed: 4,
    stories_generated: 5,
    tested: 6,
    jira_pushed: 7,
    jira_synced: 7,
  };
  const floor = floorByPipeline[ps] ?? 1;
  return Math.max(floor, serverStep);
}

/**
 * Scope creep stepper reach: allow browsing steps 2–7 when the session cloned
 * the published baseline (PRD / epics / stories), even if pipelineStatus is idle.
 */
export function deriveScopeCreepHighestCompletedStep(project: {
  pipelineStatus?: string | null;
  currentStep?: number | null;
  prdSections?: unknown[] | null;
  epics?: unknown[] | null;
  stories?: unknown[] | null;
}): number {
  const resumeStep = deriveScopeCreepResumeStep(project);
  const progressHc =
    resumeStep <= 1 ? 0 : Math.max(0, Math.floor(Number(resumeStep)) - 1);

  const hasBaseline =
    (project.prdSections?.length ?? 0) > 0 ||
    (project.epics?.length ?? 0) > 0 ||
    (project.stories?.length ?? 0) > 0;

  if (hasBaseline) {
    return Math.max(progressHc, WIZARD_JIRA_STEP);
  }
  return progressHc;
}

/** Minimum step implied by pipeline + artifact data (excluding removed test-case cues). */
export function deriveResumeFloor(project: {
  pipelineStatus?: string | null;
  stories?: unknown[] | null;
  epics?: unknown[] | null;
  prdSections?: unknown[] | null;
  jiraPayload?: { syncStatus?: string } | null;
}): number {
  let floor = 1;
  const jiraSynced =
    project.jiraPayload?.syncStatus === 'synced' ||
    project.pipelineStatus === 'jira_pushed' ||
    project.pipelineStatus === 'jira_synced';

  if (jiraSynced) floor = WIZARD_JIRA_STEP;
  else if (project.pipelineStatus === 'tested') floor = WIZARD_JIRA_STEP;
  else if (project.pipelineStatus === 'stories_generated') floor = 6;
  else if (project.pipelineStatus === 'decomposed') floor = 4;
  else if (project.pipelineStatus === 'prd_analyzed') floor = 3;
  else if ((project.stories?.length ?? 0) > 0) floor = 6;
  else if ((project.epics?.length ?? 0) > 0) floor = 4;
  else if ((project.prdSections?.length ?? 0) > 0) floor = 3;

  return floor;
}
