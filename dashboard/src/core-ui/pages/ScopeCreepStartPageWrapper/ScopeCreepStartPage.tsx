import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { applyScopeCreepWizardSetup, buildMinimalScopeCreepSessionProject, seedScopeCreepProjectCache } from '@/core-ui/utils/scopeCreepWizardSync';
import { deriveScopeCreepHighestCompletedStep } from '@/core-ui/utils/wizardStepUtils';
import type { Project } from '@shared/schema';
import { useAuthStore } from '@/core-api/redux/authStore';
import { apiFetchInit } from '@/core-api/api/axiosInstance';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/core-ui/components/atoms/ui/card';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Badge } from '@/core-ui/components/atoms/ui/badge';
import { AlertCircle, CheckCircle, FileText, Loader2 } from 'lucide-react';

type ScopeCreepContextProject = {
  id: string;
  name: string;
  domain: string;
  platform: string;
  projectPublished: string | null;
  pipelineStatus: string;
  epicCount: number;
  storyCount: number;
};

type ScopeCreepJiraData = {
  jiraProjectKey: string;
  jiraStoriesCount: number;
  jiraEpicsCount?: number;
  dbBaselineStoriesCount: number;
  dbBaselineEpicsCount?: number;
  mappedStoryKeysCount?: number;
  mappedEpicKeysCount?: number;
  jiraFetchStatus: string;
  warning: string | null;
  jiraFetchWarning?: string | null;
  changesDetected: number;
  changes: Array<{
    change_type?: 'modified';
    local_story_id: string;
    jira_key: string;
    field: string;
    db_value: string;
    jira_value: string;
    changed: boolean;
  }>;
  newInJira?: Array<{ jira_key: string; summary: string; status?: string }>;
  missingInJira?: Array<{ local_story_id: string; jira_key: string }>;
  newInJiraCount?: number;
  missingInJiraCount?: number;
  unchangedCount?: number;
  storyIssues?: Array<{
    jira_key: string;
    summary: string;
    description?: string;
    status?: string;
    issuetype?: string;
  }>;
  epicIssues?: Array<{
    jira_key: string;
    summary: string;
    description?: string;
    status?: string;
    issuetype?: string;
  }>;
};

export default function ScopeCreepStart({ projectId }: { projectId: string }) {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.userId);

  const [project, setProject] = useState<ScopeCreepContextProject | null>(null);
  const [jiraData, setJiraData] = useState<ScopeCreepJiraData | null>(null);
  const [contextLoading, setContextLoading] = useState(true);
  const [jiraLoading, setJiraLoading] = useState(true);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [contextError, setContextError] = useState<string | null>(null);
  const [jiraError, setJiraError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId) return;

    void (async () => {
      setContextLoading(true);
      setContextError(null);
      try {
        const res = await fetch(`/api/scope-creep/${projectId}/context`, apiFetchInit());
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string; details?: string };
          throw new Error(errData.details || errData.error || 'Failed to load project');
        }
        const data = await res.json();
        setProject(data.project);
      } catch (err: unknown) {
        setContextError(err instanceof Error ? err.message : 'Failed to load project');
      } finally {
        setContextLoading(false);
      }
    })();

    void (async () => {
      setJiraLoading(true);
      setJiraError(null);
      try {
        const res = await fetch(`/api/scope-creep/${projectId}/fetch-jira`, apiFetchInit());
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string; details?: string };
          throw new Error(errData.details || errData.error || 'Failed to fetch from Jira');
        }
        const data = await res.json();
        setJiraData(data);
        const fetchWarning = data.warning ?? data.jiraFetchWarning;
        if (data.jiraFetchStatus !== 'success') {
          setJiraError(
            fetchWarning ||
              'Jira fetch did not return mapped stories. Cannot start scope creep until Jira sync succeeds.',
          );
        }
      } catch (err: unknown) {
        setJiraError(err instanceof Error ? err.message : 'Failed to fetch from Jira');
      } finally {
        setJiraLoading(false);
      }
    })();
  }, [projectId]);

  const jiraReady = Boolean(jiraData && jiraData.jiraFetchStatus === 'success' && !jiraError);

  async function fetchCreatedSessionProject(childProjectId: string): Promise<Project | null> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const res = await fetch(`/api/projects/${childProjectId}`, apiFetchInit());
      if (res.ok) return res.json();
      if (res.status !== 404 || attempt === 3) break;
      await new Promise((r) => window.setTimeout(r, 400 * (attempt + 1)));
    }
    return null;
  }

  const handleStartScopeCreep = async () => {
    if (!project || !jiraReady) return;

    try {
      setSessionLoading(true);

      const response = await fetch('/api/scope-creep/sessions', apiFetchInit({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: projectId,
          sessionName: `${project.name}-ScopeCreep-${Date.now()}`,
          newPrdSections: [],
          jiraSyncPayload: jiraData,
        }),
      }));

      if (!response.ok) {
        const errData = (await response.json().catch(() => ({}))) as {
          error?: string;
          details?: string;
        };
        throw new Error(errData.details || errData.error || 'Failed to create scope creep session');
      }

      const data = await response.json();

      if (data.success) {
        const childProjectId = String(data.projectId);
        const sessionLabel = `${project.name}-ScopeCreep-${Date.now()}`;

        const [sessionProject, ctxRes] = await Promise.all([
          fetchCreatedSessionProject(childProjectId),
          fetch(`/api/projects/${childProjectId}/scope-creep-context`, apiFetchInit()),
        ]);
        const ctx = ctxRes.ok ? await ctxRes.json().catch(() => null) : null;

        const resolvedProject =
          sessionProject ??
          buildMinimalScopeCreepSessionProject(
            childProjectId,
            {
              name: project.name,
              domain: project.domain,
              platform: project.platform,
              description: '',
            },
            projectId,
            sessionLabel,
          );

        seedScopeCreepProjectCache(queryClient, userId, resolvedProject, ctx);
        useOrchestrationStore.getState().resetRun();

        const wizardSetup = applyScopeCreepWizardSetup(resolvedProject, ctx?.originalProjectName);
        const highestCompleted = deriveScopeCreepHighestCompletedStep(resolvedProject);
        useWizardStore.getState().resumeScopeCreepSession(
          childProjectId,
          1,
          (resolvedProject.attachments ?? []) as import('@/core-api/redux/wizardStore').Attachment[],
          { ...wizardSetup, uploadedContent: '' },
          highestCompleted,
        );

        setSessionLoading(false);
        navigate(`/scope-creep-workflow/${childProjectId}`, { replace: true });
        return;
      } else {
        throw new Error('Session creation failed');
      }
    } catch (err: unknown) {
      console.error('Error creating scope creep session:', err);
      alert('Failed to create scope creep session: ' + (err instanceof Error ? err.message : 'Unknown error'));
      setSessionLoading(false);
    }
  };

  if (contextLoading) {
    return (
      <div className="container mx-auto p-6 flex items-center justify-center min-h-screen">
        <div className="text-center space-y-4">
          <Loader2 className="h-8 w-8 animate-spin mx-auto text-primary" />
          <p className="text-muted-foreground">Loading project summary...</p>
        </div>
      </div>
    );
  }

  if (sessionLoading) {
    return (
      <div className="container mx-auto p-6 flex items-center justify-center min-h-screen">
        <div className="text-center space-y-4">
          <Loader2 className="h-8 w-8 animate-spin mx-auto text-primary" />
          <p className="text-muted-foreground">Creating scope creep session...</p>
          <p className="text-xs text-muted-foreground">Syncing baseline from Jira — please wait</p>
        </div>
      </div>
    );
  }

  if (contextError || !project) {
    return (
      <div className="container mx-auto p-6">
        <Card className="border-destructive">
          <CardHeader>
            <CardTitle className="text-destructive">Error</CardTitle>
          </CardHeader>
          <CardContent>
            <p>{contextError || 'Project not found'}</p>
            <Button onClick={() => navigate('/projects')} className="mt-4">
              Back to Projects
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const fetchWarning = jiraData?.warning ?? jiraData?.jiraFetchWarning;

  return (
    <div className="container mx-auto p-6 max-w-5xl">
      <div className="mb-6">
        <h1 className="text-3xl font-bold mb-2">Scope Creep: {project.name}</h1>
        <p className="text-muted-foreground">
          Add new requirements to an existing published project
        </p>
      </div>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Original Project Summary</CardTitle>
          <CardDescription>Baseline at last publish (from database)</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            <div>
              <p className="text-sm text-muted-foreground">Domain</p>
              <p className="font-semibold">{project.domain}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Platform</p>
              <p className="font-semibold">{project.platform}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Epics</p>
              <p className="font-semibold">{project.epicCount}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Stories (baseline)</p>
              <p className="font-semibold">{project.storyCount}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Published Date</p>
              <p className="font-semibold">
                {project.projectPublished
                  ? new Date(project.projectPublished).toLocaleDateString()
                  : 'N/A'}
              </p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Pipeline Status</p>
              <p className="font-semibold capitalize">{project.pipelineStatus || 'N/A'}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Live Jira Sync</CardTitle>
          <CardDescription>
            Fetches only this project&apos;s mapped stories and epics from Jira (via jiraIdMaps), not the whole Jira board
          </CardDescription>
        </CardHeader>
        <CardContent>
          {jiraLoading ? (
            <div className="flex items-center gap-2 text-muted-foreground py-4">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>Fetching mapped stories and epics from Jira...</span>
            </div>
          ) : jiraError ? (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
              <div>
                <p className="font-medium">Jira fetch failed — cannot proceed</p>
                <p className="mt-1">{jiraError}</p>
              </div>
            </div>
          ) : jiraData ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle className="h-5 w-5 text-green-500" />
                  <span>Jira stories (from Jira only)</span>
                </div>
                <Badge variant="outline" className="text-base px-3">
                  {jiraData.jiraStoriesCount}
                  {jiraData.mappedStoryKeysCount != null
                    ? ` / ${jiraData.mappedStoryKeysCount}`
                    : ''}
                </Badge>
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle className="h-5 w-5 text-green-500" />
                  <span>Jira epics (from Jira only)</span>
                </div>
                <Badge variant="outline" className="text-base px-3">
                  {jiraData.jiraEpicsCount ?? 0}
                  {jiraData.mappedEpicKeysCount != null ? ` / ${jiraData.mappedEpicKeysCount}` : ''}
                </Badge>
              </div>

              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Stories at last publish (database baseline)</span>
                <Badge variant="secondary">{jiraData.dbBaselineStoriesCount}</Badge>
              </div>

              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Epics at last publish (database baseline)</span>
                <Badge variant="secondary">
                  {jiraData.dbBaselineEpicsCount ?? project.epicCount}
                </Badge>
              </div>

              {jiraData.changesDetected > 0 && (
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="h-5 w-5 text-yellow-500" />
                    <span>BA edits detected (Jira vs DB)</span>
                  </div>
                  <Badge variant="outline" className="bg-yellow-500/10 text-yellow-600 border-yellow-500/20">
                    {jiraData.changesDetected}
                  </Badge>
                </div>
              )}

              {(jiraData.missingInJiraCount ?? 0) > 0 && (
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Mapped stories missing from Jira</span>
                  <Badge variant="outline">{jiraData.missingInJiraCount}</Badge>
                </div>
              )}

              {(jiraData.newInJiraCount ?? 0) > 0 && (
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Unmapped stories found in Jira fetch</span>
                  <Badge variant="outline">{jiraData.newInJiraCount}</Badge>
                </div>
              )}

              {fetchWarning && jiraData.jiraFetchStatus === 'success' && (
                <div className="flex items-start gap-2 rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-3 text-sm text-yellow-700 dark:text-yellow-300">
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>{fetchWarning}</span>
                </div>
              )}

              <div className="bg-blue-50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800 rounded-lg p-3">
                <p className="text-sm text-blue-800 dark:text-blue-300">
                  <FileText className="inline h-4 w-4 mr-1" />
                  Jira Project Key: <strong>{jiraData.jiraProjectKey}</strong>
                </p>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {jiraData?.changes && jiraData.changes.length > 0 && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>Detected Changes in Jira</CardTitle>
            <CardDescription>
              Compared using jiraIdMaps (e.g. US-001 → TPNP-42). Applied to child project when you start workflow.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {jiraData.changes.slice(0, 10).map((change, idx) => (
                <div
                  key={`${change.jira_key}-${idx}`}
                  className="border-l-4 border-yellow-400 pl-3 py-2 bg-yellow-50 dark:bg-yellow-950/20 rounded-r"
                >
                  <p className="text-sm font-semibold">
                    {change.local_story_id} / {change.jira_key} — {change.field}
                    {change.change_type ? ` (${change.change_type})` : ''}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    <span className="line-through">{change.db_value}</span>
                    {' → '}
                    <span className="text-green-600 dark:text-green-400 font-medium">{change.jira_value}</span>
                  </p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="mb-6 border-primary/20 bg-primary/5">
        <CardContent className="pt-6">
          <h3 className="font-semibold mb-2">What happens next?</h3>
          <ul className="space-y-2 text-sm text-muted-foreground">
            <li className="flex items-start gap-2">
              <span className="text-primary mt-0.5">1.</span>
              <span>Live Jira snapshot is saved and story titles are synced from Jira</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-primary mt-0.5">2.</span>
              <span>A new scope creep session is created from the DB baseline + Jira truth</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-primary mt-0.5">3.</span>
              <span>You upload new requirements and generate additional stories</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-primary mt-0.5">4.</span>
              <span>Only new stories are pushed to Jira</span>
            </li>
          </ul>
        </CardContent>
      </Card>

      <div className="flex gap-4">
        <Button
          onClick={handleStartScopeCreep}
          size="lg"
          disabled={sessionLoading || jiraLoading || !jiraReady}
        >
          {sessionLoading ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Creating Session...
            </>
          ) : (
            'Start Scope Creep Workflow'
          )}
        </Button>
        <Button variant="outline" onClick={() => navigate('/projects')} disabled={sessionLoading}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
