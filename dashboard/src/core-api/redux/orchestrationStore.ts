import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createUserScopedStorage } from '@/core-ui/auth/authSessionSync';
import { capAgentStatusesForWizardStep, normalizeWizardStepForDag } from '@/core-ui/utils/orchestrationDagUtils';
import { AgentId, AgentStatus, OrchestrationEvent } from '@/core-ui/interface/types';

interface AgentMeta {
  lastMessage?: string;
  inputs?: string[];
  outputs?: string[];
  tokens?: number;
  latency?: number;
  warnings?: string[];
}

interface OrchestrationState {
  currentRunId: string | null;
  events: OrchestrationEvent[];
  statusByAgentId: Record<AgentId, AgentStatus>;
  activeAgentId: AgentId | null;
  activeHandoffEdge: { from: AgentId; to: AgentId } | null;
  selectedAgentId: AgentId | null;
  agentMetaById: Record<AgentId, AgentMeta>;
  
  startRun: (runId: string) => void;
  /** Ensure a run exists — creates one if needed, but never resets existing agent statuses */
  ensureRun: (runId?: string) => string;
  addEvent: (event: OrchestrationEvent) => void;
  setAgentStatus: (id: AgentId, status: AgentStatus) => void;
  setActiveAgent: (id: AgentId | null) => void;
  setActiveHandoff: (from: AgentId, to: AgentId) => void;
  clearActiveHandoff: () => void;
  setSelectedAgent: (id: AgentId | null) => void;
  updateAgentMeta: (id: AgentId, meta: Partial<AgentMeta>) => void;
  resetRun: () => void;
  /** Reconstruct DAG agent statuses from a project's persisted data */
  restoreFromProject: (
    project: {
      prdSections?: unknown[] | null;
      epics?: unknown[] | null;
      stories?: unknown[] | null;
      jiraPayload?: { syncStatus?: string } | null;
      pipelineStatus?: string | null;
      currentStep?: number | null;
      isScopeCreepSession?: boolean;
      config?: { codeAwareWorkflow?: boolean; repoUrl?: string } | null;
    },
    options?: { scopeCreepSession?: boolean; visibleWizardStep?: number },
  ) => void;
  /** Merge server-derived statuses with current store (only upgrades, never downgrades) */
  refreshFromProject: (
    project: {
      prdSections?: unknown[] | null;
      epics?: unknown[] | null;
      stories?: unknown[] | null;
      jiraPayload?: { syncStatus?: string } | null;
      pipelineStatus?: string | null;
      currentStep?: number | null;
      isScopeCreepSession?: boolean;
    },
    options?: { scopeCreepSession?: boolean },
  ) => void;
  /** Re-derive DAG from project data and cap to the visible wizard step (no live run). */
  syncToWizardStep: (
    project: ProjectDagSource,
    wizardStep: number,
    options?: { scopeCreepSession?: boolean },
  ) => void;
}

const initialAgentStatus: Record<AgentId, AgentStatus> = {
  super: 'queued',
  codereader: 'queued',
  docreader: 'queued',
  struct: 'queued',
  quality: 'queued',
  export: 'queued',
  decomp: 'queued',
  stories: 'queued',
  jira: 'queued',
};

// Define all sub-agents that Super Agent orchestrates
const SUPER_AGENT_SUB_AGENTS: AgentId[] = [
  'docreader', 'struct', 'quality', 'export', 'decomp', 'stories', 'jira',
];

/**
 * Calculate Super Agent status based on all sub-agents
 * - Returns 'failed' if any sub-agent failed
 * - Returns 'success' only if ALL sub-agents succeeded (or completed)
 * - Returns 'running' if Super Agent is active and some agents are still running/queued
 * - Returns 'queued' if Super Agent hasn't started yet
 */
function calculateSuperAgentStatus(statusByAgentId: Record<AgentId, AgentStatus>): AgentStatus {
  const superStatus = statusByAgentId.super;
  if (statusByAgentId.docreader === 'failed' || statusByAgentId.codereader === 'failed') {
    return 'failed';
  }
  const subAgentStatuses = SUPER_AGENT_SUB_AGENTS.map(id => statusByAgentId[id]);
  
  // If Super Agent hasn't started, keep it queued
  if (superStatus === 'queued') {
    return 'queued';
  }
  
  // If any sub-agent failed, Super Agent fails immediately
  if (subAgentStatuses.some(status => status === 'failed')) {
    return 'failed';
  }
  
  // Filter to only agents that have been started (not queued)
  const startedAgents = subAgentStatuses.filter(status => status !== 'queued');
  
  // If no agents have started yet, Super Agent is still running
  if (startedAgents.length === 0) {
    return 'running';
  }
  
  // Check if all started agents have completed successfully
  const allStartedCompleted = startedAgents.every(status => status === 'success');
  
  // Check if there are any agents still queued (not started yet)
  const hasQueuedAgents = subAgentStatuses.some(status => status === 'queued');
  
  // If all started agents completed AND no agents are queued, Super Agent succeeds
  if (allStartedCompleted && !hasQueuedAgents) {
    return 'success';
  }
  
  // Some agents are still running or queued
  return 'running';
}

type ProjectDagSource = {
  prdSections?: unknown[] | null;
  epics?: unknown[] | null;
  stories?: unknown[] | null;
  jiraPayload?: { syncStatus?: string } | null;
  pipelineStatus?: string | null;
  currentStep?: number | null;
  isScopeCreepSession?: boolean;
  ingestionStats?: unknown;
  extractedText?: string | null;
  config?: { codeAwareWorkflow?: boolean; repoUrl?: string } | null;
  codeWorkspace?: { codeContext?: unknown } | null;
};

/** Derive agent DAG statuses from persisted project progress. */
function deriveAgentStatusesFromProject(
  project: ProjectDagSource,
  options?: { scopeCreepSession?: boolean; visibleWizardStep?: number },
): Record<AgentId, AgentStatus> {
  const s: Record<AgentId, AgentStatus> = { ...initialAgentStatus };
  const scopeCreep = options?.scopeCreepSession === true;

  const hasPrd = Array.isArray(project.prdSections) && project.prdSections.length > 0;
  const hasEpics = Array.isArray(project.epics) && project.epics.length > 0;
  const hasStories = Array.isArray(project.stories) && project.stories.length > 0;
  const jiraSynced =
    project.jiraPayload?.syncStatus === 'synced' ||
    project.pipelineStatus === 'jira_pushed' ||
    project.pipelineStatus === 'jira_synced';

  const pipelineOrder = ['idle', 'prd_analyzed', 'decomposed', 'stories_generated', 'tested', 'jira_pushed', 'jira_synced'];
  const ps = project.pipelineStatus ?? 'idle';
  const pipelineIdx = pipelineOrder.indexOf(ps);
  const pipelineReached = (stage: string) => pipelineIdx >= pipelineOrder.indexOf(stage);

  const rawStep = Number(project.currentStep);
  const projectStep = Number.isFinite(rawStep) ? rawStep : project.currentStep ?? 1;
  const stepForDag =
    options?.visibleWizardStep != null
      ? normalizeWizardStepForDag(options.visibleWizardStep)
      : projectStep;
  const onIngestionStep = stepForDag <= 2;

  const hasIngestionArtifacts =
    project.ingestionStats != null ||
    (typeof project.extractedText === 'string' && project.extractedText.trim().length > 0);

  const prdAnalysisDone = scopeCreep
    ? pipelineReached('prd_analyzed') || stepForDag >= 3
    : pipelineReached('prd_analyzed') || (hasPrd && stepForDag >= 3);

  const docReaderDone =
    ps === 'prd_analyzed' ||
    prdAnalysisDone ||
    (hasIngestionArtifacts && ps !== 'idle' && ps !== 'analyzing');

  if (ps === 'analyzing') {
    s.super = 'running';
    s.docreader = 'running';
    s.struct = 'running';
  } else if (docReaderDone) {
    s.docreader = 'success';
    s.super = 'running';
  }

  // Structuring/quality/export run during analyze-prd but belong to step 3+ in the DAG.
  if (!onIngestionStep && prdAnalysisDone) {
    s.docreader = 'success';
    s.struct = 'success';
    s.quality = 'success';
    s.export = 'success';
  }

  if (onIngestionStep) {
    if (project.config?.codeAwareWorkflow) {
      if (project.codeWorkspace?.codeContext) {
        s.codereader = 'success';
      } else if (project.config?.repoUrl?.trim() && s.codereader !== 'failed') {
        s.codereader = 'running';
      }
    }
    if (docReaderDone) {
      s.docreader = 'success';
    }
    if (prdAnalysisDone || ps === 'prd_analyzed') {
      s.struct = 'success';
      s.quality = 'success';
      s.export = 'success';
    }
    s.super = calculateSuperAgentStatus(s);
    return s;
  }

  const decompDone = scopeCreep
    ? pipelineReached('decomposed') || stepForDag >= 4
    : hasEpics || pipelineReached('decomposed') || stepForDag >= 4;
  const storiesDone = scopeCreep
    ? pipelineReached('stories_generated') || stepForDag >= 6
    : hasStories || pipelineReached('stories_generated') || stepForDag >= 6;
  const jiraDone = scopeCreep
    ? pipelineReached('jira_pushed') || pipelineReached('jira_synced')
    : jiraSynced || pipelineReached('jira_pushed') || stepForDag >= 7;

  if (decompDone) {
    s.decomp = 'success';
  }
  if (storiesDone) {
    s.stories = 'success';
  }
  if (jiraDone) {
    s.jira = 'success';
  }

  s.super = calculateSuperAgentStatus(s);
  return s;
}

export const useOrchestrationStore = create<OrchestrationState>()(
  persist(
    (set, get) => ({
      currentRunId: null,
      events: [],
      statusByAgentId: initialAgentStatus,
      activeAgentId: null,
      activeHandoffEdge: null,
      selectedAgentId: null,
      agentMetaById: {
        super: {}, codereader: {}, docreader: {}, struct: {}, quality: {}, export: {}, decomp: {}, 
        stories: {}, jira: {}
      },

      startRun: (runId) => {
        set((state) => {
          // Preserve agents that already completed — only reset running/failed
          const preserved: Record<AgentId, AgentStatus> = { ...initialAgentStatus };
          for (const [id, status] of Object.entries(state.statusByAgentId)) {
            if (status === 'success') {
              preserved[id as AgentId] = 'success';
            }
          }
          preserved.super = 'running';

          return {
            currentRunId: runId,
            events: [
              ...state.events,
              {
                runId,
                type: 'AGENT_STARTED' as const,
                agentId: 'super' as AgentId,
                timestamp: new Date().toISOString(),
                message: 'Super Agent orchestrating workflow...',
              },
            ],
            statusByAgentId: preserved,
            activeAgentId: 'super' as AgentId,
          };
        });
      },

      ensureRun: (runId?) => {
        const state = get();
        if (state.currentRunId) return state.currentRunId;
        const id = runId || Math.random().toString(36).substring(2, 9);
        get().startRun(id); // This call is safe — preserves statuses
        return id;
      },

      addEvent: (event) => {
        set((state) => {
          const newEvents = [...state.events, event];
          const newState: Partial<OrchestrationState> = { events: newEvents };
          let updatedStatuses = { ...state.statusByAgentId };

          // Update status based on event type
          if (event.type === 'AGENT_STARTED' && event.agentId) {
            updatedStatuses[event.agentId] = 'running';
            newState.activeAgentId = event.agentId;
          } else if (event.type === 'AGENT_COMPLETED' && event.agentId) {
            updatedStatuses[event.agentId] = 'success';
            // Don't clear active agent immediately to allow visual transition
          } else if (event.type === 'HUMAN_INPUT_REQUIRED' && event.agentId) {
            updatedStatuses[event.agentId] = 'human';
          } else if (event.type === 'WARNING_RAISED' && event.agentId) {
             // Keep running but mark as warning for final state if needed, or just log
          } else if (event.type === 'RUN_FAILED') {
             // Handle run failure - mark active agent as failed if there is one
             if (state.activeAgentId) {
               updatedStatuses[state.activeAgentId] = 'failed';
             }
             // Also mark the specific agent as failed if agentId is provided
             if (event.agentId) {
               updatedStatuses[event.agentId] = 'failed';
             }
          }
          
          // Recalculate Super Agent status based on all sub-agents
          updatedStatuses.super = calculateSuperAgentStatus(updatedStatuses);
          newState.statusByAgentId = updatedStatuses;
          
          // Update meta
          if (event.agentId) {
             const currentMeta = state.agentMetaById[event.agentId] || {};
             newState.agentMetaById = {
               ...state.agentMetaById,
               [event.agentId]: {
                 ...currentMeta,
                 lastMessage: event.message,
                 inputs: event.payload?.inputsUsed || currentMeta.inputs,
                 outputs: event.payload?.outputsCreated || currentMeta.outputs,
                 tokens: (currentMeta.tokens || 0) + (event.payload?.tokens || 0),
                 latency: (currentMeta.latency || 0) + (event.payload?.latencyMs || 0),
                 warnings: event.payload?.warnings ? [...(currentMeta.warnings || []), ...event.payload.warnings] : currentMeta.warnings
               }
             };
          }

          return newState;
        });
      },

      setAgentStatus: (id, status) => set((state) => {
        const updatedStatuses = { ...state.statusByAgentId, [id]: status };
        // Recalculate Super Agent status when any sub-agent status changes
        updatedStatuses.super = calculateSuperAgentStatus(updatedStatuses);
        return { statusByAgentId: updatedStatuses };
      }),

      setActiveAgent: (id) => set({ activeAgentId: id }),

      setActiveHandoff: (from, to) => set({ activeHandoffEdge: { from, to } }),
      
      clearActiveHandoff: () => set({ activeHandoffEdge: null }),

      setSelectedAgent: (id) => set({ selectedAgentId: id }),

      updateAgentMeta: (id, meta) => set((state) => ({
        agentMetaById: {
          ...state.agentMetaById,
          [id]: { ...state.agentMetaById[id], ...meta }
        }
      })),

      resetRun: () => set({
        currentRunId: null,
        events: [],
        statusByAgentId: initialAgentStatus,
        activeAgentId: null,
        activeHandoffEdge: null,
        selectedAgentId: null,
        agentMetaById: {
          super: {}, codereader: {}, docreader: {}, struct: {}, quality: {}, export: {}, decomp: {},
          stories: {}, jira: {}
        }
      }),

      restoreFromProject: (project, options) => {
        // Only restore persisted statuses if there is no active live run.
        // During a live run, statuses are driven by addEvent — not by project data.
        const current = get();
        const isLiveRunActive =
          current.currentRunId != null ||
          current.statusByAgentId.super === 'running' ||
          Object.values(current.statusByAgentId).some((s) => s === 'running');
        if (isLiveRunActive) return;

        let s = deriveAgentStatusesFromProject(project, {
          ...options,
          visibleWizardStep: options?.visibleWizardStep,
        });
        const visibleStep = options?.visibleWizardStep;
        if (visibleStep != null) {
          s = capAgentStatusesForWizardStep(s, visibleStep, calculateSuperAgentStatus, {
            codeAwareWorkflow: project.config?.codeAwareWorkflow,
          });
        }

        set({
          currentRunId: null,
          events: [],
          statusByAgentId: s,
          activeAgentId: null,
          activeHandoffEdge: null,
          selectedAgentId: null,
          agentMetaById: {
            super: {}, codereader: {}, docreader: {}, struct: {}, quality: {}, export: {}, decomp: {},
            stories: {}, jira: {}
          },
        });
      },

      syncToWizardStep: (project, wizardStep, options) => {
        const current = get();
        const isLiveRunActive =
          current.currentRunId != null ||
          Object.values(current.statusByAgentId).some((s) => s === 'running');
        if (isLiveRunActive) return;

        const derived = deriveAgentStatusesFromProject(project, {
          ...options,
          visibleWizardStep: wizardStep,
        });
        const capped = capAgentStatusesForWizardStep(derived, wizardStep, calculateSuperAgentStatus, {
          codeAwareWorkflow: project.config?.codeAwareWorkflow,
        });
        set((state) => ({
          statusByAgentId: capped,
          activeHandoffEdge: null,
          activeAgentId: state.activeAgentId && capped[state.activeAgentId] === 'queued'
            ? null
            : state.activeAgentId,
        }));
      },

      refreshFromProject: (project, options) => {
        const serverDerived = deriveAgentStatusesFromProject(project, options);

        // Status priority: success > running > human > warning > failed > queued
        const priority: Record<AgentStatus, number> = {
          queued: 0, failed: 1, warning: 2, human: 3, running: 4, success: 5,
        };

        set((state) => {
          const merged: Record<AgentId, AgentStatus> = { ...initialAgentStatus };
          for (const id of Object.keys(initialAgentStatus) as AgentId[]) {
            const current = state.statusByAgentId[id] || 'queued';
            const fromServer = serverDerived[id] || 'queued';
            // Keep whichever is "more advanced" — never downgrade
            merged[id] = priority[fromServer] >= priority[current] ? fromServer : current;
          }
          merged.super = calculateSuperAgentStatus(merged);
          return { statusByAgentId: merged };
        });
      },
    }),
    {
      name: 'orchestration-storage',
      storage: createJSONStorage(() => createUserScopedStorage()),
      merge: (persisted, current) => {
        const p = persisted as Partial<OrchestrationState> | undefined;
        return {
          ...current,
          ...p,
          statusByAgentId: { ...initialAgentStatus, ...p?.statusByAgentId },
          agentMetaById: {
            super: {}, codereader: {}, docreader: {}, struct: {}, quality: {}, export: {}, decomp: {},
            stories: {}, jira: {},
            ...p?.agentMetaById,
          },
        };
      },
    }
  )
);

/** Statuses capped to the visible wizard step (for DAG rendering during live runs). */
export function getDisplayAgentStatuses(
  statuses: Record<AgentId, AgentStatus>,
  wizardStep: number,
  currentRunId?: string | null,
  codeAwareWorkflow?: boolean,
): Record<AgentId, AgentStatus> {
  return capAgentStatusesForWizardStep(
    statuses,
    wizardStep,
    calculateSuperAgentStatus,
    { currentRunId, codeAwareWorkflow },
  );
}
