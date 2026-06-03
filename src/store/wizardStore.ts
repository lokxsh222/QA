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
  applicationType: string;
  projectId: string;
  browser: string;
  /** Jira sprint id (numeric string from Agile API); empty = no sprint filter. */
  sprint: string;
  /** Feature / epic slice under the sprint (mock values). */
  feature: string;
  /** First Scrum board id from `/sprints/active` — for team-managed Jira `/c/projects/.../boards/{id}` links. */
  primaryJiraBoardId: number | null;
}

interface WizardState {
  projectId: string | null;
  projectSetup: ProjectSetup;
  /** Current Execute Workflow step (1–7). */
  workflowStep: number;
  executionSetup: ExecutionSetupForm;
  /** Notes from Governance “Refine & Regenerate” (for API / regeneration). */
  governanceRefinementNote: string;
  /** After governance refinement, open epic/story rows on Generate Test Cases so new Gherkin is visible. */
  pendingRevealGenerateTestTree: boolean;
  resetWizard: () => void;
  updateProjectSetup: (partial: Partial<ProjectSetup>) => void;
  resumeExistingProject: (id: string, step?: number) => void;
  setWorkflowStep: (step: number) => void;
  updateExecutionSetup: (partial: Partial<ExecutionSetupForm>) => void;
  resetExecutionSetupDefaults: () => void;
  setGovernanceRefinementNote: (note: string) => void;
  setPendingRevealGenerateTestTree: (v: boolean) => void;
}

const emptySetup = (): ProjectSetup => ({
  name: '',
  domain: '',
  platform: '',
  description: '',
});

const defaultExecutionSetup = (): ExecutionSetupForm => ({
  applicationType: 'Web App',
  projectId: '',
  browser: 'Chromium',
  sprint: '',
  feature: '',
  primaryJiraBoardId: null,
});

export const useWizardStore = create<WizardState>((set) => ({
  projectId: null,
  projectSetup: emptySetup(),
  workflowStep: 1,
  executionSetup: defaultExecutionSetup(),
  governanceRefinementNote: '',
  pendingRevealGenerateTestTree: false,
  resetWizard: () =>
    set({
      projectId: null,
      projectSetup: emptySetup(),
      workflowStep: 1,
      executionSetup: defaultExecutionSetup(),
      governanceRefinementNote: '',
      pendingRevealGenerateTestTree: false,
    }),
  updateProjectSetup: (partial) =>
    set((s) => ({
      projectSetup: { ...s.projectSetup, ...partial },
    })),
  resumeExistingProject: (id, step = 1) =>
    set({
      projectId: id,
      workflowStep: normalizeStoredWorkflowStep(Number(step) || 1),
      /** Workspace id must not be written to `executionSetup.projectId` (that field is the Jira project key). */
      executionSetup: defaultExecutionSetup(),
      governanceRefinementNote: '',
      pendingRevealGenerateTestTree: false,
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
  setPendingRevealGenerateTestTree: (v) => set({ pendingRevealGenerateTestTree: !!v }),
}));
