import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, ExternalLink, Loader2, Plus } from 'lucide-react';
import type { Project } from '@shared/schema';
import { fetchJiraProjects, fetchJiraProjectIssueCounts, type JiraProjectRow } from '@/api/jiraBrowse';
import { fetchProjectDashboardMetrics, type ProjectDashboardMetrics } from '@/api/dashboard';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { WelcomeHeaderBar } from '@/components/WelcomeHeaderBar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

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
}

export default function ProjectsPage({ onStartNew, onOpenProject }: ProjectsPageProps) {
  const [rows, setRows] = useState<ProjectTableRow[]>([]);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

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
            <h2 className="text-2xl font-bold tracking-tight text-foreground">Projects</h2>
            <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">
              Jira projects available to your account. Open a project to run the QA workflow with that Jira context.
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
      </div>
    </div>
  );
}
