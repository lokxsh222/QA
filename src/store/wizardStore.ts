import { create } from 'zustand';
import { WORKFLOW_STEP_COUNT, normalizeStoredWorkflowStep } from '@/lib/workflowSteps';

interface ProjectSetup {
  name: string;
  domain: string;
  platform: string;
  description: string;
}

/** Step 1 — Execution Setup form */
export interface ExecutionSetupForm {
  environment: string;
  applicationType: string;
  projectId: string;
  browser: string;
  /** Jira sprint id (numeric string from Agile API); empty = no sprint filter. */
  sprint: string;
  /** Feature / epic slice under the sprint (mock values). */
  feature: string;
}

interface WizardState {
  projectId: string | null;
  projectSetup: ProjectSetup;
  /** Current Execute Workflow step (1–6). */
  workflowStep: number;
  executionSetup: ExecutionSetupForm;
  /** Notes from Governance “Refine & Regenerate” (for API / regeneration). */
  governanceRefinementNote: string;
  resetWizard: () => void;
  updateProjectSetup: (partial: Partial<ProjectSetup>) => void;
  resumeExistingProject: (id: string, step?: number) => void;
  setWorkflowStep: (step: number) => void;
  updateExecutionSetup: (partial: Partial<ExecutionSetupForm>) => void;
  resetExecutionSetupDefaults: () => void;
  setGovernanceRefinementNote: (note: string) => void;
}

const emptySetup = (): ProjectSetup => ({
  name: '',
  domain: '',
  platform: '',
  description: '',
});

const defaultExecutionSetup = (): ExecutionSetupForm => ({
  environment: 'QA',
  applicationType: 'Web App',
  projectId: '',
  browser: 'Chromium',
  sprint: '',
  feature: '',
});

export const useWizardStore = create<WizardState>((set) => ({
  projectId: null,
  projectSetup: emptySetup(),
  workflowStep: 1,
  executionSetup: defaultExecutionSetup(),
  governanceRefinementNote: '',
  resetWizard: () =>
    set({
      projectId: null,
      projectSetup: emptySetup(),
      workflowStep: 1,
      executionSetup: defaultExecutionSetup(),
      governanceRefinementNote: '',
    }),
  updateProjectSetup: (partial) =>
    set((s) => ({
      projectSetup: { ...s.projectSetup, ...partial },
    })),
  resumeExistingProject: (id, step = 1) =>
    set({
      projectId: id,
      workflowStep: normalizeStoredWorkflowStep(Number(step) || 1),
      executionSetup: { ...defaultExecutionSetup(), projectId: id },
      governanceRefinementNote: '',
    }),
  setWorkflowStep: (step) =>
    set({
      workflowStep: Math.min(WORKFLOW_STEP_COUNT, Math.max(1, Math.round(step))),
    }),
  updateExecutionSetup: (partial) =>
    set((s) => ({
      executionSetup: { ...s.executionSetup, ...partial },
    })),
  resetExecutionSetupDefaults: () => set({ executionSetup: defaultExecutionSetup() }),
  setGovernanceRefinementNote: (note) => set({ governanceRefinementNote: note }),
}));
