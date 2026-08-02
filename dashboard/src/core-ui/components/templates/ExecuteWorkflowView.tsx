import React, { useEffect, useRef } from 'react';
import { useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { apiFetchInit } from '@/core-api/api/axiosInstance';
import { useAuthStore } from '@/core-api/redux/authStore';
import { projectDetailKey } from '@/core-api/api/queryKeys';
import { AppShell } from '@/core-ui/layout/AppShell';
import { WizardContent } from '@/core-ui/components/organisms/WizardContent';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { deriveResumeFloor, normalizeWizardResumeStep } from '@/core-ui/utils/wizardStepUtils';
import { stripAttachmentMetadataFromDescription } from '@/core-ui/utils/projectDescriptionUtils';
import { normalizeProjectRepos } from '@shared/repoConfig';

interface ExecuteWorkflowViewProps {
  urlProjectId?: string;
}

/**
 * Execute Workflow view — renders the existing wizard (9 steps) with AppShell.
 *
 * Session restoration logic:
 * - If the URL contains a projectId (e.g. /workflow/abc123), load that project.
 * - If no projectId in URL but one exists in localStorage (from a previous session),
 *   redirect to /workflow/:projectId so the URL stays in sync.
 * - If neither, start a fresh wizard (Step 1).
 */
export function ExecuteWorkflowView({ urlProjectId }: ExecuteWorkflowViewProps) {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.userId);
  const storeProjectId = useWizardStore((s) => s.projectId);
  /** Track which urlProjectId we already handled so we re-run when it changes */
  const lastHandledUrl = useRef<string | undefined>(undefined);

  useEffect(() => {
    // Skip if we already handled this exact URL
    if (lastHandledUrl.current === (urlProjectId ?? '')) return;
    lastHandledUrl.current = urlProjectId ?? '';

    if (urlProjectId) {
      // Always fetch latest project data to keep DAG in sync and populate TanStack Query cache
      const ctrl = new AbortController();
      const abortTimer = setTimeout(() => ctrl.abort(), 20_000);
      fetch(`/api/projects/${urlProjectId}`, apiFetchInit({ signal: ctrl.signal }))
        .then(r => r.ok ? r.json() : null)
        .then(project => {
          clearTimeout(abortTimer);
          if (project) {
            if (project.isScopeCreepSession) {
              navigate(`/scope-creep-workflow/${urlProjectId}`, { replace: true });
              return;
            }

            const rawStep = Number(project.currentStep);
            let step = normalizeWizardResumeStep(
              Number.isFinite(rawStep)
                ? (project.currentStep as number)
                : (project.currentStep ?? 1)
            );
            const floor = deriveResumeFloor({
              pipelineStatus: project.pipelineStatus,
              stories: project.stories,
              epics: project.epics,
              prdSections: project.prdSections,
              jiraPayload: project.jiraPayload,
            });
            step = Math.max(step, floor);

            // Populate the TanStack Query cache (same key as useProject) so wizard steps get full hydrated data
            if (userId) {
              queryClient.setQueryData(projectDetailKey(userId, urlProjectId), project);
            }

            void (async () => {
              let canMutateAny = false;
              try {
                const accessRes = await fetch('/api/executions/access', apiFetchInit());
                if (accessRes.ok) {
                  const access = (await accessRes.json()) as { canMutateAny?: boolean };
                  canMutateAny = !!access.canMutateAny;
                }
              } catch {
                /* keep default */
              }
              const otherOwner = !!project.ownerUserId && !!userId && project.ownerUserId !== userId;
              const readOnly = otherOwner && !canMutateAny;
              useWizardStore.getState().setExecutionReadOnly(
                readOnly,
                readOnly ? (project.createdBy?.trim() || 'another user') : null,
              );
            })();

            // Populate wizard store projectSetup so Step 1 shows name/domain/platform/description
            const repos = normalizeProjectRepos(project.config ?? {});
            const primary = repos[0];
            useWizardStore.getState().updateProjectSetup({
              name: project.name || '',
              domain: project.domain || '',
              platform: project.platform || '',
              description: stripAttachmentMetadataFromDescription(project.description),
              jiraProjectKey: project.jiraProjectKey?.trim().toUpperCase() ?? '',
              jiraSiteUrl: project.jiraSiteUrl?.trim().replace(/\/$/, '') ?? '',
              jiraProjectName: '',
              repos,
              repoUrl: primary?.url ?? project.config?.repoUrl ?? '',
              repoBranch: primary?.branch ?? project.config?.repoBranch ?? '',
            });
            const cfg = project.config;
            if (cfg) {
              useWizardStore.setState((state) => ({
                toggles: {
                  ...state.toggles,
                  grounded: cfg.grounded ?? state.toggles.grounded,
                  feStoriesOnly: cfg.feStoriesOnly ?? state.toggles.feStoriesOnly,
                  autoGenerateAssets: cfg.autoGenerateAssets ?? state.toggles.autoGenerateAssets,
                  generateUiPrompt: cfg.generateUiPrompt ?? state.toggles.generateUiPrompt,
                  codeAwareWorkflow: cfg.codeAwareWorkflow ?? false,
                },
              }));
            }

            // Only preserve a higher wizard step for the SAME project (in-flight pipeline).
            // Switching to a different project (e.g. new scope creep session) must use server step.
            const wizardState = useWizardStore.getState();
            let finalStep = step;
            if (wizardState.projectId === urlProjectId) {
              finalStep = Math.max(step, wizardState.currentStep);
              if (wizardState.workflowCurrentStepBusy || wizardState.currentStep > step) {
                finalStep = Math.max(finalStep, wizardState.currentStep);
              }
            }
            wizardState.resumeExistingProject(urlProjectId, finalStep);
            // Always restore orchestration state from fresh DB data (execute workflow only).
            useOrchestrationStore.getState().restoreFromProject(project);
          }
        })
        .catch(() => {
          clearTimeout(abortTimer);
          // Project not found or timed out — start fresh
        });
    } else if (storeProjectId) {
      // No projectId in URL but store has one from localStorage — fix the URL
      fetch(`/api/projects/${storeProjectId}`, { credentials: 'include' })
        .then((r) => (r.ok ? r.json() : null))
        .then((project) => {
          if (project?.isScopeCreepSession) {
            return;
          }
          navigate(`/workflow/${storeProjectId}`, { replace: true });
        })
        .catch(() => {});
    }
    // If neither exists, WizardContent will start a fresh wizard
  }, [urlProjectId, storeProjectId, navigate, queryClient, userId]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <AppShell>
        <WizardContent />
      </AppShell>
    </div>
  );
}
