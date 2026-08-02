import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createUserScopedStorage } from '@/core-ui/auth/authSessionSync';
import { normalizeWizardResumeStep } from '@/core-ui/utils/wizardStepUtils';
import type { ProjectRepoConfig } from '@shared/schema';

export interface Attachment {
  name: string;
  size?: number;
  url?: string;
  type: 'doc' | 'screenshot' | 'link';
  content?: string; // extracted text for docs
}

interface WizardState {
  currentStep: number;
  highestCompletedStep: number;
  projectId: string | null;
  projectSetup: {
    name: string;
    domain: string;
    platform: string;
    description: string;
    uploadedContent: string;
    /** Jira Cloud project key for Step 9 push (e.g. P13848). */
    jiraProjectKey: string;
    /** Jira site origin (e.g. https://photon.atlassian.net). */
    jiraSiteUrl: string;
    /** Display label from Jira project list. */
    jiraProjectName: string;
    repoUrl: string;
    repoBranch: string;
    /** Multi-repo links for code-aware workflow. */
    repos: ProjectRepoConfig[];
  };
  attachments: Attachment[];
  /**
   * Names of the doc-type attachments that were included in the LAST successful
   * processing run. Used to determine whether the current uploads are "new"
   * (never processed) vs. already processed.
   */
  processedDocNames: string[];
  selectedCapabilityId: string | null;
  selectedStoryId: string | null;
  toggles: {
    grounded: boolean;
    autoGenerateAssets: boolean;
    feStoriesOnly: boolean;
    generateUiPrompt: boolean;
    codeAwareWorkflow: boolean;
    domainPlatform: boolean;
  };
  /**
   * Global loading states for async operations that persist across navigation.
   * Key = operation identifier (e.g., 'approve-prd', 'generate-stories', 'generate-tests')
   */
  loadingOperations: Record<string, boolean>;
  /** True while the visible workflow step is running async work; blocks stepper back-navigation. */
  workflowCurrentStepBusy: boolean;
  /** True when viewing another user's execution (scope=all, non-owner). */
  executionReadOnly: boolean;
  /** Display name for read-only banner (Created By). */
  executionReadOnlyLabel: string | null;
  /**
   * When true, WizardContent skips resetWizard on mount (opening an existing project from Projects).
   * Not persisted.
   */
  skipInitialWizardReset: boolean;
  /** True when the current project is a demo project (Step 1 should be disabled). */
  isDemo: boolean;
  /** Demo project session ID for tracking user progress. */
  demoSessionId: string | null;

  setStep: (step: number) => void;
  setProjectId: (id: string | null) => void;
  updateProjectSetup: (data: Partial<WizardState['projectSetup']>) => void;
  setAttachments: (attachments: Attachment[]) => void;
  /** Call after a successful processing run with the list of doc names that were processed. */
  markAsProcessed: (docNames: string[]) => void;
  setSelectedCapabilityId: (id: string | null) => void;
  setSelectedStoryId: (id: string | null) => void;
  toggleSetting: (key: keyof WizardState['toggles']) => void;
  /** Set loading state for a specific operation */
  setLoadingOperation: (operation: string, isLoading: boolean) => void;
  /** Check if an operation is currently loading */
  isOperationLoading: (operation: string) => boolean;
  setWorkflowCurrentStepBusy: (busy: boolean) => void;
  setExecutionReadOnly: (readOnly: boolean, label?: string | null) => void;
  /** Load an existing server project into the wizard and skip the next mount reset. */
  resumeExistingProject: (projectId: string, currentStep: number, isDemo?: boolean, demoSessionId?: string | null, naturalStep?: number) => void;
  /** Scope creep: reset stepper progress from session state only (no stale localStorage merge). */
  resumeScopeCreepSession: (
    projectId: string,
    currentStep: number,
    attachments?: Attachment[],
    projectSetup?: Partial<WizardState['projectSetup']>,
    highestCompletedStep?: number,
  ) => void;
  resetWizard: () => void;
}

export const useWizardStore = create<WizardState>()(
  persist(
    (set) => ({
      currentStep: 1,
      highestCompletedStep: 0,
      projectId: null,
      projectSetup: {
        name: '',
        domain: '',
        platform: '',
        description: '',
        uploadedContent: '',
        jiraProjectKey: '',
        jiraSiteUrl: '',
        jiraProjectName: '',
        repoUrl: '',
        repoBranch: '',
        repos: [],
      },
      attachments: [],
      processedDocNames: [],
      selectedCapabilityId: null,
      selectedStoryId: null,
      toggles: {
        grounded: true,
        autoGenerateAssets: true,
        feStoriesOnly: false,
        generateUiPrompt: false,
        codeAwareWorkflow: false,
        domainPlatform: false,
      },
      loadingOperations: {},
      workflowCurrentStepBusy: false,
      executionReadOnly: false,
      executionReadOnlyLabel: null,
      skipInitialWizardReset: false,
      isDemo: false,
      demoSessionId: null,

      setStep: (step) => set(state => ({
        currentStep: step,
        highestCompletedStep: Math.max(state.highestCompletedStep, state.currentStep),
      })),
      setProjectId: (id) => set({ projectId: id }),
      updateProjectSetup: (data) => set(state => ({ 
        projectSetup: { ...state.projectSetup, ...data } 
      })),
      setAttachments: (attachments) => set({ attachments }),
      markAsProcessed: (docNames) => set({ processedDocNames: docNames }),
      setSelectedCapabilityId: (id) => set({ selectedCapabilityId: id }),
      setSelectedStoryId: (id) => set({ selectedStoryId: id }),
      toggleSetting: (key) => set(state => ({ 
        toggles: { ...state.toggles, [key]: !state.toggles[key] } 
      })),
      setLoadingOperation: (operation, isLoading) => set(state => ({
        loadingOperations: { ...state.loadingOperations, [operation]: isLoading }
      })),
      isOperationLoading: (operation): boolean => {
        return useWizardStore.getState().loadingOperations[operation] || false;
      },
      setWorkflowCurrentStepBusy: (busy) => set({ workflowCurrentStepBusy: busy }),
      setExecutionReadOnly: (readOnly, label = null) =>
        set({ executionReadOnly: readOnly, executionReadOnlyLabel: readOnly ? (label ?? null) : null }),
      resumeExistingProject: (projectId, currentStep, isDemo = false, demoSessionId = null, naturalStep) => {
        const step = normalizeWizardResumeStep(currentStep as number | string | null | undefined);
        // For demo projects, use naturalStep to calculate completion, otherwise use step
        const stepForCompletion = naturalStep ?? step;
        const hc =
          stepForCompletion === 7.5 ? 7 : Math.max(0, Math.floor(Number(stepForCompletion)) - 1);
        set((state) => ({
          skipInitialWizardReset: true,
          projectId,
          currentStep: step,
          highestCompletedStep: Math.max(hc, state.highestCompletedStep),
          loadingOperations: {},
          workflowCurrentStepBusy: false,
          isDemo,
          demoSessionId,
          // Preserve upload/processed state when resuming mid-workflow (step 2+).
          ...(step <= 1
            ? {
                processedDocNames: [],
                selectedCapabilityId: null,
                selectedStoryId: null,
              }
            : {}),
        }));
      },
      resumeScopeCreepSession: (projectId, currentStep, attachments, projectSetup, highestCompletedStep) => {
        const step = normalizeWizardResumeStep(currentStep as number | string | null | undefined);
        const normalized = step === 7.5 ? 7 : step;
        const hcFromProgress = normalized <= 1 ? 0 : Math.max(0, Math.floor(Number(normalized)) - 1);
        const hc =
          highestCompletedStep != null
            ? Math.max(highestCompletedStep, hcFromProgress)
            : hcFromProgress;
        set((state) => ({
          skipInitialWizardReset: true,
          projectId,
          currentStep: step,
          highestCompletedStep: hc,
          loadingOperations: {},
          workflowCurrentStepBusy: false,
          isDemo: false,
          demoSessionId: null,
          attachments: attachments ?? state.attachments,
          // Preserve upload progress when resuming mid-workflow (step 2+).
          ...(step <= 1
            ? {
                processedDocNames: [],
                selectedCapabilityId: null,
                selectedStoryId: null,
              }
            : {}),
          ...(projectSetup
            ? { projectSetup: { ...state.projectSetup, ...projectSetup } }
            : {}),
        }));
      },
      resetWizard: () => set({
        currentStep: 1,
        highestCompletedStep: 0,
        projectId: null,
        projectSetup: {
          name: '',
          domain: '',
          platform: '',
          description: '',
          uploadedContent: '',
          jiraProjectKey: '',
          jiraSiteUrl: '',
          jiraProjectName: '',
          repoUrl: '',
          repoBranch: '',
          repos: [],
        },
        attachments: [],
        processedDocNames: [],
        selectedCapabilityId: null,
        selectedStoryId: null,
        loadingOperations: {},
        workflowCurrentStepBusy: false,
        executionReadOnly: false,
        executionReadOnlyLabel: null,
        skipInitialWizardReset: false,
        isDemo: false,
        demoSessionId: null,
      }),
    }),
    {
      name: 'wizard-storage',
      storage: createJSONStorage(() => createUserScopedStorage()),
      partialize: (state) => {
        const { workflowCurrentStepBusy: _busy, skipInitialWizardReset: _skip, executionReadOnly: _ro, executionReadOnlyLabel: _rol, ...persisted } = state;
        return {
          ...persisted,
          // Strip heavy base64 content from attachments before persisting to localStorage.
          // localStorage has a 5-10MB limit; base64-encoded PDFs/screenshots easily exceed it.
          // Only persist metadata (name, type, size, url). Full content lives in memory only.
          attachments: state.attachments.map(({ content, ...meta }) => meta),
        };
      },
      merge: (persisted, current) => {
        const p = persisted as Partial<WizardState> | undefined;
        const setup = {
          ...current.projectSetup,
          ...(p?.projectSetup ?? {}),
          jiraProjectKey: p?.projectSetup?.jiraProjectKey ?? '',
          jiraSiteUrl: p?.projectSetup?.jiraSiteUrl ?? '',
          jiraProjectName: p?.projectSetup?.jiraProjectName ?? '',
          repos: p?.projectSetup?.repos ?? [],
        };
        return {
          ...current,
          ...p,
          projectSetup: setup,
        };
      },
    }
  )
);
