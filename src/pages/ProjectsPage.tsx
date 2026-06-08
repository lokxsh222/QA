import { useCallback, useEffect, useMemo, useState, Fragment } from 'react';
import { ChevronDown, ChevronRight, Download, ExternalLink, Loader2, Plus } from 'lucide-react';
import type { WorkflowSessionRow } from '@/api/workflowSessions';
import { fetchJiraProjects, fetchJiraProjectIssueCounts, type JiraProjectRow } from '@/api/jiraBrowse';
import {
  fetchProjectDashboardMetrics,
  fetchProjectRunnerDashboardMetrics,
  fetchStoryRunnerExecutions,
  fetchExecutionReport,
  type ProjectDashboardMetrics,
  type ProjectRunnerDashboardMetrics,
  type StoryRunnerExecutionRow,
  type ExecutionReportPayload,
} from '@/api/dashboard';
import { fetchWorkflowSessions } from '@/api/workflowSessions';
import type { Project } from '@shared/schema';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { WelcomeHeaderBar } from '@/components/WelcomeHeaderBar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { getProjectRegistryEntry } from '@/lib/projectRegistry';
import { useLocation } from 'wouter';

const DASH = '—';

/** QA confidence on the Projects table: blends latest pass rate with Jira open-bug pressure (v1 heuristic). */
function computeQaConfidence(passRatePct: number | null | undefined, openBugs: number): number {
  if (passRatePct == null || !Number.isFinite(passRatePct)) return 0;
  const bugPenalty = Math.min(35, Math.floor(Math.max(0, openBugs) * 1.5));
  return Math.max(0, Math.min(100, Math.round(passRatePct * 0.72 + 22 - bugPenalty)));
}

function formatLastExecution(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return DASH;
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

interface ProjectTableRow {
  id: string;
  jiraProjectKey: string;
  name: string;
  status: string;
  qaLead: string;
  epics: number;
  stories: number;
  testsGenerated: number;
  passRate: string;
  openBugs: number;
  qaConfidence: number;
  lastExecution: string;
}

async function poolMap<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) break;
      results[i] = await fn(items[i]);
    }
  };
  const n = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: n }, () => worker()));
  return results;
}

function jiraProjectToBaseRow(p: JiraProjectRow): ProjectTableRow {
  const key = (p.key || '').trim();
  const label = p.name?.trim() ? `${key} — ${p.name}` : key;
  const archived = Boolean(p.archived);
  return {
    id: `jira:${key}`,
    jiraProjectKey: key,
    name: label,
    status: archived ? 'Archived' : 'Active',
    qaLead: (p.lead_display_name || '').trim() || DASH,
    epics: 0,
    stories: 0,
    testsGenerated: 0,
    passRate: DASH,
    openBugs: 0,
    qaConfidence: 0,
    lastExecution: DASH,
  };
}

function rowToProject(row: ProjectTableRow): Project {
  return {
    id: row.id,
    jiraProjectKey: row.jiraProjectKey,
    workspaceSessionId: null,
    name: row.name,
    domain: '',
    platform: '',
    description: '',
    pipelineStatus: 'prd_analyzed' as Project['pipelineStatus'],
    currentStep: 1,
    stories: [],
    epics: [],
    testCases: [],
  };
}

function buildReportMarkdown(row: ProjectTableRow): string {
  return [
    `# Jira project — ${row.name}`,
    '',
    `**Generated:** ${new Date().toISOString()}`,
    '',
    '| Metric | Value |',
    '| --- | --- |',
    `| Jira key | ${row.jiraProjectKey} |`,
    `| Status | ${row.status} |`,
    `| QA lead | ${row.qaLead} |`,
    `| Epics / stories | ${row.epics} / ${row.stories} |`,
    `| Tests generated | ${row.testsGenerated || DASH} |`,
    `| Pass rate | ${row.passRate} |`,
    `| Open bugs | ${row.openBugs} |`,
    `| QA confidence | ${row.qaConfidence}/100 |`,
    `| Last execution | ${row.lastExecution} |`,
    '',
    '_Epics/stories/bugs from Jira; tests, pass rate, and last run from QA DB rollups after workflow + upload/run; QA confidence blends pass rate with open bugs._',
    '',
  ].join('\n');
}

function downloadReport(row: ProjectTableRow) {
  const body = buildReportMarkdown(row);
  const safeName = row.jiraProjectKey.replace(/[^\w\s-]/g, '').trim() || 'project';
  const blob = new Blob([body], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}-jira-project.md`;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function triggerMarkdownDownload(filename: string, body: string) {
  const blob = new Blob([body], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function runnerAccordionKey(projectKeyNorm: string, runnerGroup: string): string {
  return `${projectKeyNorm}\0${runnerGroup}`;
}

function safeHtmlIdPart(s: string): string {
  return s.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^[^a-zA-Z]+/, '') || 'x';
}

function storyExecutionGroupsForRunner(
  all: StoryRunnerExecutionRow[],
  pkNorm: string,
  runnerGroup: string
): [string, StoryRunnerExecutionRow[]][] {
  const filtered = all.filter((e) => e.project_key === pkNorm && e.runner_group === runnerGroup);
  const byStory = new Map<string, StoryRunnerExecutionRow[]>();
  for (const e of filtered) {
    const sk = (e.story_key || '').trim() || '—';
    if (!byStory.has(sk)) byStory.set(sk, []);
    byStory.get(sk)!.push(e);
  }
  for (const list of byStory.values()) {
    list.sort((a, b) => {
      const ta = a.run_at || a.finished_at || a.started_at || '';
      const tb = b.run_at || b.finished_at || b.started_at || '';
      return tb.localeCompare(ta);
    });
  }
  return Array.from(byStory.entries()).sort((a, b) => a[0].localeCompare(b[0]));
}

function executionRunPassRate(row: StoryRunnerExecutionRow): number | null {
  const t = row.total_tests;
  if (!t) return null;
  return Math.round((100 * row.passed_tests) / t);
}

function buildExecutionReportMarkdown(report: ExecutionReportPayload): string {
  const truncNote: string[] = [];
  if (report.stdout_truncated || report.stderr_truncated) {
    truncNote.push(
      `_Logs truncated server-side (max ${report.log_max_chars_applied} chars per stream). stdout_truncated=${report.stdout_truncated}, stderr_truncated=${report.stderr_truncated}_`
    );
  }
  const testLines =
    report.test_cases.length > 0
      ? [
          '',
          '## Test cases',
          '',
          '| Name | Method | Endpoint | Status | Comments |',
          '| --- | --- | --- | --- | --- |',
          ...report.test_cases.map((tc) => {
            const name = (tc.name || '').replace(/\|/g, '\\|');
            const method = (tc.method || '').replace(/\|/g, '\\|');
            const ep = (tc.endpoint || '').replace(/\|/g, '\\|');
            const st = (tc.status || '').replace(/\|/g, '\\|');
            const cm = (tc.comments || '').replace(/\|/g, '\\|');
            return `| ${name} | ${method} | ${ep} | ${st} | ${cm} |`;
          }),
        ]
      : ['', '_No test_case rows for this execution._', ''];

  return [
    `# QA execution report`,
    '',
    `**Generated:** ${new Date().toISOString()}`,
    '',
    ...truncNote,
    '',
    '| Field | Value |',
    '| --- | --- |',
    `| execution_uid | ${report.execution_uid} |`,
    `| project_key | ${report.project_key || DASH} |`,
    `| story_key | ${report.story_key || DASH} |`,
    `| story_summary | ${(report.story_summary || '').replace(/\|/g, '\\|') || DASH} |`,
    `| user | ${report.runner_display_name} |`,
    `| runner_group | ${report.runner_group} |`,
    `| jira account id | ${report.runner_account_id || DASH} |`,
    `| started_at | ${report.started_at || DASH} |`,
    `| finished_at | ${report.finished_at || DASH} |`,
    `| duration_ms | ${report.duration_ms != null ? String(report.duration_ms) : DASH} |`,
    `| returncode | ${report.returncode != null ? String(report.returncode) : DASH} |`,
    `| api_base_url | ${report.api_base_url || DASH} |`,
    `| request_id | ${report.request_id || DASH} |`,
    `| task_id | ${report.task_id || DASH} |`,
    `| thread_id | ${report.thread_id || DASH} |`,
    ...testLines,
    '',
    '## stdout',
    '',
    '```text',
    report.stdout || '(empty)',
    '```',
    '',
    '## stderr',
    '',
    '```text',
    report.stderr || '(empty)',
    '```',
    '',
  ].join('\n');
}

async function downloadExecutionReportFile(executionUid: string) {
  const report = await fetchExecutionReport(executionUid);
  const body = buildExecutionReportMarkdown(report);
  const pk = (report.project_key || 'project').replace(/[^\w-]/g, '') || 'project';
  const sk = (report.story_key || 'story').replace(/[^\w-]/g, '') || 'story';
  const uid = executionUid.replace(/[^\w-]/g, '') || 'run';
  triggerMarkdownDownload(`${pk}-${sk}-${uid}.md`, body);
}

async function downloadAllRunnerExecutionsWithLogs(
  projectKeyNorm: string,
  rowsForRunner: StoryRunnerExecutionRow[]
) {
  const uids = [...new Set(rowsForRunner.map((r) => r.execution_uid).filter(Boolean))];
  if (!uids.length) {
    throw new Error('No executions to download for this user.');
  }
  const parts = await poolMap(uids, 3, async (uid) => {
    try {
      const report = await fetchExecutionReport(uid);
      return buildExecutionReportMarkdown(report);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return `# execution_uid ${uid}\n\n_Error loading report: ${msg}_\n`;
    }
  });
  const body = parts.join('\n\n---\n\n');
  const safeProj = projectKeyNorm.replace(/[^\w-]/g, '') || 'project';
  triggerMarkdownDownload(`${safeProj}-runner-all-executions.md`, body);
}

const NEW_PROJECT_BTN =
  'border-[#d4a574] text-[#d4a574] bg-transparent hover:bg-[#d4a574]/10 hover:text-[#e8c088] dark:border-[#d4a574] dark:text-[#e8c088]';

const ICON_ACTION =
  'h-8 w-8 shrink-0 border-border/70 bg-background/50 p-0 hover:bg-muted/60 dark:border-border';

function statusToBadgeVariant(status: string): 'success' | 'secondary' | 'outline' {
  const s = status.toLowerCase();
  if (s === 'active') return 'success';
  if (s === 'archived') return 'secondary';
  return 'outline';
}

interface ProjectsPageProps {
  onStartNew: () => void;
  onOpenProject: (project: Project) => void;
  onResumeWorkflowSession: (session: WorkflowSessionRow) => void;
}

export default function ProjectsPage({ onStartNew, onOpenProject, onResumeWorkflowSession }: ProjectsPageProps) {
  const [location, navigate] = useLocation();
  const [rows, setRows] = useState<ProjectTableRow[]>([]);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [runnerMetrics, setRunnerMetrics] = useState<ProjectRunnerDashboardMetrics[]>([]);
  const [storyExecRows, setStoryExecRows] = useState<StoryRunnerExecutionRow[]>([]);
  const [runnerLoading, setRunnerLoading] = useState(false);
  const [runnerLoadError, setRunnerLoadError] = useState('');
  const [storyExecLoadError, setStoryExecLoadError] = useState('');
  const [expandedRunnerKeys, setExpandedRunnerKeys] = useState<Set<string>>(() => new Set());
  const [workflowSessions, setWorkflowSessions] = useState<WorkflowSessionRow[]>([]);
  const [workflowLoading, setWorkflowLoading] = useState(false);
  const [workflowLoadError, setWorkflowLoadError] = useState('');

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    const token = useOrchestrationStore.getState().jiraAccessToken;
    if (!token) {
      setLoadError('Connect Jira to load your projects.');
      setRows([]);
      setLoading(false);
      return;
    }
    try {
      const { projects } = await fetchJiraProjects(token);
      const baseRows = projects.map(jiraProjectToBaseRow);
      setRows(baseRows);

      const counts = await poolMap(projects, 5, async (p) => {
        const key = (p.key || '').trim();
        if (!key) return { epic: 0, story: 0, bug: 0 };
        try {
          const c = await fetchJiraProjectIssueCounts(key, token);
          return { epic: c.epic_total, story: c.story_total, bug: c.open_bug_total };
        } catch {
          return { epic: 0, story: 0, bug: 0 };
        }
      });

      let metricsByKey = new Map<string, ProjectDashboardMetrics>();
      try {
        const keys = baseRows.map((r) => r.jiraProjectKey).filter(Boolean);
        if (keys.length > 0) {
          const metrics = await fetchProjectDashboardMetrics(keys);
          metricsByKey = new Map(metrics.map((m) => [m.project_key.trim().toUpperCase(), m]));
        }
      } catch {
        /* BFF or DB unavailable — leave QA columns at defaults */
      }

      setRows(
        baseRows.map((row, i) => {
          const c = counts[i];
          const bugs = c?.bug ?? 0;
          const m = metricsByKey.get(row.jiraProjectKey.trim().toUpperCase());
          const passPct = m?.pass_rate_pct;
          const testsGen = m?.tests_generated ?? 0;
          const lastIso = m?.last_execution_at ?? null;
          return {
            ...row,
            epics: c?.epic ?? 0,
            stories: c?.story ?? 0,
            openBugs: bugs,
            testsGenerated: testsGen,
            passRate: passPct != null && passPct >= 0 ? `${passPct}%` : DASH,
            qaConfidence: computeQaConfidence(passPct ?? null, bugs),
            lastExecution: lastIso ? formatLastExecution(lastIso) : DASH,
          };
        })
      );
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load Jira projects');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const selectedProjectKeys = useMemo(() => {
    const keys: string[] = [];
    for (const row of rows) {
      if (selectedIds.has(row.id)) {
        const k = row.jiraProjectKey.trim();
        if (k) keys.push(k);
      }
    }
    return keys;
  }, [rows, selectedIds]);

  const selectedProjectsQueryKey = selectedProjectKeys.join('|');

  useEffect(() => {
    if (selectedProjectKeys.length === 0) {
      setRunnerMetrics([]);
      setStoryExecRows([]);
      setWorkflowSessions([]);
      setRunnerLoadError('');
      setStoryExecLoadError('');
      setWorkflowLoadError('');
      setRunnerLoading(false);
      setWorkflowLoading(false);
      setExpandedRunnerKeys(new Set());
      return;
    }
    let cancelled = false;
    setRunnerLoading(true);
    setRunnerLoadError('');
    setStoryExecLoadError('');
    setWorkflowLoading(true);
    setWorkflowLoadError('');
    setRunnerMetrics([]);
    setStoryExecRows([]);
    setWorkflowSessions([]);
    void (async () => {
      const settled = await Promise.allSettled([
        fetchProjectRunnerDashboardMetrics(selectedProjectKeys),
        fetchStoryRunnerExecutions(selectedProjectKeys),
        fetchWorkflowSessions(selectedProjectKeys),
      ]);
      if (cancelled) return;
      const [rMetrics, rStory, rSessions] = settled;
      if (rMetrics.status === 'fulfilled') {
        setRunnerMetrics(rMetrics.value);
      } else {
        setRunnerMetrics([]);
        setRunnerLoadError(
          rMetrics.reason instanceof Error ? rMetrics.reason.message : 'Failed to load user-level metrics'
        );
      }
      if (rStory.status === 'fulfilled') {
        setStoryExecRows(rStory.value);
      } else {
        setStoryExecRows([]);
        setStoryExecLoadError(
          rStory.reason instanceof Error ? rStory.reason.message : 'Failed to load story-level executions'
        );
      }
      if (rSessions.status === 'fulfilled') {
        setWorkflowSessions(rSessions.value);
      } else {
        setWorkflowSessions([]);
        setWorkflowLoadError(
          rSessions.reason instanceof Error ? rSessions.reason.message : 'Failed to load workflow sessions'
        );
      }
      setRunnerLoading(false);
      setWorkflowLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedProjectsQueryKey, location]);

  const allIds = useMemo(() => rows.map((r) => r.id), [rows]);
  const allSelected = rows.length > 0 && allIds.every((id) => selectedIds.has(id));
  const someSelected = rows.some((r) => selectedIds.has(r.id));

  const setSelectionForAll = useCallback(
    (select: boolean) => {
      setSelectedIds(select ? new Set(allIds) : new Set());
    },
    [allIds]
  );

  const toggleRowSelected = useCallback((id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const downloadSelectedReports = () => {
    rows.filter((r) => selectedIds.has(r.id)).forEach((row) => downloadReport(row));
  };

  const headerCheckboxState = allSelected ? true : someSelected ? 'indeterminate' : false;

  return (
    <div className="min-h-full bg-background text-foreground">
      <WelcomeHeaderBar onQuickNew={onStartNew} />

      <div className="mx-auto max-w-[1600px] space-y-6 px-4 py-6 sm:px-6 lg:px-8 animate-in fade-in duration-300">
        {loadError ? <p className="text-sm text-destructive">{loadError}</p> : null}
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading Jira projects…
          </div>
        ) : null}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h2 className="text-2xl font-bold tracking-tight text-foreground">Execution Insights</h2>
            <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">
              Browse Jira projects and past QA workflow sessions. Select a project to see runs for that scope, then use
              Resume to continue where you left off. Start a new run from Test Studio in the sidebar.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            className={cn('shrink-0 gap-2 font-medium', NEW_PROJECT_BTN)}
            onClick={onStartNew}
          >
            <Plus className="h-4 w-4" strokeWidth={2.5} />
            New Project
          </Button>
        </div>

        {selectedIds.size > 0 && (
          <div
            className={cn(
              'flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm',
              'dark:border-border dark:bg-white/[0.04]'
            )}
          >
            <span className="font-medium text-foreground">{selectedIds.size} selected</span>
            <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={downloadSelectedReports}>
              <Download className="h-3.5 w-3.5" aria-hidden />
              Download reports
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())}>
              Clear selection
            </Button>
          </div>
        )}

        <Card className={cn('overflow-hidden border-border/60 shadow-sm dark:border-border')}>
          <CardContent className="p-0">
            <div className="w-full overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-border/50 bg-muted/30 hover:bg-transparent dark:border-border dark:bg-white/[0.04]">
                    <TableHead className="w-10 pl-4">
                      <Checkbox
                        aria-label="Select all projects"
                        checked={headerCheckboxState}
                        onCheckedChange={(v) => setSelectionForAll(v === true)}
                      />
                    </TableHead>
                    <TableHead>Project Name</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>QA Lead</TableHead>
                    <TableHead>Epics / Stories</TableHead>
                    <TableHead className="text-right tabular-nums">Tests Generated</TableHead>
                    <TableHead className="text-right tabular-nums">Pass Rate</TableHead>
                    <TableHead className="text-right tabular-nums">Open Bugs</TableHead>
                    <TableHead className="text-right tabular-nums">QA Confidence</TableHead>
                    <TableHead>Last Execution</TableHead>
                    <TableHead className="text-center">Report</TableHead>
                    <TableHead className="text-right pr-4">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!loading && rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={12} className="py-12 text-center text-sm text-muted-foreground">
                        No Jira projects returned. Check your Jira connection and permissions.
                      </TableCell>
                    </TableRow>
                  ) : null}
                  {rows.map((row) => (
                    <TableRow key={row.id} className="dark:border-border">
                      <TableCell className="pl-4 align-middle">
                        <Checkbox
                          aria-label={`Select ${row.name}`}
                          checked={selectedIds.has(row.id)}
                          onCheckedChange={(v) => toggleRowSelected(row.id, v === true)}
                        />
                      </TableCell>
                      <TableCell className="max-w-[220px] truncate font-medium text-foreground">{row.name}</TableCell>
                      <TableCell>
                        <Badge variant={statusToBadgeVariant(row.status)}>{row.status}</Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{row.qaLead}</TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">
                        {row.epics} / {row.stories}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-foreground">
                        {row.testsGenerated || DASH}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-foreground">{row.passRate}</TableCell>
                      <TableCell className="text-right tabular-nums font-medium text-red-500 dark:text-red-400">
                        {row.openBugs}
                      </TableCell>
                      <TableCell className="text-right tabular-nums font-medium text-emerald-600 dark:text-emerald-400">
                        {row.qaConfidence}/100
                      </TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">{row.lastExecution}</TableCell>
                      <TableCell className="text-center align-middle">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1.5 border-border/70 bg-background/50 px-2.5 font-normal hover:bg-muted/60 dark:border-border"
                          onClick={() => downloadReport(row)}
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden />
                          Download
                        </Button>
                      </TableCell>
                      <TableCell className="text-right align-middle pr-4">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className={ICON_ACTION}
                          title={`Open workflow for ${row.jiraProjectKey}`}
                          aria-label={`Open ${row.name}`}
                          onClick={() => onOpenProject(rowToProject(row))}
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        {selectedProjectKeys.length > 0 ? (
          <div className="space-y-8">
            <div className="space-y-1 border-t border-border/60 pt-6 dark:border-border">
              <h3 className="text-lg font-semibold tracking-tight text-foreground">Workflow sessions</h3>
              <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
                One row per QA workflow run for the selected project(s). Resume opens the session at the step where it
                was last saved.
              </p>
            </div>
            {workflowLoadError ? <p className="text-sm text-destructive">{workflowLoadError}</p> : null}
            {workflowLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Loading workflow sessions…
              </div>
            ) : null}
            <Card className={cn('overflow-hidden border-border/60 shadow-sm dark:border-border')}>
              <CardContent className="p-0">
                <div className="w-full overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="border-border/50 bg-muted/30 hover:bg-transparent dark:border-border dark:bg-white/[0.04]">
                        <TableHead>Session name</TableHead>
                        <TableHead>Created</TableHead>
                        <TableHead>Created by</TableHead>
                        <TableHead>Stopped at step</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right tabular-nums">Stories</TableHead>
                        <TableHead>Last updated</TableHead>
                        <TableHead className="text-right pr-4">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {!workflowLoading && workflowSessions.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={8} className="py-10 text-center text-sm text-muted-foreground">
                            No workflow sessions for the selected project(s) yet. Start a run from Test Studio or open a
                            project above.
                          </TableCell>
                        </TableRow>
                      ) : null}
                      {workflowSessions.map((s) => (
                        <TableRow key={s.session_id} className="dark:border-border">
                          <TableCell className="max-w-[260px]">
                            <div className="truncate font-medium text-foreground">{s.session_display_name}</div>
                            <div className="truncate font-mono text-xs text-muted-foreground">{s.session_id}</div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                            {s.created_at ? formatLastExecution(s.created_at) : DASH}
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {s.created_by_display_name ||
                              getProjectRegistryEntry(s.session_id)?.qaLead ||
                              DASH}
                          </TableCell>
                          <TableCell className="text-foreground">{s.workflow_step_label || DASH}</TableCell>
                          <TableCell>
                            <Badge variant="secondary">{s.status || 'IN_PROGRESS'}</Badge>
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-muted-foreground">
                            {s.stories_total > 0 ? `${s.stories_done}/${s.stories_total}` : DASH}
                          </TableCell>
                          <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                            {s.last_modified_at ? formatLastExecution(s.last_modified_at) : DASH}
                          </TableCell>
                          <TableCell className="text-right pr-4">
                            <Button
                              type="button"
                              size="sm"
                              className={cn('h-8 font-semibold', NEW_PROJECT_BTN)}
                              onClick={() => onResumeWorkflowSession(s)}
                            >
                              Resume
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>

            <div className="space-y-1 border-t border-border/60 pt-6 dark:border-border">
              <h3 className="text-lg font-semibold tracking-tight text-foreground">Execution history (by runner)</h3>
              <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
                Secondary drill-down: individual Behave runs per user and story. Prefer workflow sessions above for
                resume; expand here only when you need raw execution logs.
              </p>
            </div>
            {runnerLoadError || storyExecLoadError ? (
              <p className="text-sm text-destructive">
                {[runnerLoadError, storyExecLoadError].filter(Boolean).join(' ')}
              </p>
            ) : null}
            {runnerLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Loading execution history…
              </div>
            ) : null}
            {selectedProjectKeys.map((pk) => {
              const pkNorm = pk.trim().toUpperCase();
              const blockRows = runnerMetrics.filter((m) => m.project_key === pkNorm);
              return (
                <Card
                  key={pkNorm}
                  className={cn('overflow-hidden border-border/60 shadow-sm dark:border-border')}
                >
                  <CardContent className="space-y-3 p-4 sm:p-6">
                    <h4 className="text-base font-semibold text-foreground">Project {pk}</h4>
                    <div className="w-full overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow className="border-border/50 bg-muted/30 hover:bg-transparent dark:border-border dark:bg-white/[0.04]">
                            <TableHead>User</TableHead>
                            <TableHead className="text-right tabular-nums">User stories run</TableHead>
                            <TableHead className="text-right tabular-nums">Times run</TableHead>
                            <TableHead className="text-right tabular-nums">Tests generated</TableHead>
                            <TableHead className="text-right tabular-nums">Pass rate</TableHead>
                            <TableHead>Last ran at</TableHead>
                            <TableHead className="text-center">Execution report</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {!runnerLoading && blockRows.length === 0 ? (
                            <TableRow>
                              <TableCell
                                colSpan={7}
                                className="py-10 text-center text-sm text-muted-foreground"
                              >
                                No uploaded QA runs for this project yet (or runner was not recorded on older
                                uploads).
                              </TableCell>
                            </TableRow>
                          ) : null}
                          {blockRows.map((m) => {
                            const rowsForRunner = storyExecRows.filter(
                              (e) => e.project_key === pkNorm && e.runner_group === m.runner_group
                            );
                            const storyGroups = storyExecutionGroupsForRunner(
                              storyExecRows,
                              pkNorm,
                              m.runner_group
                            );
                            const accKey = runnerAccordionKey(pkNorm, m.runner_group);
                            const expanded = expandedRunnerKeys.has(accKey);
                            const detailsId = `runner-details-${safeHtmlIdPart(pkNorm)}-${safeHtmlIdPart(m.runner_group)}`;
                            return (
                              <Fragment key={`${m.project_key}:${m.runner_group}`}>
                                <TableRow
                                  className={cn(
                                    'dark:border-border',
                                    'cursor-pointer select-none hover:bg-muted/40 dark:hover:bg-white/[0.06]',
                                    expanded && 'bg-muted/25 dark:bg-white/[0.04]'
                                  )}
                                  tabIndex={0}
                                  aria-expanded={expanded}
                                  aria-controls={detailsId}
                                  onClick={() => {
                                    setExpandedRunnerKeys((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(accKey)) next.delete(accKey);
                                      else next.add(accKey);
                                      return next;
                                    });
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      setExpandedRunnerKeys((prev) => {
                                        const next = new Set(prev);
                                        if (next.has(accKey)) next.delete(accKey);
                                        else next.add(accKey);
                                        return next;
                                      });
                                    }
                                  }}
                                >
                                  <TableCell className="max-w-[220px] font-medium text-foreground">
                                    <span className="inline-flex min-w-0 items-center gap-2">
                                      {expanded ? (
                                        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                                      ) : (
                                        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                                      )}
                                      <span className="truncate">
                                        {m.runner_display_name && m.runner_display_name !== 'Unknown' ? (
                                          <button
                                            type="button"
                                            className="truncate text-left font-medium text-[#d4a574] hover:underline dark:text-[#e8c088]"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              const qs = new URLSearchParams();
                                              if (m.runner_account_id) qs.set('runner_account_id', m.runner_account_id);
                                              if (m.latest_execution_uid) {
                                                qs.set('execution_uid', m.latest_execution_uid);
                                              }
                                              navigate(qs.toString() ? `/?${qs.toString()}` : '/');
                                            }}
                                          >
                                            {m.runner_display_name}
                                          </button>
                                        ) : (
                                          m.runner_display_name
                                        )}
                                      </span>
                                    </span>
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums text-muted-foreground">
                                    {m.stories_run}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums text-muted-foreground">
                                    {m.executions_run || DASH}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums text-foreground">
                                    {m.tests_generated || DASH}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums text-foreground">
                                    {m.pass_rate_pct != null && m.pass_rate_pct >= 0
                                      ? `${m.pass_rate_pct}%`
                                      : DASH}
                                  </TableCell>
                                  <TableCell className="tabular-nums text-muted-foreground">
                                    {m.last_execution_at ? formatLastExecution(m.last_execution_at) : DASH}
                                  </TableCell>
                                  <TableCell
                                    className="text-center align-middle"
                                    onClick={(e) => e.stopPropagation()}
                                    onKeyDown={(e) => e.stopPropagation()}
                                  >
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className="h-8 gap-1.5 border-border/70 bg-background/50 px-2.5 font-normal hover:bg-muted/60 dark:border-border"
                                      title="Download one Markdown file per execution, including stdout/stderr"
                                      onClick={() => {
                                        void (async () => {
                                          try {
                                            await downloadAllRunnerExecutionsWithLogs(pkNorm, rowsForRunner);
                                          } catch (e) {
                                            window.alert(
                                              e instanceof Error ? e.message : 'Failed to download reports'
                                            );
                                          }
                                        })();
                                      }}
                                    >
                                      <Download className="h-3.5 w-3.5" aria-hidden />
                                      Download all
                                    </Button>
                                  </TableCell>
                                </TableRow>
                                {expanded ? (
                                  <TableRow className="dark:border-border">
                                    <TableCell
                                      id={detailsId}
                                      colSpan={7}
                                      className="border-t-0 bg-muted/20 p-3 dark:bg-white/[0.03]"
                                    >
                                      {storyGroups.length === 0 ? (
                                        <p className="text-xs text-muted-foreground">
                                          No per-story execution rows returned. If you expect history here, confirm
                                          QA DB uploads recorded runner identity and Jira story keys.
                                        </p>
                                      ) : (
                                        <div className="space-y-5">
                                          {storyGroups.map(([storyKey, execs]) => {
                                            const summary = (execs[0]?.story_summary || '').trim();
                                            const label =
                                              storyKey === '—'
                                                ? 'Unknown story'
                                                : summary
                                                  ? `${storyKey} — ${summary}`
                                                  : storyKey;
                                            return (
                                              <div key={`${m.runner_group}:${storyKey}`} className="space-y-2">
                                                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                                  User story
                                                </p>
                                                <p className="text-sm font-medium text-foreground">{label}</p>
                                                <div className="overflow-x-auto rounded-md border border-border/60 dark:border-border">
                                                  <Table>
                                                    <TableHeader>
                                                      <TableRow className="bg-muted/40 hover:bg-transparent dark:bg-white/[0.06]">
                                                        <TableHead className="text-xs">Ran at</TableHead>
                                                        <TableHead className="text-right text-xs tabular-nums">
                                                          Pass / total
                                                        </TableHead>
                                                        <TableHead className="text-right text-xs tabular-nums">
                                                          Pass rate
                                                        </TableHead>
                                                        <TableHead className="text-xs">Return</TableHead>
                                                        <TableHead className="max-w-[200px] text-xs">
                                                          execution_uid
                                                        </TableHead>
                                                        <TableHead className="text-center text-xs">Report</TableHead>
                                                      </TableRow>
                                                    </TableHeader>
                                                    <TableBody>
                                                      {execs.map((ex) => {
                                                        const pr = executionRunPassRate(ex);
                                                        return (
                                                          <TableRow key={ex.execution_uid}>
                                                            <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                                                              {ex.run_at
                                                                ? formatLastExecution(ex.run_at)
                                                                : ex.finished_at
                                                                  ? formatLastExecution(ex.finished_at)
                                                                  : DASH}
                                                            </TableCell>
                                                            <TableCell className="text-right text-xs tabular-nums text-foreground">
                                                              {ex.passed_tests} / {ex.total_tests}
                                                            </TableCell>
                                                            <TableCell className="text-right text-xs tabular-nums text-foreground">
                                                              {pr != null && pr >= 0 ? `${pr}%` : DASH}
                                                            </TableCell>
                                                            <TableCell className="text-xs tabular-nums text-muted-foreground">
                                                              {ex.returncode != null ? String(ex.returncode) : DASH}
                                                            </TableCell>
                                                            <TableCell
                                                              className="max-w-[220px] truncate font-mono text-xs text-muted-foreground"
                                                              title={ex.execution_uid}
                                                            >
                                                              {ex.execution_uid}
                                                            </TableCell>
                                                            <TableCell className="text-center align-middle">
                                                              <Button
                                                                type="button"
                                                                variant="outline"
                                                                size="sm"
                                                                className="h-7 gap-1 border-border/70 bg-background/50 px-2 text-xs font-normal hover:bg-muted/60 dark:border-border"
                                                                title="Download Markdown with stdout/stderr for this run"
                                                                onClick={() => {
                                                                  void (async () => {
                                                                    try {
                                                                      await downloadExecutionReportFile(
                                                                        ex.execution_uid
                                                                      );
                                                                    } catch (e) {
                                                                      window.alert(
                                                                        e instanceof Error
                                                                          ? e.message
                                                                          : 'Failed to download report'
                                                                      );
                                                                    }
                                                                  })();
                                                                }}
                                                              >
                                                                <Download className="h-3 w-3" aria-hidden />
                                                                Download
                                                              </Button>
                                                            </TableCell>
                                                          </TableRow>
                                                        );
                                                      })}
                                                    </TableBody>
                                                  </Table>
                                                </div>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </TableCell>
                                  </TableRow>
                                ) : null}
                              </Fragment>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}
