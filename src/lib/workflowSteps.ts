/** Execute Workflow UI — seven stages (step index 1-based). */
export const WORKFLOW_STEP_COUNT = 7 as const;

export const WORKFLOW_STEP_LABELS = [
  'Setup',
  'Review Requirements',
  'Generate Test Cases',
  'Governance',
  'Execute',
  'Retest & Sign-off',
  'Run Retest',
] as const;

export type WorkflowStepIndex = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** Map saved pipeline indices onto the current 7-step UI. */
export function normalizeStoredWorkflowStep(step: number): number {
  const s = Math.round(Number(step) || 1);
  if (s <= 0) return 1;
  if (s <= 5) return Math.min(WORKFLOW_STEP_COUNT, s);
  if (s === 6) return 6;
  if (s === 7) return 7;
  return WORKFLOW_STEP_COUNT;
}
