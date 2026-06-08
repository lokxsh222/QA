import type { PersistedExecuteStepSnapshot } from '@/lib/executeStepSnapshot';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { useWizardStore } from '@/store/wizardStore';

export interface PersistedWorkflowState {
  workflowStep?: number;
  projectSetup?: {
    name?: string;
    domain?: string;
    platform?: string;
    description?: string;
  };
  executionSetup?: {
    applicationType?: string;
    projectId?: string;
    browser?: string;
    sprint?: string;
    feature?: string;
    primaryJiraBoardId?: number | null;
  };
  governanceRefinementNote?: string;
  pendingRevealGenerateTestTree?: boolean;
  jiraStories?: unknown[];
  jiraEpicOptions?: unknown[];
  bulkHierarchy?: unknown[];
  storyTestUrls?: Record<string, string>;
  primaryJiraIssueKey?: string;
  intentPlansByStory?: Record<string, unknown[]>;
  apiBaseUrl?: string;
  jiraSiteUrl?: string;
  stats?: { features: string; scenarios: string; steps: string };
  retestSelection?: { bugIds: string[]; sanityIds: string[] } | null;
  reportData?: unknown;
  executeStepSnapshot?: PersistedExecuteStepSnapshot | null;
}

export function captureWorkflowState(): PersistedWorkflowState {
  const wizard = useWizardStore.getState();
  const orch = useOrchestrationStore.getState();
  return {
    workflowStep: wizard.workflowStep,
    projectSetup: { ...wizard.projectSetup },
    executionSetup: { ...wizard.executionSetup },
    governanceRefinementNote: wizard.governanceRefinementNote,
    pendingRevealGenerateTestTree: wizard.pendingRevealGenerateTestTree,
    jiraStories: orch.jiraStories,
    jiraEpicOptions: orch.jiraEpicOptions,
    bulkHierarchy: orch.bulkHierarchy,
    storyTestUrls: orch.storyTestUrls,
    primaryJiraIssueKey: orch.primaryJiraIssueKey,
    intentPlansByStory: orch.intentPlansByStory,
    apiBaseUrl: orch.apiBaseUrl,
    jiraSiteUrl: orch.jiraSiteUrl,
    stats: orch.stats,
    retestSelection: orch.retestSelection,
    reportData: orch.reportData,
    executeStepSnapshot: orch.executeStepSnapshot,
  };
}

export function applyWorkflowState(state: PersistedWorkflowState | null | undefined): void {
  if (!state || typeof state !== 'object') return;

  if (state.projectSetup) {
    useWizardStore.getState().updateProjectSetup(state.projectSetup);
  }
  if (state.executionSetup) {
    useWizardStore.getState().updateExecutionSetup(state.executionSetup);
  }
  if (state.governanceRefinementNote) {
    useWizardStore.getState().setGovernanceRefinementNote(state.governanceRefinementNote);
  }
  if (state.pendingRevealGenerateTestTree) {
    useWizardStore.getState().setPendingRevealGenerateTestTree(true);
  }

  if (state.apiBaseUrl) {
    useOrchestrationStore.getState().setApiBaseUrl(state.apiBaseUrl);
  }
  if (Array.isArray(state.jiraEpicOptions)) {
    useOrchestrationStore.getState().setJiraEpicOptions(state.jiraEpicOptions as never[]);
  }
  if (Array.isArray(state.jiraStories)) {
    useOrchestrationStore.getState().setJiraStories(state.jiraStories as never[]);
  }
  if (Array.isArray(state.bulkHierarchy)) {
    useOrchestrationStore.getState().setBulkHierarchy(state.bulkHierarchy);
  }
  if (state.storyTestUrls && typeof state.storyTestUrls === 'object') {
    useOrchestrationStore.getState().setStoryTestUrls(state.storyTestUrls);
  }
  if (state.primaryJiraIssueKey) {
    useOrchestrationStore.getState().setPrimaryJiraIssueKey(state.primaryJiraIssueKey);
  }
  if (state.intentPlansByStory && typeof state.intentPlansByStory === 'object') {
    for (const [storyId, plan] of Object.entries(state.intentPlansByStory)) {
      useOrchestrationStore.getState().setIntentPlanForStory(storyId, plan);
    }
  }
  if (state.jiraSiteUrl) {
    useOrchestrationStore.getState().setJiraSiteUrl(state.jiraSiteUrl);
  }
  if (state.stats) {
    useOrchestrationStore.getState().setStats(state.stats);
  }
  if (state.retestSelection) {
    useOrchestrationStore.getState().setRetestSelection(state.retestSelection);
  }
  if (state.reportData) {
    useOrchestrationStore.getState().setReportData(state.reportData);
  }
  if (state.executeStepSnapshot) {
    useOrchestrationStore.getState().setExecuteStepSnapshot(state.executeStepSnapshot);
  }

  const localStep = useWizardStore.getState().workflowStep;
  const stateStep = Number(state.workflowStep) || localStep;
  const step = Math.max(localStep, stateStep);
  const sessionId = useOrchestrationStore.getState().sessionId;
  if (sessionId) {
    useWizardStore.getState().resumeExistingProject(sessionId, step);
  } else {
    useWizardStore.getState().setWorkflowStep(step);
  }
}
