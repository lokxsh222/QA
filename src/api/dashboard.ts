import { apiUrl } from '@/apiBase';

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

export interface DashboardFilterParams {
  rangeStartIso?: string;
  runnerAccountId?: string;
  executionUid?: string;
  project?: string;
  domains?: string[];
  platforms?: string[];
}

function buildDashboardQuery(params: DashboardFilterParams = {}): string {
  const sp = new URLSearchParams();
  if (params.rangeStartIso) sp.set('range_start', params.rangeStartIso);
  const ra = (params.runnerAccountId || '').trim();
  if (ra) sp.set('runner_account_id', ra);
  const uid = (params.executionUid || '').trim();
  if (uid) sp.set('execution_uid', uid);
  const project = (params.project || '').trim();
  if (project && project.toLowerCase() !== 'all') sp.set('project', project);
  for (const d of params.domains || []) {
    const v = d.trim();
    if (v) sp.append('domains', v);
  }
  for (const p of params.platforms || []) {
    const v = p.trim();
    if (v) sp.append('platforms', v);
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export async function fetchDashboardExecutions(
  params: DashboardFilterParams = {}
): Promise<DashboardExecutionRow[]> {
  const resp = await fetch(apiUrl(`/api/qa/dashboard/executions${buildDashboardQuery(params)}`));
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

export interface DashboardAggregateMetrics {
  projects_executed: number;
  total_stories: number;
  generated_tests: number;
  executions_run: number;
  total_test_cases: number;
  passed_tests: number;
  failed_tests: number;
  tests_executed?: number;
  pass_rate_pct: number | null;
  test_case_quality_pct?: number | null;
  requirement_readiness_pct?: number | null;
  qa_confidence_pct?: number | null;
  available_projects?: string[];
  scoped?: boolean;
}

export async function fetchDashboardAggregateMetrics(
  params: DashboardFilterParams = {}
): Promise<DashboardAggregateMetrics> {
  const resp = await fetch(apiUrl(`/api/qa/dashboard/metrics${buildDashboardQuery(params)}`));
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data as { detail?: string })?.detail || 'Failed to load dashboard metrics');
  }
  return data as DashboardAggregateMetrics;
}

/** Alias kept for older call sites. */
export async function fetchDashboardMetrics(
  params: DashboardFilterParams = {}
): Promise<DashboardAggregateMetrics> {
  return fetchDashboardAggregateMetrics(params);
}
