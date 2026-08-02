import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { apiRequest } from '@/core-api/api/queryClient';
import { apiFetchInit } from '@/core-api/api/axiosInstance';
import { projectDetailKey, projectListKey, dashboardMetricsKey } from '@/core-api/api/queryKeys';
import { useAuthStore } from '@/core-api/redux/authStore';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { isScopeCreepWorkflowPath } from '@/core-ui/routes';
import type { Project, InsertProject } from '@shared/schema';
import type { SelectedRepoFile } from '@shared/repoConfig';
import { normalizeProjectRepos } from '@shared/repoConfig';

function repoTreeSseTimeoutMs(repoCount: number): number {
  const n = Math.max(1, repoCount);
  return Math.min(3_600_000, 1_200_000 + n * 600_000);
}
// Reads a Server-Sent Events stream from a POST request.
// Ignores heartbeat pings; resolves on "result" event; rejects on "error" event.
// Optional onProgress callback for intermediate progress events.
async function sseRequest<T>(url: string, body: unknown, absoluteTimeoutMs: number, onProgress?: (msg: string, pct: number) => void): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), absoluteTimeoutMs);
  try {
    const res = await fetch(url, apiFetchInit({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    }));
    if (!res.ok) {
      const text = await res.text();
      let msg = text;
      try { msg = JSON.parse(text)?.message || text; } catch {}
      throw new Error(msg);
    }
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw new Error('Stream ended without result');
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        let event: { type?: string; data?: T; message?: string };
        try {
          event = JSON.parse(line.slice(6));
        } catch {
          const raw = line.slice(6).trim();
          if (/^internal server error/i.test(raw)) {
            throw new Error('Server error during pipeline step. Try fewer files or retry in a moment.');
          }
          throw new Error(raw || 'Invalid server response while streaming pipeline result');
        }
        if (event.type === 'result') return event.data as T;
        if (event.type === 'error') throw new Error(event.message);
        if (event.type === 'progress' && onProgress) {
          onProgress(event.message || '', event.percent || 0);
        }
        // heartbeat: continue waiting
      }
    }
  } catch (err) {
    throw wrapSseError(err, absoluteTimeoutMs);
  } finally {
    clearTimeout(timer);
  }
}

function wrapSseError(err: unknown, timeoutMs: number): Error {
  if (err instanceof Error) {
    if (err.name === 'AbortError') {
      return new Error(
        `Repository ingest timed out after ${Math.round(timeoutMs / 60_000)} minutes. ` +
          'Try fewer repos or retry — agents may still be processing on the server.',
      );
    }
    if (/BodyStreamBuffer was aborted/i.test(err.message)) {
      return new Error(
        'Connection closed while caching repositories (timeout or network). Please retry — ' +
          'if you attached many repos, try again or use fewer at once.',
      );
    }
    return err;
  }
  return new Error(String(err));
}

function syncExecutionReadOnly(
  project: Project | undefined,
  userId: string | null | undefined,
  canMutateAny: boolean,
) {
  const setExecutionReadOnly = useWizardStore.getState().setExecutionReadOnly;
  if (!project || !userId) {
    setExecutionReadOnly(false);
    return;
  }
  const otherOwner = !!project.ownerUserId && project.ownerUserId !== userId;
  const readOnly = otherOwner && !canMutateAny;
  setExecutionReadOnly(
    readOnly,
    readOnly ? (project.createdBy?.trim() || 'another user') : null,
  );
}

function assertCanMutateExecution() {
  if (useWizardStore.getState().executionReadOnly) {
    throw new Error('This execution is read-only. Only the owner can make changes.');
  }
}

export function useProject() {
  const projectId = useWizardStore((s) => s.projectId);
  const resetWizard = useWizardStore((s) => s.resetWizard);
  const setStep = useWizardStore((s) => s.setStep);
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.userId);

  const invalidateDashboardMetrics = () => {
    queryClient.invalidateQueries({ queryKey: dashboardMetricsKey(userId) });
  };

  const { data: executionsAccess } = useQuery({
    queryKey: ['/api/executions/access'],
    queryFn: async () => {
      const res = await fetch('/api/executions/access', apiFetchInit());
      if (!res.ok) {
        return { scope: 'mine' as const, canReadAny: false, canMutateAny: false, role: 'business_analyst' };
      }
      return (await res.json()) as {
        scope: 'all' | 'mine';
        canReadAny: boolean;
        canMutateAny: boolean;
        role: string;
      };
    },
    enabled: !!userId,
    staleTime: 5 * 60_000,
  });
  const canMutateAny = !!executionsAccess?.canMutateAny;

  const projectQuery = useQuery<Project>({
    queryKey: projectDetailKey(userId, projectId ?? ''),
    queryFn: async () => {
      const res = await fetch(`/api/projects/${projectId}`, apiFetchInit());
      if (res.status === 404) {
        const err: any = new Error('Project not found');
        err.status = 404;
        throw err;
      }
      if (!res.ok) throw new Error('Failed to fetch project');
      return res.json();
    },
    enabled: !!projectId && !!userId,
    staleTime: 0,
    refetchOnMount: true,
    placeholderData: () => {
      if (!projectId) return undefined;
      return (
        queryClient.getQueryData<Project>(projectDetailKey(userId, projectId)) ??
        queryClient.getQueryData<Project>(['/api/projects', projectId])
      );
    },
    retry: (failureCount, error: any) => {
      if (error?.status === 404 || error?.message?.includes('not found')) return false;
      return failureCount < 2;
    },
  });

  // On 404, reset wizard so user can start fresh (except on scope creep routes — session may still be bootstrapping).
  useEffect(() => {
    if (projectQuery.isError && projectQuery.error && (projectQuery.error as any)?.status === 404) {
      if (isScopeCreepWorkflowPath(window.location.pathname)) {
        return;
      }
      resetWizard();
      setStep(1);
    }
  }, [projectQuery.isError, projectQuery.error, resetWizard, setStep]);

  useEffect(() => {
    syncExecutionReadOnly(projectQuery.data, userId, canMutateAny);
  }, [projectQuery.data, userId, canMutateAny]);

  const createProject = useMutation({
    mutationFn: async (data: InsertProject) => {
      const res = await apiRequest('POST', '/api/projects', data);
      return res.json() as Promise<Project>;
    },
    onSuccess: (project) => {
      useWizardStore.getState().setProjectId(project.id);
      queryClient.setQueryData(projectDetailKey(userId, project.id), project);
      queryClient.invalidateQueries({ queryKey: projectListKey(userId) });
    },
  });

  const runPipeline = useMutation({
    mutationFn: async ({
      step,
      onProgress,
      createdBy,
      selected_files,
    }: {
      step: string;
      onProgress?: (msg: string, pct: number) => void;
      /** PRD author (structuring page / user profile) — stored as `prd_created_by`. */
      createdBy?: string;
      selected_files?: Array<string | SelectedRepoFile>;
    }) => {
      assertCanMutateExecution();
      const activeProjectId = useWizardStore.getState().projectId;
      if (!activeProjectId) throw new Error('No project selected');
      const payload: Record<string, unknown> = createdBy?.trim()
        ? { createdBy: createdBy.trim().slice(0, 512) }
        : {};
      if (selected_files?.length) payload.selected_files = selected_files;
      // Ingestion must receive full file bytes: DB/localStorage often only have metadata (no base64).
      if (step === 'analyze-prd') {
        const atts = useWizardStore.getState().attachments;
        if (atts?.length) payload.attachments = atts;
      }
      // Slow steps use SSE to survive Azure Container Apps 240s idle timeout
      const sseSteps = ['repo-tree', 'analyze-prd', 'decompose', 'stories', 'code-scan'];
      const scanFileCount = selected_files?.length ?? 0;
      const repoCount = normalizeProjectRepos(useWizardStore.getState().projectSetup).length;
      const sseTimeoutMs =
        step === 'code-scan' && scanFileCount > 0
          ? Math.min(1_800_000, 1_200_000 + Math.ceil(scanFileCount / 20) * 45_000)
          : step === 'repo-tree' && repoCount > 0
            ? repoTreeSseTimeoutMs(repoCount)
            : 1_200_000;
      if (sseSteps.includes(step)) {
        return sseRequest<Project>(
          `/api/projects/${activeProjectId}/pipeline/${step}`,
          payload,
          sseTimeoutMs,
          onProgress,
        );
      }
      const res = await apiRequest(
        'POST',
        `/api/projects/${activeProjectId}/pipeline/${step}`,
        payload,
        660_000,
      );
      return res.json() as Promise<Project>;
    },
    onSuccess: (project) => {
      const key = projectDetailKey(userId, project.id);
      queryClient.setQueryData<Project>(key, (old) => {
        const mergedWorkspace = project.codeWorkspace
          ? {
              ...old?.codeWorkspace,
              ...project.codeWorkspace,
              repoTree:
                project.codeWorkspace.repoTree?.length
                  ? project.codeWorkspace.repoTree
                  : old?.codeWorkspace?.repoTree,
            }
          : project.codeWorkspace;
        return { ...project, codeWorkspace: mergedWorkspace };
      });
      queryClient.invalidateQueries({ queryKey: projectListKey(userId) });
    },
    onError: (err: any) => {
      // Only reset wizard if the project record itself is gone (hard 404 from storage).
      // Do NOT reset for agent errors, Jira errors, or any message containing "not found".
      if (err?.status === 404) {
        resetWizard();
        setStep(1);
      }
    },
  });

  const refineQuality = useMutation({
    mutationFn: async ({ clarification, createdBy }: { clarification: string; createdBy?: string }) => {
      assertCanMutateExecution();
      if (!projectId) throw new Error('No project selected');
      // 5-minute timeout — may call structuring + quality agents sequentially
      const res = await apiRequest(
        'POST',
        `/api/projects/${projectId}/refine-quality`,
        {
          clarification,
          ...(createdBy?.trim() ? { createdBy: createdBy.trim().slice(0, 512) } : {}),
        },
        300_000
      );
      return res.json() as Promise<Project>;
    },
    onSuccess: (project) => {
      queryClient.setQueryData(projectDetailKey(userId, project.id), project);
      queryClient.invalidateQueries({ queryKey: projectDetailKey(userId, project.id) });
      invalidateDashboardMetrics();
    },
  });

  const refineSection = useMutation({
    mutationFn: async ({ sectionId, prompt, createdBy }: { sectionId: string; prompt: string; createdBy?: string }) => {
      assertCanMutateExecution();
      if (!projectId) throw new Error('No project selected');
      // 5-minute timeout — calls structuring + quality agents sequentially
      const res = await apiRequest(
        'POST',
        `/api/projects/${projectId}/refine-section`,
        {
          sectionId,
          prompt,
          ...(createdBy?.trim() ? { createdBy: createdBy.trim().slice(0, 512) } : {}),
        },
        300_000
      );
      return res.json() as Promise<Project>;
    },
    onSuccess: (project) => {
      queryClient.setQueryData(projectDetailKey(userId, project.id), project);
      queryClient.invalidateQueries({ queryKey: projectDetailKey(userId, project.id) });
      invalidateDashboardMetrics();
    },
  });

  const regeneratePrd = useMutation({
    mutationFn: async ({ requirements, createdBy, documentType }: { requirements: string; createdBy?: string; documentType?: 'prd' | 'hld' }) => {
      assertCanMutateExecution();
      if (!projectId) throw new Error('No project selected');
      return sseRequest<Project>(
        `/api/projects/${projectId}/regenerate-prd`,
        {
          requirements,
          documentType: documentType ?? 'prd',
          ...(createdBy?.trim() ? { createdBy: createdBy.trim().slice(0, 512) } : {}),
        },
        600_000
      );
    },
    onSuccess: (project) => {
      queryClient.setQueryData(projectDetailKey(userId, project.id), project);
      queryClient.invalidateQueries({ queryKey: projectDetailKey(userId, project.id) });
      invalidateDashboardMetrics();
    },
  });

  const refineStory = useMutation({
    mutationFn: async ({ storyId, prompt }: { storyId: string; prompt: string }) => {
      assertCanMutateExecution();
      if (!projectId) throw new Error('No project selected');
      const res = await apiRequest('POST', `/api/projects/${projectId}/refine-story`, { storyId, prompt });
      return res.json() as Promise<Project>;
    },
    onSuccess: (project) => {
      queryClient.setQueryData(projectDetailKey(userId, project.id), project);
      queryClient.invalidateQueries({ queryKey: projectDetailKey(userId, project.id) });
      invalidateDashboardMetrics();
    },
  });

  const updateProject = useMutation({
    mutationFn: async (data: Partial<Project>) => {
      assertCanMutateExecution();
      if (!projectId) throw new Error('No project selected');
      const res = await apiRequest('PATCH', `/api/projects/${projectId}`, data);
      if (!res.ok) throw new Error('Failed to update project');
      return res.json() as Promise<Project>;
    },
    onSuccess: (project) => {
      queryClient.setQueryData(projectDetailKey(userId, project.id), project);
      queryClient.invalidateQueries({ queryKey: projectDetailKey(userId, project.id) });
      invalidateDashboardMetrics();
    },
    onError: (error) => {
      console.error('Update project error:', error);
    }
  });

  const executionReadOnly = useWizardStore((s) => s.executionReadOnly);

  return {
    project: projectQuery.data,
    isLoading: projectQuery.isLoading,
    executionReadOnly,
    createProject,
    runPipeline,
    refineQuality,
    refineSection,
    refineStory,
    regeneratePrd,
    updateProject,
  };
}