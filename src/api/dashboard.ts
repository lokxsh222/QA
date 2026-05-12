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

export function timePresetToRangeStart(preset: '7d' | '30d' | '90d' | 'all'): string | undefined {
  if (preset === 'all') return undefined;
  const days = preset === '7d' ? 7 : preset === '30d' ? 30 : 90;
  return new Date(Date.now() - days * 864e5).toISOString();
}
