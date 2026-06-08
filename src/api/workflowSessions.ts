import { apiUrl } from '@/apiBase';

export interface WorkflowSessionRow {
  session_id: string;
  session_display_name: string;
  jira_project_key?: string | null;
  jira_project_name?: string | null;
  created_at?: string | null;
  last_modified_at?: string | null;
  created_by_display_name?: string | null;
  created_by_account_id?: string | null;
  workflow_step: number;
  workflow_step_label: string;
  status: string;
  stories_done: number;
  stories_total: number;
  is_finalized?: boolean;
}

export interface WorkflowSessionUpdatePayload {
  jira_project_key?: string | null;
  jira_project_name?: string | null;
  session_display_name?: string | null;
  workflow_step?: number;
  created_by_display_name?: string | null;
  created_by_account_id?: string | null;
  status?: string | null;
  stories_total?: number;
  stories_done?: number;
  workflow_state?: Record<string, unknown> | null;
}

export async function fetchWorkflowSessions(projectKeys: string[]): Promise<WorkflowSessionRow[]> {
  const keys = projectKeys.map((k) => k.trim()).filter(Boolean);
  if (!keys.length) return [];
  const qs = keys.map((k) => `projects=${encodeURIComponent(k)}`).join('&');
  const resp = await fetch(apiUrl(`/api/qa/workflow-sessions?${qs}`));
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data as { detail?: string })?.detail || 'Failed to load workflow sessions');
  }
  return Array.isArray(data) ? (data as WorkflowSessionRow[]) : [];
}

export async function fetchWorkflowSession(sessionId: string): Promise<WorkflowSessionRow> {
  const sid = (sessionId || '').trim();
  if (!sid) throw new Error('session_id is required');
  const resp = await fetch(apiUrl(`/api/qa/workflow-sessions/${encodeURIComponent(sid)}`));
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data as { detail?: string })?.detail || 'Failed to load workflow session');
  }
  return data as WorkflowSessionRow;
}

export async function fetchWorkflowSessionState(sessionId: string): Promise<Record<string, unknown>> {
  const sid = (sessionId || '').trim();
  if (!sid) return {};
  const resp = await fetch(apiUrl(`/api/qa/workflow-sessions/${encodeURIComponent(sid)}/state`));
  const data = await resp.json();
  if (!resp.ok) {
    return {};
  }
  return data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
}

export async function updateWorkflowSessionState(
  sessionId: string,
  payload: WorkflowSessionUpdatePayload
): Promise<WorkflowSessionRow> {
  const sid = (sessionId || '').trim();
  if (!sid) throw new Error('session_id is required');
  const resp = await fetch(apiUrl(`/api/qa/workflow-sessions/${encodeURIComponent(sid)}`), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data as { detail?: string })?.detail || 'Failed to update workflow session');
  }
  return data as WorkflowSessionRow;
}
