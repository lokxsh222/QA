import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { ScopeCreepAppShell } from '@/core-ui/components/templates/scope-creep/ScopeCreepAppShell';
import { WizardContent } from '@/core-ui/components/organisms/WizardContent';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { useAuthStore } from '@/core-api/redux/authStore';
import { projectDetailKey } from '@/core-api/api/queryKeys';
import { deriveScopeCreepHighestCompletedStep, deriveScopeCreepResumeStep } from '@/core-ui/utils/wizardStepUtils';
import {
  applyScopeCreepWizardSetup,
  seedScopeCreepProjectCache,
  syncScopeCreepProcessedDocsOnResume,
} from '@/core-ui/utils/scopeCreepWizardSync';
import type { Project } from '@shared/schema';
import type { ScopeCreepContextResponse } from '@/core-ui/utils/scopeCreepUtils';
import { apiFetchInit } from '@/core-api/api/axiosInstance';

interface ScopeCreepWorkflowViewProps {
  urlProjectId?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function fetchScopeCreepProject(projectId: string, signal?: AbortSignal): Promise<Project | null> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (signal?.aborted) return null;
    const res = await fetch(`/api/projects/${projectId}`, apiFetchInit({ signal }));
    if (res.ok) return res.json();
    if (res.status !== 404 || attempt === 5) break;
    await sleep(500 * (attempt + 1));
  }
  return null;
}

function mergeScopeCreepProjectForHydrate(
  fetched: Project,
  cached: Project | undefined,
  urlProjectId: string,
): Project {
  const ws = useWizardStore.getState();
  const stepCandidates = [
    deriveScopeCreepResumeStep({
      pipelineStatus: fetched.pipelineStatus,
      currentStep: fetched.currentStep,
    }),
    cached
      ? deriveScopeCreepResumeStep({
          pipelineStatus: cached.pipelineStatus,
          currentStep: cached.currentStep,
        })
      : 1,
    ws.projectId === urlProjectId ? ws.currentStep : 1,
  ];
  const mergedStep = Math.max(...stepCandidates);
  const pipelineStatus =
    fetched.pipelineStatus === 'analyzing' || cached?.pipelineStatus === 'analyzing'
      ? 'analyzing'
      : fetched.pipelineStatus ?? cached?.pipelineStatus ?? 'idle';
  const attachments =
    (fetched.attachments?.length ? fetched.attachments : cached?.attachments) ?? fetched.attachments ?? [];
  return { ...fetched, currentStep: mergedStep, pipelineStatus, attachments };
}

function hydrateScopeCreepSession(
  urlProjectId: string,
  project: Project,
  ctx: ScopeCreepContextResponse | null,
  queryClient: QueryClient,
  userId: string | null | undefined,
): void {
  const ws = useWizardStore.getState();
  // Mid-ingestion: refresh cache/metadata only — never downgrade step or clear uploads.
  if (ws.projectId === urlProjectId && ws.workflowCurrentStepBusy) {
    seedScopeCreepProjectCache(queryClient, userId, project, ctx);
    applyScopeCreepWizardSetup(project, ctx?.originalProjectName);
    if (ctx?.isScopeCreep) {
      syncScopeCreepProcessedDocsOnResume(project, ctx.baseline);
    }
    return;
  }

  const derived = deriveScopeCreepResumeStep({
    pipelineStatus: project.pipelineStatus,
    currentStep: project.currentStep,
  });
  const finalStep =
    ws.projectId === urlProjectId && ws.currentStep > derived ? ws.currentStep : derived;
  const highestCompleted = deriveScopeCreepHighestCompletedStep(project);

  seedScopeCreepProjectCache(queryClient, userId, project, ctx);

  applyScopeCreepWizardSetup(project, ctx?.originalProjectName);
  useWizardStore.getState().updateProjectSetup({ uploadedContent: '' });

  const localAttachments =
    ws.projectId === urlProjectId ? ws.attachments : [];
  const hasLocalDocContent = localAttachments.some(
    (a) => a.type === 'doc' && Boolean(a.content?.length),
  );
  const attachmentsForResume = hasLocalDocContent
    ? localAttachments
    : ((project.attachments ?? []) as import('@/core-api/redux/wizardStore').Attachment[]);

  useWizardStore.getState().resumeScopeCreepSession(
    urlProjectId,
    finalStep,
    attachmentsForResume,
    undefined,
    highestCompleted,
  );

  const orch = useOrchestrationStore.getState();
  const liveRunActive =
    orch.currentRunId != null ||
    orch.statusByAgentId.super === 'running' ||
    Object.values(orch.statusByAgentId).some((s) => s === 'running');
  if (finalStep <= 1 && !liveRunActive) {
    orch.resetRun();
  } else if (!liveRunActive) {
    orch.restoreFromProject(project, { scopeCreepSession: true });
  }

  if (ctx?.isScopeCreep) {
    syncScopeCreepProcessedDocsOnResume(project, ctx.baseline);
  }
}

function readCachedScopeCreepProject(
  queryClient: QueryClient,
  userId: string | null | undefined,
  urlProjectId: string,
): Project | undefined {
  return (
    queryClient.getQueryData<Project>(projectDetailKey(userId, urlProjectId)) ??
    queryClient.getQueryData<Project>(['/api/projects', urlProjectId]) ??
    undefined
  );
}

/** Bind the URL session id into the wizard store before WizardContent's effects run. */
function pinScopeCreepUrlProject(urlProjectId: string): void {
  const ws = useWizardStore.getState();
  if (ws.projectId === urlProjectId) {
    useWizardStore.setState({ skipInitialWizardReset: true });
    return;
  }
  // Only pin the session id — never force step 1 (would bounce user off step 2 during ingestion).
  useWizardStore.setState({ projectId: urlProjectId, skipInitialWizardReset: true });
}

/**
 * Dedicated scope creep workflow — same shell/colors as Execute Workflow but separate route.
 * URL: /scope-creep-workflow/:projectId
 */
export function ScopeCreepWorkflowView({ urlProjectId }: ScopeCreepWorkflowViewProps) {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.userId);
  const storeProjectId = useWizardStore((s) => s.projectId);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const lastHandledKey = useRef<string | undefined>(undefined);

  // Runs before child useEffects — prevents WizardContent from calling resetWizard() on refresh.
  useLayoutEffect(() => {
    if (!urlProjectId) return;
    pinScopeCreepUrlProject(urlProjectId);
  }, [urlProjectId]);

  useEffect(() => {
    if (!urlProjectId) return;

    const handledKey = `${urlProjectId}:${retryToken}:${userId ?? ''}`;
    if (lastHandledKey.current === handledKey) return;
    lastHandledKey.current = handledKey;

    let cancelled = false;
    const ctrl = new AbortController();

    void (async () => {
      setLoadError(null);
      setSyncWarning('Loading scope creep session…');

      try {
        const project = await fetchScopeCreepProject(urlProjectId, ctrl.signal);
        if (cancelled || ctrl.signal.aborted) return;

        const ctxRes = await fetch(
          `/api/projects/${urlProjectId}/scope-creep-context`,
          apiFetchInit({ signal: ctrl.signal }),
        ).catch(() => null);
        const cachedCtx =
          queryClient.getQueryData<ScopeCreepContextResponse>([
            '/api/projects',
            urlProjectId,
            'scope-creep-context',
          ]) ?? null;
        const ctx: ScopeCreepContextResponse | null =
          ctxRes?.ok ? await ctxRes.json().catch(() => null) : cachedCtx;

        const cached = readCachedScopeCreepProject(queryClient, userId, urlProjectId);
        const resolvedRaw =
          project ??
          cached ??
          null;

        const resolved =
          resolvedRaw && project
            ? mergeScopeCreepProjectForHydrate(project, cached, urlProjectId)
            : resolvedRaw;

        if (!resolved) {
          setSyncWarning('Session is still syncing. You can continue — data will refresh in the background.');
          return;
        }

        if (!resolved.isScopeCreepSession) {
          setLoadError('This project is not a scope creep session.');
          setSyncWarning(null);
          return;
        }

        hydrateScopeCreepSession(urlProjectId, resolved, ctx, queryClient, userId);
        if (!cancelled) {
          setSyncWarning(null);
          setLoadError(null);
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        if (isAbort) return;

        const fallback = readCachedScopeCreepProject(queryClient, userId, urlProjectId);

        if (fallback?.isScopeCreepSession) {
          hydrateScopeCreepSession(
            urlProjectId,
            fallback,
            queryClient.getQueryData(['/api/projects', urlProjectId, 'scope-creep-context']) ?? null,
            queryClient,
            userId,
          );
          setLoadError(null);
          setSyncWarning('Could not refresh from server. Continuing with your in-progress session.');
          return;
        }

        setSyncWarning('Could not refresh from server. Continuing with your in-progress session.');
        setLoadError(null);
      }
    })();

    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [urlProjectId, queryClient, userId, retryToken]);

  useEffect(() => {
    if (!urlProjectId && storeProjectId) {
      fetch(`/api/projects/${storeProjectId}`, apiFetchInit())
        .then((r) => (r.ok ? r.json() : null))
        .then((project: Project | null) => {
          if (project?.isScopeCreepSession) {
            navigate(`/scope-creep-workflow/${storeProjectId}`, { replace: true });
          }
        })
        .catch(() => {});
    }
  }, [urlProjectId, storeProjectId, navigate]);

  if (!urlProjectId) {
    return (
      <div className="flex min-h-[50vh] w-full min-w-0 flex-col items-center justify-center gap-3 p-6">
        <p className="text-sm text-muted-foreground">No scope creep session in this URL.</p>
        <Button variant="outline" onClick={() => navigate('/projects')}>
          Back to Projects
        </Button>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
      {syncWarning && (
        <div className="shrink-0 border-b border-yellow-500/30 bg-yellow-500/10 px-4 py-2 text-xs text-yellow-800 dark:text-yellow-200">
          {syncWarning}
        </div>
      )}
      {loadError && (
        <div className="shrink-0 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive flex items-center justify-between gap-2">
          <span>{loadError}</span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => {
              lastHandledKey.current = undefined;
              setRetryToken((n) => n + 1);
            }}
          >
            Retry
          </Button>
        </div>
      )}
      <ScopeCreepAppShell>
        <WizardContent />
      </ScopeCreepAppShell>
    </div>
  );
}
