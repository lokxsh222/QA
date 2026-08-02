import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useLocation } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/core-ui/components/atoms/ui/card';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/core-ui/components/atoms/ui/table';
import { Badge } from '@/core-ui/components/atoms/ui/badge';
import { Checkbox } from '@/core-ui/components/atoms/ui/checkbox';
import { Sparkles, Trash2, ArrowUp, ArrowDown, ArrowUpDown, FolderKanban, RefreshCw } from 'lucide-react';
import { useProjectsList } from '@/core-ui/hooks/useProjectsList';
import type { Project } from '@shared/schema';
import { Label } from '@/core-ui/components/atoms/ui/label';
import type { JiraTargetSelection } from '@/core-ui/interface/jiraTarget';
import { cn } from '@/core-ui/utils/utils';
import { useAuthStore } from '@/core-api/redux/authStore';
import { apiFetchInit, parseApiJson } from '@/core-api/api/axiosInstance';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/core-ui/components/atoms/ui/select';

type JiraProjectOption = { id: string; key: string; name: string; fromExecutions?: boolean };
type JiraSiteOption = { cloudId: string; url: string; name: string };

export interface ProjectsPageProps {
  onStartNew: (jiraTarget?: JiraTargetSelection) => void;
  /** Opens Execute Workflow with this project loaded. */
  onOpenProject?: (project: Project) => void;
}

function normalizeSiteUrl(url: string | null | undefined): string {
  return (url ?? '').trim().replace(/\/$/, '').toLowerCase();
}

function isExecutionsJiraSite(siteUrl: string | null | undefined): boolean {
  const site = normalizeSiteUrl(siteUrl);
  if (!site) return false;
  try {
    const host = new URL(site.startsWith('http') ? site : `https://${site}`).hostname.toLowerCase();
    return host === 'photontest.atlassian.net';
  } catch {
    return site.includes('photontest.atlassian.net');
  }
}


function formatDate(d: Date | string | null | undefined): string {
  if (!d) return '-';
  const date = typeof d === 'string' ? new Date(d) : d;
  return date.toISOString().slice(0, 10);
}

function getStatus(project: Project): 'Completed' | 'Incomplete' {
  if ((project as any)?.projectPublished != null) return 'Completed';
  const ps = (project.pipelineStatus ?? '').trim();
  if (
    ps === 'jira_pushed' ||
    ps === 'jira_synced' ||
    ps === 'tested'
  ) {
    return 'Completed';
  }
  const je = ((project as any)?.jiraPayload?.syncStatus ?? '') as string;
  if (je === 'synced' || je === 'complete' || je === 'partial') return 'Completed';
  return 'Incomplete';
}

function getJiraStatus(project: Project): 'Published' | 'Not Published' {
  if ((project as any)?.projectPublished != null) return 'Published';
  const sync = (project as any)?.jiraPayload?.syncStatus;
  if (sync === 'synced' || sync === 'complete' || sync === 'partial') return 'Published';
  return 'Not Published';
}

function canScopeCreep(project: Project): boolean {
  if (project.isScopeCreepSession) return false;
  if ((project as any)?.projectPublished == null) return false;
  const storyMaps = project.jiraIdMaps?.stories ?? {};
  return Object.values(storyMaps).some((k) => typeof k === 'string' && k.trim().length > 0);
}

function canMutateExecution(
  project: Project,
  currentUserId: string | null | undefined,
  canMutateAny = false,
): boolean {
  if (!currentUserId) return false;
  if (canMutateAny) return true;
  if (!project.ownerUserId) return true;
  return project.ownerUserId === currentUserId;
}

export default function ProjectsPage({ onStartNew, onOpenProject }: ProjectsPageProps) {
  const [, navigate] = useLocation();
  const authProvider = useAuthStore((s) => s.authProvider);
  const jiraConnected = useAuthStore((s) => s.jiraConnected);
  const userId = useAuthStore((s) => s.userId);
  const showJiraProjects = authProvider === 'jira' || jiraConnected;

  const { data: executionsAccess } = useQuery({
    queryKey: ['/api/executions/access'],
    queryFn: async () => {
      const res = await fetch('/api/executions/access', apiFetchInit());
      if (!res.ok) return { scope: 'mine' as const, canReadAny: false, canMutateAny: false };
      return (await res.json()) as {
        scope: 'all' | 'mine';
        canReadAny: boolean;
        canMutateAny: boolean;
      };
    },
    staleTime: 5 * 60_000,
  });
  const showAllExecutions = executionsAccess?.scope === 'all';
  const canMutateAny = !!executionsAccess?.canMutateAny;

  // Fetch demo projects for Demo Section
  const { data: demoProjectsData } = useQuery({
    queryKey: ['/api/demo-projects'],
    queryFn: async () => {
      const res = await fetch('/api/demo-projects', apiFetchInit());
      if (!res.ok) return [];
      return (await res.json()) as Project[];
    },
    staleTime: 5 * 60_000,
  });
  const demoProjects = demoProjectsData ?? [];

  const [selectedJiraKey, setSelectedJiraKey] = useState<string | null>(null);
  const [jiraProjects, setJiraProjects] = useState<JiraProjectOption[]>([]);
  const [jiraSites, setJiraSites] = useState<JiraSiteOption[]>([]);
  const [selectedCloudId, setSelectedCloudId] = useState<string | null>(null);
  const [jiraSiteUrl, setJiraSiteUrl] = useState<string | null>(null);
  const [jiraLoading, setJiraLoading] = useState(false);
  const [siteSwitching, setSiteSwitching] = useState(false);
  const [showAllJiraProjects, setShowAllJiraProjects] = useState(false);
  const [jiraError, setJiraError] = useState<string | null>(null);
  /** After clicking a Jira project row, load and show all executions from the projects table. */
  const [executionsVisible, setExecutionsVisible] = useState(false);

  const showExecutionsList = !showJiraProjects || isExecutionsJiraSite(jiraSiteUrl);
  /** Jira login: hide Executions until user clicks a project row. */
  const showExecutionsCard = !showJiraProjects || executionsVisible;

  const executionsFetchEnabled =
    showExecutionsList &&
    !!userId &&
    (!showJiraProjects || (executionsVisible && !!selectedJiraKey && !!jiraSiteUrl));

  const {
    projects,
    isLoading,
    isError,
    error,
    refetch,
    deleteProject,
  } = useProjectsList({
    enabled: executionsFetchEnabled,
  });

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const jiraLoadSeqRef = useRef(0);
  const jiraShowAllMountedRef = useRef(false);
  const selectedCloudIdRef = useRef(selectedCloudId);
  selectedCloudIdRef.current = selectedCloudId;

  const loadJiraProjects = useCallback(async (cloudId?: string | null, includeAll = false) => {
    const seq = ++jiraLoadSeqRef.current;
    setJiraLoading(true);
    setJiraError(null);
    try {
      const params = new URLSearchParams();
      if (cloudId) params.set('cloudId', cloudId);
      if (includeAll) params.set('all', '1');
      const qs = params.toString();
      const url = qs ? `/api/jira/projects?${qs}` : '/api/jira/projects';
      const res = await fetch(url, apiFetchInit());
      const data = await parseApiJson<{
        projects?: JiraProjectOption[];
        jiraSiteUrl?: string | null;
        cloudId?: string | null;
        message?: string;
      }>(res);
      if (seq !== jiraLoadSeqRef.current) return;
      if (!res.ok) throw new Error(data.message || 'Failed to load Jira projects');
      setJiraProjects(data.projects ?? []);
      setJiraSiteUrl(data.jiraSiteUrl ?? null);
      if (data.cloudId) setSelectedCloudId(data.cloudId);
    } catch (e) {
      if (seq !== jiraLoadSeqRef.current) return;
      const msg = e instanceof Error ? e.message : 'Failed to load Jira projects';
      setJiraError(msg);
      setJiraProjects([]);
    } finally {
      if (seq === jiraLoadSeqRef.current) setJiraLoading(false);
    }
  }, []);

  const loadJiraSites = useCallback(async () => {
    try {
      const res = await fetch('/api/jira/sites', apiFetchInit());
      const data = await parseApiJson<{
        sites?: JiraSiteOption[];
        activeCloudId?: string | null;
        activeSiteUrl?: string | null;
        message?: string;
      }>(res);
      if (!res.ok) throw new Error(data.message || 'Failed to load Jira sites');
      setJiraSites(data.sites ?? []);
      if (data.activeCloudId) setSelectedCloudId(data.activeCloudId);
      if (data.activeSiteUrl) setJiraSiteUrl(data.activeSiteUrl);
    } catch {
      /* Non-blocking: project list can still load for the active site via DB auth. */
      setJiraSites([]);
    }
  }, []);

  const handleJiraSiteChange = useCallback(async (cloudId: string) => {
    setSiteSwitching(true);
    setJiraError(null);
    try {
      const res = await fetch('/api/jira/site', apiFetchInit({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cloudId }),
      }));
      const data = await parseApiJson<{ jiraSiteUrl?: string; message?: string }>(res);
      if (!res.ok) throw new Error(data.message || 'Failed to switch Jira site');
      setSelectedCloudId(cloudId);
      setJiraSiteUrl(data.jiraSiteUrl ?? null);
      setSelectedJiraKey(null);
      setExecutionsVisible(false);
      await loadJiraProjects(cloudId, showAllJiraProjects);
    } catch (e) {
      setJiraError(e instanceof Error ? e.message : 'Failed to switch Jira site');
    } finally {
      setSiteSwitching(false);
    }
  }, [loadJiraProjects, showAllJiraProjects]);

  useEffect(() => {
    if (showJiraProjects) {
      jiraShowAllMountedRef.current = false;
      setJiraLoading(true);
      void Promise.all([
        loadJiraSites(),
        loadJiraProjects(undefined, showAllJiraProjects),
      ]);
    } else {
      jiraShowAllMountedRef.current = false;
      jiraLoadSeqRef.current += 1;
      setJiraLoading(false);
      setJiraProjects([]);
      setJiraSites([]);
      setJiraSiteUrl(null);
      setSelectedCloudId(null);
    }
  }, [showJiraProjects, userId, loadJiraSites, loadJiraProjects]);

  useEffect(() => {
    if (!showJiraProjects) return;
    if (!jiraShowAllMountedRef.current) {
      jiraShowAllMountedRef.current = true;
      return;
    }
    void loadJiraProjects(selectedCloudIdRef.current ?? undefined, showAllJiraProjects);
  }, [showAllJiraProjects, showJiraProjects, loadJiraProjects]);

  useEffect(() => {
    if (!showJiraProjects) {
      setExecutionsVisible(true);
      return;
    }
    setExecutionsVisible(false);
    setSelectedJiraKey(null);
  }, [showJiraProjects, userId]);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [selectedJiraKey]);

  const selectedJiraProject = useMemo(
    () => jiraProjects.find((p) => p.key.toUpperCase() === (selectedJiraKey ?? '').toUpperCase()),
    [jiraProjects, selectedJiraKey],
  );

  type SortKey = 'index' | 'name' | 'status' | 'jira' | 'date';
  type SortDir = 'asc' | 'desc';
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const sortedProjects = useMemo(() => {
    const list = [...projects];
    const dir = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      switch (sortKey) {
        case 'index':
          return dir * (new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime());
        case 'name':
          return dir * (a.name ?? '').localeCompare(b.name ?? '');
        case 'status': {
          const sa = getStatus(a);
          const sb = getStatus(b);
          return dir * sa.localeCompare(sb);
        }
        case 'jira': {
          const ja = getJiraStatus(a);
          const jb = getJiraStatus(b);
          return dir * ja.localeCompare(jb);
        }
        case 'date':
          return dir * (new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime());
        default:
          return 0;
      }
    });
    return list;
  }, [projects, sortKey, sortDir]);

  function SortIcon({ column }: { column: SortKey }) {
    if (sortKey !== column) return <ArrowUpDown size={14} className="text-primary/40" />;
    return sortDir === 'asc' ? <ArrowUp size={14} /> : <ArrowDown size={14} />;
  }

  const allSelected = projects.length > 0 && selectedIds.size === projects.length;
  const someSelected = selectedIds.size > 0;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(projects.map((p) => p.id)));
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Are you sure you want to delete this execution?')) return;
    try {
      await deleteProject(id);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      await refetch();
    } catch {
      /* mutationFn already threw; list unchanged */
    }
  };

  const handleBulkDelete = async () => {
    const ids = Array.from(selectedIds).filter((id) => {
      const p = projects.find((row) => row.id === id);
      return p && canMutateExecution(p, userId, canMutateAny);
    });
    if (!ids.length) return;
    if (!window.confirm(`Delete ${ids.length} execution(s)?`)) return;
    for (const id of ids) {
      try {
        await deleteProject(id);
      } catch {
        // Skip already-deleted or failed items
      }
    }
    setSelectedIds(new Set());
    await refetch();
  };

  const executionsTitle = showJiraProjects && selectedJiraProject
    ? `Executions — ${selectedJiraProject.name}`
    : showAllExecutions
      ? 'All executions'
      : 'Your executions';

  const deletableSelectedCount = useMemo(
    () => projects.filter((p) => selectedIds.has(p.id) && canMutateExecution(p, userId, canMutateAny)).length,
    [projects, selectedIds, userId, canMutateAny],
  );

  const buildJiraTargetFromSelection = (): JiraTargetSelection | undefined => {
    if (!selectedJiraKey?.trim() || !jiraSiteUrl?.trim()) return undefined;
    const match = jiraProjects.find(
      (p) => p.key.toUpperCase() === selectedJiraKey.trim().toUpperCase(),
    );
    return {
      jiraProjectKey: selectedJiraKey.trim().toUpperCase(),
      jiraSiteUrl: jiraSiteUrl.trim().replace(/\/$/, ''),
      jiraProjectName: match?.name,
      jiraCloudId: selectedCloudId ?? undefined,
    };
  };

  const handleScopeCreep = (projectId: string) => {
    navigate(`/scope-creep/${projectId}/start`);
  };

  return (
    <div className="p-8 max-w-5xl mx-auto space-y-6 animate-in fade-in duration-300">
      <Card className="border-primary/20 bg-primary/5 overflow-hidden">
        <CardContent className="pt-8 pb-8 relative">
          <div className="absolute inset-0 bg-gradient-to-b from-primary/10 to-transparent pointer-events-none" />
          <div className="relative text-center">
            <h2 className="text-2xl font-bold text-foreground mb-2">Start a new project</h2>
            <p className="text-sm text-muted-foreground mb-6 max-w-md mx-auto">
              Launch your next PRD, epic, or test suite with the AI agent. Get started in seconds.
            </p>
            <Button onClick={() => onStartNew(buildJiraTargetFromSelection())} size="lg" className="gap-2">
              <Sparkles size={16} />
              Start a new project
            </Button>
            {showJiraProjects && selectedJiraKey && jiraSiteUrl && (
              <p className="text-xs text-muted-foreground mt-4">
                Push target: <span className="font-mono text-foreground/80">{selectedJiraKey}</span>
                {' '}on{' '}
                <span className="font-mono text-foreground/80">{jiraSiteUrl}</span>
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      {demoProjects.length > 0 && onOpenProject && (
        <Card className="border-primary/20">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <FolderKanban size={16} />
              Demo Section
            </CardTitle>
            <CardDescription>
              Sample completed and published projects. Click to open in execution workflow.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {demoProjects.map((project) => {
                const status = getStatus(project);
                const jiraStatus = getJiraStatus(project);
                return (
                  <div
                    key={project.id}
                    className="flex items-center justify-between p-3 rounded-lg border border-border/50 hover:border-primary/50 hover:bg-muted/50 cursor-pointer transition-all"
                    onClick={() => onOpenProject(project)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenProject(project);
                      }
                    }}
                    tabIndex={0}
                    role="button"
                    aria-label={`Open demo project ${project.name}`}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-medium text-foreground truncate">{project.name}</p>
                        <Badge variant="secondary" className="text-xs bg-blue-500/10 text-blue-500 border-blue-500/20">
                          DEMO
                        </Badge>
                      </div>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-xs text-muted-foreground">
                          {formatDate(project.createdAt)}
                        </span>
                        {project.pipelineStatus && (
                          <span className="text-xs font-mono text-muted-foreground">
                            {project.pipelineStatus}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 ml-4">
                      <Badge
                        variant="outline"
                        className={cn(
                          "text-xs",
                          status === 'Completed' 
                            ? 'bg-green-500/10 text-green-500 border-green-500/20' 
                            : 'bg-muted text-muted-foreground'
                        )}
                      >
                        {status}
                      </Badge>
                      <Badge
                        variant="outline"
                        className={cn(
                          "text-xs",
                          jiraStatus === 'Published' 
                            ? 'bg-primary/10 text-primary border-primary/20' 
                            : 'bg-muted text-muted-foreground'
                        )}
                      >
                        {jiraStatus}
                      </Badge>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {showJiraProjects && (
        <Card className="border-blue-500/20">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <FolderKanban size={16} />
              Jira Projects
            </CardTitle>
            <CardDescription>
              Shows your recently used Jira projects (same as Jira sidebar), plus any project where
              {showAllExecutions ? ' any BA has' : ' you have'} BA executions.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {jiraSites.length > 1 && (
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
                <Label htmlFor="jira-site" className="text-xs text-muted-foreground shrink-0">
                  Jira site
                </Label>
                <Select
                  value={selectedCloudId ?? undefined}
                  onValueChange={(v) => void handleJiraSiteChange(v)}
                  disabled={siteSwitching || jiraLoading}
                >
                  <SelectTrigger id="jira-site" className="w-full sm:max-w-md">
                    <SelectValue placeholder="Select Jira site" />
                  </SelectTrigger>
                  <SelectContent>
                    {jiraSites.map((s) => (
                      <SelectItem key={s.cloudId} value={s.cloudId}>
                        {s.url || s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <Checkbox
                checked={showAllJiraProjects}
                onCheckedChange={(v) => setShowAllJiraProjects(v === true)}
                disabled={jiraLoading || siteSwitching}
              />
              Show all browsable projects on this site (includes sandbox projects you may not use)
            </label>

            {jiraSiteUrl && jiraSites.length <= 1 && (
              <p className="text-xs text-muted-foreground">
                Jira site: <span className="font-mono text-foreground/80">{jiraSiteUrl}</span>
              </p>
            )}

            {(jiraLoading || siteSwitching) && jiraProjects.length === 0 && (
              <p className="text-sm text-muted-foreground py-4 text-center">Loading your Jira projects…</p>
            )}

            {!jiraLoading && !siteSwitching && jiraProjects.length === 0 && !jiraError && (
              <p className="text-sm text-muted-foreground py-4 text-center">
                No Jira projects found for your account on this site.
              </p>
            )}

            {jiraProjects.length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/30">
                    <TableHead className="w-28">Key</TableHead>
                    <TableHead>Project name</TableHead>
                    {showExecutionsList && (
                      <TableHead className="text-right w-28">Executions</TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {jiraProjects.map((p) => {
                    const isSelected = p.key.toUpperCase() === (selectedJiraKey ?? '').toUpperCase();
                    return (
                      <TableRow
                        key={p.id}
                        className={cn(
                          'cursor-pointer transition-colors',
                          isSelected ? 'bg-primary/10 hover:bg-primary/15' : 'hover:bg-muted/20',
                        )}
                        onClick={() => {
                          setSelectedJiraKey(p.key);
                          setExecutionsVisible(true);
                        }}
                      >
                        <TableCell className="font-semibold font-mono text-sm">{p.key}</TableCell>
                        <TableCell>
                          <div className="min-w-0">
                            <p className="truncate">{p.name}</p>
                            {p.fromExecutions && (
                              <p className="text-xs text-muted-foreground mt-0.5">
                                {showAllExecutions ? 'Includes BA tool runs from all users' : 'Includes your BA tool runs'}
                              </p>
                            )}
                          </div>
                        </TableCell>
                        {showExecutionsList && (
                          <TableCell className="text-right">
                            {isSelected && executionsVisible ? (
                              <Badge variant="secondary">
                                {isLoading ? '…' : `${projects.length} exec${projects.length === 1 ? '' : 's'}`}
                              </Badge>
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}

            {jiraError && (
              <div className="space-y-2">
                <p className="text-sm text-destructive">{jiraError}</p>
                {/not connected/i.test(jiraError) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => useAuthStore.getState().logout()}
                  >
                    Sign out and sign in again
                  </Button>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {showExecutionsCard && (
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">{executionsTitle}</CardTitle>
          {showExecutionsList && deletableSelectedCount > 0 && (
            <Button type="button" variant="destructive" size="sm" onClick={() => void handleBulkDelete()}>
              <Trash2 size={14} className="mr-1" />
              Delete selected ({deletableSelectedCount})
            </Button>
          )}
        </CardHeader>
        <CardContent className="p-0">
          {!showExecutionsList ? (
            <div className="p-8 text-center text-muted-foreground space-y-2">
              <p>No executions for this Jira site.</p>
              <p className="text-sm">BA executions are available on photontest.atlassian.net.</p>
            </div>
          ) : isLoading ? (
            <div className="p-8 text-center text-muted-foreground">Loading executions...</div>
          ) : isError ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-destructive font-medium">Failed to load executions</p>
              <p className="text-sm text-muted-foreground">
                {(error as Error)?.message ?? 'Unable to reach the server. Please try again.'}
              </p>
              <Button variant="outline" size="sm" onClick={() => void refetch()}>
                Retry
              </Button>
            </div>
          ) : projects.length === 0 ? (
            <div className="p-8 text-center text-muted-foreground space-y-2">
              <p>
                {showJiraProjects && selectedJiraKey
                  ? 'No executions under this Jira project yet.'
                  : 'No executions yet.'}
              </p>
              <p className="text-sm">Start a new project from the button above, or open an existing run from Execute Workflow.</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30">
                  <TableHead className="w-12">
                    <Checkbox
                      checked={allSelected}
                      onCheckedChange={toggleSelectAll}
                      aria-label="Select all"
                    />
                  </TableHead>
                  <TableHead className="text-primary font-medium">Execution Name</TableHead>
                  <TableHead className="text-primary font-medium">Created By</TableHead>
                  <TableHead className="text-primary font-medium">Pipeline</TableHead>
                  <TableHead className="text-primary font-medium">
                    <button type="button" className="inline-flex items-center gap-1 text-primary hover:text-primary/80 transition-colors" onClick={() => toggleSort('status')}>
                      Status <SortIcon column="status" />
                    </button>
                  </TableHead>
                  <TableHead className="text-primary font-medium">
                    <button type="button" className="inline-flex items-center gap-1 text-primary hover:text-primary/80 transition-colors" onClick={() => toggleSort('jira')}>
                      Published in Jira <SortIcon column="jira" />
                    </button>
                  </TableHead>
                  <TableHead className="text-right text-primary font-medium">
                    <button type="button" className="inline-flex items-center gap-1 ml-auto text-primary hover:text-primary/80 transition-colors" onClick={() => toggleSort('date')}>
                      Date Created <SortIcon column="date" />
                    </button>
                  </TableHead>
                  <TableHead className="w-24 text-right text-primary font-medium">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedProjects.map((row, i) => {
                  const status = getStatus(row);
                  const jira = getJiraStatus(row);
                  const canMutate = canMutateExecution(row, userId, canMutateAny);
                  return (
                    <TableRow
                      key={row.id}
                      className={cn(
                        i % 2 === 1 ? 'bg-muted/10' : '',
                        onOpenProject && 'cursor-pointer hover:bg-muted/25'
                      )}
                      onClick={() => onOpenProject?.(row)}
                      onKeyDown={(e) => {
                        if (!onOpenProject) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onOpenProject(row);
                        }
                      }}
                      tabIndex={onOpenProject ? 0 : undefined}
                      aria-label={onOpenProject ? `Open execution ${row.name} in workflow` : undefined}
                    >
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={selectedIds.has(row.id)}
                          onCheckedChange={() => toggleSelect(row.id)}
                          aria-label={`Select ${row.name}`}
                        />
                      </TableCell>
                      <TableCell className="font-medium">{row.name}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {row.createdBy?.trim() || '-'}
                      </TableCell>
                      <TableCell className="text-sm font-mono text-muted-foreground">
                        {row.pipelineStatus?.trim() || '-'}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={status === 'Completed' ? 'bg-green-500/10 text-green-500 border-green-500/20' : 'bg-muted text-muted-foreground'}
                        >
                          {status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={jira === 'Published' ? 'bg-primary/10 text-primary border-primary/20' : 'bg-muted text-muted-foreground'}
                        >
                          {jira}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm text-muted-foreground">
                        {formatDate(row.createdAt)}
                      </TableCell>
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          {canMutate && canScopeCreep(row) && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-blue-500 hover:text-blue-600 [&_svg]:pointer-events-auto"
                              onClick={(e) => {
                                e.stopPropagation();
                                e.preventDefault();
                                void handleScopeCreep(row.id);
                              }}
                              aria-label="Scope Creep"
                              title="Scope Creep - Add new requirements"
                            >
                              <RefreshCw size={14} />
                            </Button>
                          )}
                          {canMutate && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive hover:text-destructive [&_svg]:pointer-events-auto"
                            onClick={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              void handleDelete(row.id);
                            }}
                            aria-label="Delete"
                          >
                            <Trash2 size={14} />
                          </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      )}
    </div>
  );
}
