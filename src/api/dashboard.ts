import { apiUrl } from '@/apiBase';

/** Metrics API: use same-origin proxy in dev, or explicit BFF origin when configured. */
function dashboardMetricsUrl(query: string): string {
  const path = `/api/qa/dashboard/metrics${query ? `?${query}` : ''}`;
  const origin = import.meta.env.VITE_BFF_ORIGIN || import.meta.env.VITE_API_BASE;
  if (origin && String(origin).trim()) {
    return `${String(origin).trim().replace(/\/$/, '')}${path}`;
  }
  return apiUrl(path);
}

export interface DashboardExecutionRow {
  execution_uid: string;
  jira_test_execution_key?: string | null;
  jira_issue_key?: string | null;
  status?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
}

export interface DashboardSummary {
  execution_uid?: string;
  cards?: {
    total_tests?: number;
    test_scenarios?: number;
    test_steps?: number;
    success_rate?: number;
    passed?: number;
    failed?: number;
    pending?: number;
  };
  chart_data?: { name?: string; passed?: number; failed?: number; pending?: number }[];
  test_case_status_data?: { status?: string; value?: number }[];
  test_case_method_data?: { method?: string; count?: number }[];
}

export async function fetchDashboardExecutions(rangeStartIso?: string): Promise<DashboardExecutionRow[]> {
  const qs = rangeStartIso ? `?range_start=${encodeURIComponent(rangeStartIso)}` : '';
  const resp = await fetch(apiUrl(`/api/qa/dashboard/executions${qs}`));
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data as { detail?: string })?.detail || 'Failed to load test executions');
  }
  return Array.isArray(data) ? (data as DashboardExecutionRow[]) : [];
}

export async function fetchDashboardSummary(executionUid: string): Promise<DashboardSummary> {
  const resp = await fetch(
    apiUrl(`/api/qa/dashboard/summary?execution_uid=${encodeURIComponent(executionUid)}`)
  );
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data as { detail?: string })?.detail || 'Failed to load dashboard summary');
  }
  return data as DashboardSummary;
}

export interface ProjectDashboardMetrics {
  project_key: string;
  tests_generated: number;
  pass_rate_pct: number | null;
  last_execution_at: string | null;
}

/** Per-Jira-project rollups for the Projects table (`GET /api/qa/dashboard/project-metrics`). */
export async function fetchProjectDashboardMetrics(projectKeys: string[]): Promise<ProjectDashboardMetrics[]> {
  const keys = projectKeys.map((k) => k.trim()).filter(Boolean);
  if (!keys.length) return [];
  const qs = keys.map((k) => `projects=${encodeURIComponent(k)}`).join('&');
  const resp = await fetch(apiUrl(`/api/qa/dashboard/project-metrics?${qs}`));
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data as { detail?: string })?.detail || 'Failed to load project metrics');
  }
  return Array.isArray(data) ? (data as ProjectDashboardMetrics[]) : [];
}

export interface ProjectRunnerDashboardMetrics {
  project_key: string;
  runner_group: string;
  runner_account_id?: string | null;
  runner_display_name: string;
  stories_run: number;
  executions_run: number;
  tests_generated: number;
  total_tests: number;
  passed_tests: number;
  pass_rate_pct: number | null;
  last_execution_at: string | null;
  latest_execution_uid: string | null;
}

export interface StoryRunnerExecutionRow {
  project_key: string;
  runner_group: string;
  runner_account_id?: string | null;
  runner_display_name: string;
  story_key: string | null;
  story_summary: string | null;
  execution_uid: string;
  started_at: string | null;
  finished_at: string | null;
  run_at: string | null;
  returncode: number | null;
  total_tests: number;
  passed_tests: number;
  failed_tests: number;
}

export interface ExecutionReportTestCaseRow {
  name?: string | null;
  method?: string | null;
  endpoint?: string | null;
  status?: string | null;
  comments?: string | null;
}

export interface ExecutionReportPayload {
  execution_uid: string;
  project_key?: string | null;
  story_key?: string | null;
  story_summary?: string | null;
  runner_group: string;
  runner_account_id?: string | null;
  runner_display_name: string;
  started_at?: string | null;
  finished_at?: string | null;
  duration_ms?: number | null;
  returncode?: number | null;
  api_base_url?: string | null;
  request_id?: string | null;
  task_id?: string | null;
  thread_id?: string | null;
  stdout: string;
  stderr: string;
  stdout_truncated: boolean;
  stderr_truncated: boolean;
  log_max_chars_applied: number;
  test_cases: ExecutionReportTestCaseRow[];
}

/** Per Jira project + test runner rollups (`GET /api/qa/dashboard/project-runner-metrics`). */
export async function fetchProjectRunnerDashboardMetrics(
  projectKeys: string[]
): Promise<ProjectRunnerDashboardMetrics[]> {
  const keys = projectKeys.map((k) => k.trim()).filter(Boolean);
  if (!keys.length) return [];
  const qs = keys.map((k) => `projects=${encodeURIComponent(k)}`).join('&');
  const resp = await fetch(apiUrl(`/api/qa/dashboard/project-runner-metrics?${qs}`));
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data as { detail?: string })?.detail || 'Failed to load runner metrics');
  }
  return Array.isArray(data) ? (data as ProjectRunnerDashboardMetrics[]) : [];
}

/** Per story + per execution (`GET /api/qa/dashboard/story-runner-executions`). */
export async function fetchStoryRunnerExecutions(projectKeys: string[]): Promise<StoryRunnerExecutionRow[]> {
  const keys = projectKeys.map((k) => k.trim()).filter(Boolean);
  if (!keys.length) return [];
  const qs = keys.map((k) => `projects=${encodeURIComponent(k)}`).join('&');
  const resp = await fetch(apiUrl(`/api/qa/dashboard/story-runner-executions?${qs}`));
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data as { detail?: string })?.detail || 'Failed to load story execution rows');
  }
  return Array.isArray(data) ? (data as StoryRunnerExecutionRow[]) : [];
}

/** One execution with logs (`GET /api/qa/dashboard/execution-report`). */
export async function fetchExecutionReport(executionUid: string): Promise<ExecutionReportPayload> {
  const uid = (executionUid || '').trim();
  if (!uid) throw new Error('execution_uid is required');
  const resp = await fetch(
    apiUrl(`/api/qa/dashboard/execution-report?execution_uid=${encodeURIComponent(uid)}`)
  );
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data as { detail?: string })?.detail || 'Failed to load execution report');
  }
  return data as ExecutionReportPayload;
}

export function timePresetToRangeStart(preset: '7d' | '30d' | '90d' | 'all'): string | undefined {
  if (preset === 'all') return undefined;
  const days = preset === '7d' ? 7 : preset === '30d' ? 30 : 90;
  return new Date(Date.now() - days * 864e5).toISOString();
}

export interface DashboardMetricsHints {
  avgTestCaseQuality?: string;
  requirementReadiness?: string;
  projectsExecuted?: string;
  totalCasesExecuted?: string;
  totalStories?: string;
  generatedTests?: string;
  testsExecuted?: string;
  passRate?: string;
  bugsFound?: string;
  qaConfidence?: string;
}

export interface DashboardMetrics {
  avgTestCaseQuality: number;
  requirementReadiness: number;
  projectsExecuted: number;
  totalCasesExecuted: number;
  totalStories: number;
  generatedTests: number;
  testsExecuted: number;
  passRate: number;
  bugsFound: number;
  qaConfidence: number;
  hints: DashboardMetricsHints;
  bugSeverity: { critical: number; high: number; medium: number; low: number };
  chart_data: {
    day?: string;
    name?: string;
    passed?: number;
    failed?: number;
    blocked?: number;
    notExecuted?: number;
    pending?: number;
  }[];
  test_case_status_data: { status?: string; value?: number }[];
}

export interface FetchDashboardMetricsOptions {
  rangeStartIso?: string;
  project?: string;
  domains?: string[];
  platforms?: string[];
}

/** Aggregated KPI + charts from Postgres (`GET /api/qa/dashboard/metrics`). */
export async function fetchDashboardMetrics(
  opts: FetchDashboardMetricsOptions = {}
): Promise<DashboardMetrics> {
  const params = new URLSearchParams();
  if (opts.rangeStartIso) params.set('range_start', opts.rangeStartIso);
  const project = (opts.project || '').trim();
  if (project && project.toLowerCase() !== 'all') {
    params.set('project', project);
  }
  if (opts.domains?.length) params.set('domains', opts.domains.join(','));
  if (opts.platforms?.length) params.set('platforms', opts.platforms.join(','));
  const qs = params.toString();
  const resp = await fetch(dashboardMetricsUrl(qs));
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data as { detail?: string })?.detail || 'Failed to load dashboard metrics');
  }
  return data as DashboardMetrics;
}
