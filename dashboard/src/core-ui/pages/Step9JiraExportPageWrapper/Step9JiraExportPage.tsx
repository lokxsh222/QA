import React, { useState, useEffect, useMemo } from 'react';
import { useLocation } from 'wouter';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { useProject } from '@/core-ui/hooks/useProject';
import { useScopeCreepContext } from '@/core-ui/hooks/useScopeCreepContext';
import { useWorkflowStepBusy } from '@/core-ui/hooks/useWorkflowStepBusy';
import { partitionByBaseline, isScopeCreepSessionJiraPushed } from '@/core-ui/utils/scopeCreepUtils';
import { IncrementalBadge } from '@/core-ui/components/molecules/scope-creep/IncrementalBadge';
import { BaselineBadge } from '@/core-ui/components/molecules/scope-creep/BaselineBadge';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/core-ui/components/atoms/ui/card';
import { Label } from '@/core-ui/components/atoms/ui/label';
import { Textarea } from '@/core-ui/components/atoms/ui/textarea';
import {
  ArrowUpRight,
  Download,
  CheckCircle,
  XCircle,
  RotateCcw,
  Loader2,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Palette,
  Star,
} from 'lucide-react';
import { useToast } from '@/core-ui/hooks/use-toast';
import { renderAllPrdDiagrams } from '@/core-ui/utils/mermaidPrdExport';
import { useAuthStore } from '@/core-api/redux/authStore';
import { projectDetailKey, projectListKey } from '@/core-api/api/queryKeys';
import { jiraOpenUrlStorageKey } from '@/core-ui/auth/authSessionSync';
import { downloadAuthenticatedGet, apiFetchInit } from '@/core-api/api/axiosInstance';

function readPersistedJiraOpenUrl(userId: string | null | undefined, projectId: string | undefined): string | null {
  if (!userId || !projectId) return null;
  try {
    const scoped = localStorage.getItem(jiraOpenUrlStorageKey(userId, projectId));
    if (scoped) return scoped;
    const legacy = localStorage.getItem(`phtnai_jira_open_url_${projectId}`);
    if (legacy) {
      localStorage.setItem(jiraOpenUrlStorageKey(userId, projectId), legacy);
      localStorage.removeItem(`phtnai_jira_open_url_${projectId}`);
      return legacy;
    }
    return null;
  } catch {
    return null;
  }
}

function writePersistedJiraOpenUrl(userId: string, projectId: string, url: string) {
  if (!url.trim() || !userId) return;
  try {
    localStorage.setItem(jiraOpenUrlStorageKey(userId, projectId), url);
  } catch {
    /* ignore */
  }
}

function jiraBrowseUrlFromPayload(projectKey: string, projectUrl?: string | null): string | null {
  const key = projectKey.trim();
  if (!key) return null;
  if (projectUrl?.trim()) return projectUrl.trim();
  return null;
}

interface JiraPushResult {
  projectKey: string;
  projectUrl: string;
  epicCount: number;
  storyCount: number;
  testCaseCount: number;
  failedCount: number;
  syncStatus: string;
}

export default function Step9_JiraExport() {
  const { toast } = useToast();
  const userId = useAuthStore((s) => s.userId);
  const { project, updateProject } = useProject();
  const { isScopeCreepMode, baselineSets } = useScopeCreepContext();
  const projectId = useWizardStore((s) => s.projectId);
  const currentStep = useWizardStore((s) => s.currentStep);
  const { resetWizard, setStep } = useWizardStore();
  const queryClient = useQueryClient();
  const [isPushing, setIsPushing] = useState(false);
  const [pushResult, setPushResult] = useState<JiraPushResult | null>(null);
  const [pushError, setPushError] = useState<string | null>(null);
  const [persistedJiraUrl, setPersistedJiraUrl] = useState<string | null>(() => {
    return readPersistedJiraOpenUrl(userId, projectId ?? undefined);
  });

  const jiraPayload = project?.jiraPayload;

  /** URL for "Open in Jira" must survive remounts between Jira and UI Prompt, refetches, and in-memory state loss — not only `pushResult`. */
  const jiraOpenUrl = useMemo(() => {
    // Priority 1: Current push result
    if (pushResult?.projectUrl?.trim()) return pushResult.projectUrl.trim();
    // Priority 2: Persisted URL in state (survives re-renders)
    if (persistedJiraUrl?.trim()) return persistedJiraUrl.trim();
    // Priority 3: Try reading from localStorage again
    const persisted = readPersistedJiraOpenUrl(userId, project?.id);
    if (persisted?.trim()) return persisted.trim();
    // Priority 4: Check if server has projectUrl in jiraPayload (for existing projects)
    if (jiraPayload?.projectUrl?.trim()) return jiraPayload.projectUrl.trim();
    // Priority 5: Construct from project key (cloned parent key works for scope creep)
    if (jiraPayload?.projectKey?.trim()) {
      const fromKey = jiraBrowseUrlFromPayload(jiraPayload.projectKey, jiraPayload.projectUrl);
      if (fromKey) return fromKey;
    }
    return null;
  }, [pushResult, persistedJiraUrl, project?.id, jiraPayload?.projectKey, jiraPayload?.projectUrl]);

  // Returning from UI Prompt (7.5) remounts this step; refetch so sync state matches server.
  useEffect(() => {
    const onJiraMain = currentStep === 7 || currentStep === 8 || currentStep === 9;
    if (!onJiraMain || !projectId) return;
    if (userId) void queryClient.invalidateQueries({ queryKey: projectListKey(userId) });
  }, [currentStep, projectId, queryClient, userId]);

  // Sync persisted URL from localStorage when project changes
  useEffect(() => {
    if (!projectId) return;
    
    // First try localStorage
    const url = readPersistedJiraOpenUrl(userId, projectId ?? undefined);
    if (url && url !== persistedJiraUrl) {
      setPersistedJiraUrl(url);
      return;
    }
    
    // If no localStorage, check if server has projectUrl in jiraPayload (for existing projects)
    if (jiraPayload?.projectUrl?.trim() && jiraPayload.projectUrl !== persistedJiraUrl) {
      setPersistedJiraUrl(jiraPayload.projectUrl.trim());
      // Also save to localStorage for future use
      if (userId) writePersistedJiraOpenUrl(userId, projectId, jiraPayload.projectUrl.trim());
    }
  }, [projectId, persistedJiraUrl, jiraPayload?.projectUrl, userId]);

  const epicCount = project?.epics?.length ?? 0;
  const storyCount = project?.stories?.length ?? 0;

  const existingEpics = useMemo(
    () =>
      isScopeCreepMode
        ? partitionByBaseline(project?.epics ?? [], (e) => e.id, baselineSets.epics).existing
        : project?.epics ?? [],
    [isScopeCreepMode, project?.epics, baselineSets.epics],
  );
  const newEpicsList = useMemo(
    () =>
      isScopeCreepMode
        ? partitionByBaseline(project?.epics ?? [], (e) => e.id, baselineSets.epics).incremental
        : [],
    [isScopeCreepMode, project?.epics, baselineSets.epics],
  );
  const existingStories = useMemo(
    () =>
      isScopeCreepMode
        ? partitionByBaseline(project?.stories ?? [], (s) => s.id, baselineSets.stories).existing
        : project?.stories ?? [],
    [isScopeCreepMode, project?.stories, baselineSets.stories],
  );
  const newStoriesList = useMemo(
    () =>
      isScopeCreepMode
        ? partitionByBaseline(project?.stories ?? [], (s) => s.id, baselineSets.stories).incremental
        : [],
    [isScopeCreepMode, project?.stories, baselineSets.stories],
  );

  const pendingNewEpics = useMemo(
    () =>
      isScopeCreepMode
        ? newEpicsList.filter((e) => !project?.jiraIdMaps?.epics?.[e.id])
        : [],
    [isScopeCreepMode, newEpicsList, project?.jiraIdMaps?.epics],
  );
  const pendingNewStories = useMemo(
    () =>
      isScopeCreepMode
        ? newStoriesList.filter((s) => !project?.jiraIdMaps?.stories?.[s.id])
        : [],
    [isScopeCreepMode, newStoriesList, project?.jiraIdMaps?.stories],
  );

  const sessionJiraPushed = isScopeCreepSessionJiraPushed(project);
  const pipelinePushed = isScopeCreepMode
    ? sessionJiraPushed
    : project?.pipelineStatus === 'jira_pushed' || project?.pipelineStatus === 'jira_synced';

  const synced = useMemo(
    () => {
      if (isScopeCreepMode) {
        return sessionJiraPushed && pendingNewEpics.length === 0 && pendingNewStories.length === 0;
      }
      if (pushResult?.syncStatus === 'complete' || pushResult?.syncStatus === 'partial') {
        return true;
      }
      return (
        jiraPayload?.syncStatus === 'synced' ||
        (jiraPayload?.syncStatus as string) === 'complete' ||
        pipelinePushed
      );
    },
    [pushResult, jiraPayload?.syncStatus, pipelinePushed, isScopeCreepMode, sessionJiraPushed, pendingNewEpics.length, pendingNewStories.length],
  );

  const exportEpicCount = isScopeCreepMode ? pendingNewEpics.length : epicCount;
  const exportStoryCount = isScopeCreepMode ? pendingNewStories.length : storyCount;
  const totalNewEpicCount = isScopeCreepMode ? newEpicsList.length : epicCount;
  const totalNewStoryCount = isScopeCreepMode ? newStoriesList.length : storyCount;

  // Keep scope creep DAG in sync when viewing Jira step (parent jiraPayload must not fake success).
  useEffect(() => {
    if (!isScopeCreepMode || !project || isPushing) return;
    useOrchestrationStore.getState().refreshFromProject(project, { scopeCreepSession: true });
  }, [isScopeCreepMode, isPushing, project?.id, project?.pipelineStatus, project?.stories?.length, project?.epics?.length]);

  const handlePushToJira = async () => {
    if (!project?.id) return;
    setIsPushing(true);
    setPushError(null);

    const orch = useOrchestrationStore.getState();
    const runId = orch.ensureRun();
    orch.addEvent({
      runId,
      type: 'AGENT_STARTED',
      agentId: 'jira',
      timestamp: new Date().toISOString(),
      message: isScopeCreepMode ? 'Pushing new scope creep items to Jira...' : 'Pushing to Jira Cloud...',
    });

    try {
      const jiraProjectKey =
        project.jiraProjectKey?.trim().toUpperCase() ||
        jiraPayload?.projectKey?.trim().toUpperCase() ||
        project.name?.trim().toUpperCase().replace(/\s+/g, '').slice(0, 10);
      const jiraSiteUrl = project.jiraSiteUrl?.trim().replace(/\/$/, '');

      const res = await fetch(`/api/projects/${project.id}/jira-push`, apiFetchInit({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(jiraProjectKey ? { jiraProjectKey } : {}),
          ...(jiraSiteUrl ? { jiraSiteUrl } : {}),
        }),
      }));

      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: 'Unknown error' }));
        throw new Error(err.message || `Failed with status ${res.status}`);
      }

      const data = await res.json();
      const result: JiraPushResult = data.jiraPushResult;
      setPushResult(result);
      if (result.projectUrl?.trim() && userId) {
        writePersistedJiraOpenUrl(userId, project.id, result.projectUrl);
        setPersistedJiraUrl(result.projectUrl.trim());
      }

      if (data?.id && userId) {
        queryClient.setQueryData(projectDetailKey(userId, data.id), data);
      }

      const orchAfter = useOrchestrationStore.getState();
      orchAfter.addEvent({
        runId: orchAfter.currentRunId || runId,
        type: 'AGENT_COMPLETED',
        agentId: 'jira',
        timestamp: new Date().toISOString(),
        message: `Jira sync complete. Created ${result.epicCount} epics and ${result.storyCount} stories.`,
      });
      if (data?.id) {
        orchAfter.refreshFromProject(data, { scopeCreepSession: isScopeCreepMode });
      }

      if (userId) queryClient.invalidateQueries({ queryKey: projectListKey(userId) });

      toast({
        title: result.failedCount === 0 ? "Jira Sync Complete!" : "Jira Sync Partial",
        description: `Created ${result.epicCount} epics, ${result.storyCount} stories, and ${result.testCaseCount || 0} test cases in ${result.projectKey}.`,
      });
    } catch (err: any) {
      setPushError(err.message);

      const orchFail = useOrchestrationStore.getState();
      orchFail.addEvent({
        runId: orchFail.currentRunId || runId,
        type: 'RUN_FAILED',
        agentId: 'jira',
        timestamp: new Date().toISOString(),
        message: `Jira push failed: ${err.message}`,
      });

      toast({
        title: "Jira Push Failed",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setIsPushing(false);
    }
  };

  const [isDownloadingPRD, setIsDownloadingPRD] = useState(false);

  const [feedbackRating, setFeedbackRating] = useState<number | null>(null);
  const [feedbackComment, setFeedbackComment] = useState('');

  useEffect(() => {
    if (project?.userFeedbackRating != null && project.userFeedbackRating >= 1 && project.userFeedbackRating <= 5) {
      setFeedbackRating(project.userFeedbackRating);
    }
    if (typeof project?.userFeedbackComment === 'string') {
      setFeedbackComment(project.userFeedbackComment);
    }
  }, [project?.userFeedbackComment, project?.userFeedbackRating]);

  useWorkflowStepBusy(isPushing || isDownloadingPRD || updateProject.isPending);

  const handleSubmitFeedback = async () => {
    if (!project?.id || feedbackRating == null) {
      toast({ title: 'Select a rating', description: 'Please choose 1–5 stars before submitting.', variant: 'destructive' });
      return;
    }
    try {
      await updateProject.mutateAsync({
        userFeedbackRating: feedbackRating,
        userFeedbackComment: feedbackComment.trim() ? feedbackComment.trim() : null,
      });
      toast({ title: 'Feedback saved', description: 'Thank you for helping us improve the agent.' });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Could not save feedback.';
      toast({ title: 'Save failed', description: msg, variant: 'destructive' });
    }
  };

  const handleDownloadUiPrompt = async () => {
    if (!project?.id) return;
    try {
      await downloadAuthenticatedGet(
        `/api/projects/${project.id}/download/ui-prompt`,
        `${(project.name || 'UI_Prompt').replace(/[^a-zA-Z0-9._-]+/g, '_')}_ui_prompt.docx`,
      );
      toast({ title: 'Download Complete', description: 'UI prompt downloaded.' });
    } catch (e: unknown) {
      toast({
        title: 'Download Failed',
        description: e instanceof Error ? e.message : 'Please try again.',
        variant: 'destructive',
      });
    }
  };

  const handleDownloadExcel = async () => {
    if (!project?.id) return;
    try {
      await downloadAuthenticatedGet(
        `/api/projects/${project.id}/download/excel`,
        `${(project.name || 'Project').replace(/\s+/g, '_')}_artifacts.xlsx`,
      );
      toast({ title: 'Download Complete', description: 'Excel downloaded.' });
    } catch (e: unknown) {
      toast({
        title: 'Download Failed',
        description: e instanceof Error ? e.message : 'Please try again.',
        variant: 'destructive',
      });
    }
  };

  const handleDownloadPRD = async () => {
    if (!project?.id) return;
    setIsDownloadingPRD(true);
    toast({ title: 'Preparing PRD', description: 'Rendering diagrams for export...' });
    try {
      const sections = project?.prdSections || [];
      const diagrams = await renderAllPrdDiagrams(sections);
      const response = await fetch(
        `/api/projects/${project.id}/download/prd`,
        apiFetchInit({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ format: 'pdf', diagrams }),
        }),
      );
      if (!response.ok) throw new Error(`Server returned ${response.status}`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(project.name || 'PRD').replace(/[^a-zA-Z0-9._-]+/g, '_')}_PRD.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast({ title: 'Download Complete', description: 'PDF downloaded successfully.' });
    } catch (err: any) {
      toast({ title: 'Download Failed', description: err?.message || 'Please try again.', variant: 'destructive' });
    } finally {
      setIsDownloadingPRD(false);
    }
  };

  const [, navigate] = useLocation();

  const handleNewProject = () => {
    // Clear persisted Jira URL when starting a new project
    if (projectId) {
      try {
        if (userId) localStorage.removeItem(jiraOpenUrlStorageKey(userId, projectId));
        localStorage.removeItem(`phtnai_jira_open_url_${projectId}`);
      } catch {
        /* ignore */
      }
    }
    setPersistedJiraUrl(null);
    resetWizard();
    useOrchestrationStore.getState().resetRun();
    navigate('/workflow');
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground" data-testid="text-step-title">
          {isScopeCreepMode
            ? 'Review new stories and epics that will be pushed to Jira. Existing items from the published project stay unchanged.'
            : 'Review items that will be exported to your Jira project.'}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{isScopeCreepMode ? 'Incremental Jira Push' : 'Items to Export'}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-8">
          {isScopeCreepMode ? (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4 max-w-lg mx-auto">
                <div className="p-4 rounded-lg bg-green-500/10 border border-green-500/20 text-center">
                  <p className="text-3xl font-bold text-green-600 dark:text-green-400">{totalNewEpicCount}</p>
                  <p className="text-xs text-muted-foreground mt-1 flex items-center justify-center gap-1">
                    New epics <IncrementalBadge />
                  </p>
                </div>
                <div className="p-4 rounded-lg bg-green-500/10 border border-green-500/20 text-center">
                  <p className="text-3xl font-bold text-green-600 dark:text-green-400">{totalNewStoryCount}</p>
                  <p className="text-xs text-muted-foreground mt-1 flex items-center justify-center gap-1">
                    New stories <IncrementalBadge />
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 max-w-lg mx-auto text-center text-sm text-muted-foreground">
                <div>
                  <span className="font-semibold text-foreground">{existingEpics.length}</span> existing epics{' '}
                  <BaselineBadge />
                </div>
                <div>
                  <span className="font-semibold text-foreground">{existingStories.length}</span> existing stories{' '}
                  <BaselineBadge />
                </div>
              </div>
              {(pendingNewEpics.length > 0 || pendingNewStories.length > 0) && (
                <div className="rounded-lg border border-green-500/20 bg-green-500/5 p-4 max-h-48 overflow-y-auto">
                  <p className="text-sm font-semibold mb-2">Will push to Jira</p>
                  <ul className="space-y-1 text-sm">
                    {pendingNewEpics.slice(0, 10).map((epic) => (
                      <li key={epic.id} className="flex items-center gap-2">
                        <IncrementalBadge />
                        <span className="font-mono text-xs">{epic.id}</span>
                        <span className="truncate">{epic.name}</span>
                      </li>
                    ))}
                    {pendingNewStories.slice(0, 20).map((story) => (
                      <li key={story.id} className="flex items-center gap-2">
                        <IncrementalBadge />
                        <span className="font-mono text-xs">{story.id}</span>
                        <span className="truncate">{story.title}</span>
                      </li>
                    ))}
                    {pendingNewEpics.length + pendingNewStories.length > 20 && (
                      <li className="text-xs text-muted-foreground">
                        + {Math.max(0, pendingNewEpics.length + pendingNewStories.length - 20)} more
                      </li>
                    )}
                  </ul>
                </div>
              )}
              {pendingNewStories.length === 0 && pendingNewEpics.length === 0 && totalNewStoryCount + totalNewEpicCount > 0 && (
                <p className="text-sm text-center text-muted-foreground">
                  All new epics and stories in this session are already synced to Jira.
                </p>
              )}
              {totalNewStoryCount === 0 && totalNewEpicCount === 0 && (
                <p className="text-sm text-center text-muted-foreground">
                  No new stories yet. Generate stories in earlier steps before pushing to Jira.
                </p>
              )}
              {existingStories.length > 0 && (
                <div className="rounded-lg border border-border/60 bg-muted/20 p-4 max-h-64 overflow-y-auto">
                  <p className="text-sm font-semibold mb-2 flex items-center gap-2">
                    Published baseline in Jira <BaselineBadge />
                  </p>
                  <ul className="space-y-1 text-sm">
                    {existingStories.slice(0, 30).map((story) => {
                      const jiraKey =
                        project?.jiraIdMaps?.stories?.[story.id] ??
                        (project?.jiraIdMaps?.stories as Record<string, string> | undefined)?.[story.id];
                      return (
                        <li key={story.id} className="flex items-center gap-2 min-w-0">
                          <BaselineBadge />
                          {jiraKey ? (
                            <span className="font-mono text-xs shrink-0 text-[#E8B867]">{jiraKey}</span>
                          ) : (
                            <span className="font-mono text-xs shrink-0 text-muted-foreground">{story.id}</span>
                          )}
                          <span className="truncate">{story.title}</span>
                        </li>
                      );
                    })}
                    {existingStories.length > 30 && (
                      <li className="text-xs text-muted-foreground">
                        + {existingStories.length - 30} more existing stories
                      </li>
                    )}
                  </ul>
                </div>
              )}
            </div>
          ) : (
          <div>
            <div className="grid grid-cols-2 gap-4 max-w-md mx-auto">
              <div className="p-4 rounded-lg bg-[#E8B867]/10 border border-[#E8B867]/20 text-center">
                <p className="text-3xl font-bold text-[#E8B867]">{epicCount}</p>
                <p className="text-xs text-muted-foreground mt-1">Epics</p>
              </div>
              <div className="p-4 rounded-lg bg-purple-500/10 border border-purple-500/20 text-center">
                <p className="text-3xl font-bold text-purple-400">{storyCount}</p>
                <p className="text-xs text-muted-foreground mt-1">User Stories</p>
              </div>
            </div>
          </div>
          )}

          <div className="border-t pt-6 flex flex-col justify-center items-center space-y-6">
            {pushError ? (
              <div className="flex flex-col items-center animate-in zoom-in duration-300">
                <div className="w-16 h-16 bg-red-500/10 rounded-full flex items-center justify-center mb-4">
                  <XCircle className="w-8 h-8 text-red-500" />
                </div>
                <h3 className="font-bold text-xl text-red-500">Push Failed</h3>
                <p className="text-sm text-muted-foreground mb-2 text-center max-w-xs">{pushError}</p>
                <p className="text-xs text-muted-foreground text-center max-w-sm mb-4">
                  Already-pushed items will be skipped automatically on retry — no duplicates.
                </p>
                <Button size="lg" onClick={handlePushToJira} disabled={isPushing} className="mt-2 gap-2" data-testid="button-retry">
                  {isPushing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />} Retry
                </Button>
              </div>
            ) : !synced ? (
              <>
                <div className="text-center space-y-2">
                  <p className="text-sm text-muted-foreground">
                    {isScopeCreepMode
                      ? `Will push ${exportEpicCount} new epic(s) and ${exportStoryCount} new story(ies) to Jira. ${existingStories.length} existing stories will not be changed.`
                      : `Will export ${epicCount} epics and ${storyCount} stories to the configured Jira project.`}
                  </p>
                  {(project?.jiraProjectKey || project?.jiraSiteUrl) && (
                    <p className="text-xs text-muted-foreground">
                      Target:{' '}
                      <span className="font-mono text-foreground/80">
                        {project.jiraProjectKey || jiraPayload?.projectKey || '—'}
                      </span>
                      {project.jiraSiteUrl ? (
                        <>
                          {' '}on{' '}
                          <span className="font-mono text-foreground/80">{project.jiraSiteUrl}</span>
                        </>
                      ) : null}
                    </p>
                  )}
                </div>
                <Button
                  size="lg"
                  onClick={handlePushToJira}
                  disabled={isPushing || (isScopeCreepMode && exportStoryCount === 0 && exportEpicCount === 0)}
                  className="w-full max-w-xs gap-2"
                  data-testid="button-sync"
                >
                  {isPushing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> Pushing to Jira...
                    </>
                  ) : (
                    <>
                      <ArrowUpRight className="w-4 h-4" />{' '}
                      {isScopeCreepMode
                        ? `Push ${exportStoryCount} new ${exportStoryCount === 1 ? 'story' : 'stories'} to Jira`
                        : 'Push to Jira'}
                    </>
                  )}
                </Button>
                {isPushing && (
                  <p className="text-xs text-muted-foreground animate-pulse">
                    Exporting... this may take a moment.
                  </p>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center animate-in zoom-in duration-300">
                <div className="w-16 h-16 bg-green-500/10 rounded-full flex items-center justify-center mb-4">
                  <CheckCircle className="w-8 h-8 text-green-500" />
                </div>
                <h3 className="font-bold text-xl text-green-500" data-testid="text-sync-status">
                  {pushResult?.failedCount ? 'Partially Synced' : 'Sync Complete!'}
                </h3>
                <p className="text-sm text-muted-foreground mb-2">
                  {pushResult
                    ? `Created ${pushResult.epicCount} epics and ${pushResult.storyCount} stories in ${pushResult.projectKey}`
                    : 'Artifacts are live in Jira.'}
                </p>
                {pushResult?.failedCount ? (
                  <>
                    <p className="text-xs text-yellow-500 mb-3">{pushResult.failedCount} issue(s) failed to create.</p>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handlePushToJira}
                      disabled={isPushing}
                      className="gap-2 mb-3 border-yellow-500/50 text-yellow-600 hover:bg-yellow-500/10"
                      data-testid="button-retry-failed"
                    >
                      {isPushing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
                      Retry Failed Items
                    </Button>
                  </>
                ) : null}

                <div className="flex gap-2 flex-wrap justify-center">
                  {(jiraOpenUrl || synced) && (
                    <Button 
                      variant="default" 
                      className="gap-2" 
                      onClick={() => {
                        if (jiraOpenUrl) {
                          window.open(jiraOpenUrl, '_blank', 'noopener,noreferrer');
                        } else if (jiraPayload?.projectKey) {
                          // Fallback: try to construct URL from settings
                          const url = jiraBrowseUrlFromPayload(jiraPayload.projectKey, jiraPayload.projectUrl);
                          if (url) {
                            window.open(url, '_blank', 'noopener,noreferrer');
                          } else {
                            toast({
                              title: "Jira URL Not Found",
                              description: "Please configure Jira settings in the Settings page to open your project.",
                              variant: "destructive"
                            });
                          }
                        }
                      }}
                    >
                      <ExternalLink className="w-4 h-4" /> Open in Jira
                    </Button>
                  )}
                  <Button variant="outline" className="gap-2" onClick={handleNewProject} data-testid="button-new-project">
                    <RotateCcw className="w-4 h-4" /> New Project
                  </Button>
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Download Bundle section — always visible */}
      <Card className="border-primary/20 bg-primary/5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Download className="w-5 h-5" />
              Download Bundle
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex gap-3 flex-wrap">
              {/* Excel: always enabled for beta — Jira ticket ID column will be blank if not yet pushed */}
              <Button
                variant="default"
                className="gap-2"
                onClick={handleDownloadExcel}
                data-testid="button-download-excel"
              >
                <FileSpreadsheet className="w-4 h-4" /> Download Excel
              </Button>
              {/* PRD and UI Prompt have no Jira dependency — always available */}
              <Button
                variant="outline"
                className="gap-2"
                onClick={handleDownloadPRD}
                disabled={isDownloadingPRD}
                data-testid="button-download-prd"
              >
                {isDownloadingPRD ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />} Download PRD
              </Button>
              {project?.config?.generateUiPrompt && (project as any)?.uiPrompt && (
                <Button
                  variant="outline"
                  className="gap-2"
                  onClick={handleDownloadUiPrompt}
                  data-testid="button-download-ui-prompt"
                >
                  <Palette className="w-4 h-4" /> Download UI Prompt (.docx)
                </Button>
              )}
            </div>
            {project?.config?.generateUiPrompt && (
              <div className="mt-4 pt-4 border-t border-border/40">
                <p className="text-xs text-muted-foreground mb-3">
                  Generate a complete UI Design Specification prompt from all pipeline artifacts (Epics, Stories, ACs, Gherkin, Test Cases, QA Governance).
                </p>
                <Button
                  size="lg"
                  onClick={() => setStep(7.5)}
                  className="gap-2"
                  data-testid="button-generate-ui-prompt"
                >
                  <Palette className="w-4 h-4" /> View UI Prompt
                </Button>
              </div>
            )}
          </CardContent>
      </Card>

      {/* Feedback section — always visible at Jira step, not gated on Jira sync */}
      <Card className="border-[#E8B867]/30 bg-[#E8B867]/5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Star className="w-5 h-5 text-[#E8B867]" />
              Your feedback
            </CardTitle>
            <p className="text-sm text-muted-foreground font-normal">
              Rate this run and share any comments about the application. This is saved on the project.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Rating (out of 5)</Label>
              <div className="flex items-center gap-1" role="group" aria-label="Star rating 1 to 5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className="p-1 rounded-md hover:bg-muted/80 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => setFeedbackRating(n)}
                    aria-label={`${n} star${n === 1 ? '' : 's'}`}
                    aria-pressed={feedbackRating === n}
                  >
                    <Star
                      className="w-8 h-8 text-muted-foreground"
                      fill={feedbackRating != null && n <= feedbackRating ? '#E8B867' : 'none'}
                      stroke={feedbackRating != null && n <= feedbackRating ? '#E8B867' : 'currentColor'}
                    />
                  </button>
                ))}
                <span className="text-sm text-muted-foreground ml-2">
                  {feedbackRating != null ? `${feedbackRating} / 5` : 'Tap a star'}
                </span>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="jira-feedback-comment">Comments (optional)</Label>
              <Textarea
                id="jira-feedback-comment"
                placeholder="What worked well? What could be better?"
                value={feedbackComment}
                onChange={(e) => setFeedbackComment(e.target.value)}
                rows={4}
                className="resize-y min-h-[100px]"
                maxLength={4000}
              />
            </div>
            <Button
              type="button"
              onClick={handleSubmitFeedback}
              disabled={feedbackRating == null || updateProject.isPending}
              className="gap-2"
              data-testid="button-submit-jira-feedback"
            >
              {updateProject.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Save feedback
            </Button>
            {project?.userFeedbackRating != null && (
              <p className="text-xs text-muted-foreground">
                Last saved: {project.userFeedbackRating} / 5
                {project.userFeedbackComment ? ` — “${project.userFeedbackComment.slice(0, 120)}${project.userFeedbackComment.length > 120 ? '…' : ''}”` : ''}
              </p>
            )}
          </CardContent>
        </Card>
    </div>
  );
}
