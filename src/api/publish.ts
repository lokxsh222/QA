import { apiUrl } from '@/apiBase';

export async function uploadXrayReport(opts: {
  issueId?: string;
  issueIds?: string[];
  sessionId: string;
  accessToken: string | null;
}): Promise<unknown> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.accessToken) headers.Authorization = `Bearer ${opts.accessToken}`;
  const resp = await fetch(apiUrl('/api/xray/upload'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      issue_id: opts.issueId,
      issue_ids: opts.issueIds,
      session_id: opts.sessionId,
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as { error?: string; details?: string };
  if (!resp.ok || data.error) {
    throw new Error(data?.error || data?.details || 'Xray upload failed');
  }
  return data;
}

export type PublishFailedBugsResult = {
  success: boolean;
  story_key: string;
  created: { scenario: string; issue_key: string; story_key?: string }[];
  errors: { scenario?: string; issue_key?: string; error?: string }[];
};

export async function publishFailedBugsToJira(opts: {
  sessionId: string;
  storyKey: string;
  accessToken: string | null;
  /** Client-side merged Behave JSON — required when disk report.json is stale (e.g. after partial retries). */
  behaveReport?: unknown;
}): Promise<PublishFailedBugsResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.accessToken) headers.Authorization = `Bearer ${opts.accessToken}`;
  const body: Record<string, unknown> = {
    session_id: opts.sessionId,
    story_key: opts.storyKey,
  };
  if (opts.behaveReport != null) body.behave_report = opts.behaveReport;
  const resp = await fetch(apiUrl('/api/jira/publish-failed-bugs'), {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = (await resp.json().catch(() => ({}))) as PublishFailedBugsResult & {
    error?: string;
    detail?: string | unknown;
  };
  if (!resp.ok) {
    const msg =
      typeof data?.error === 'string'
        ? data.error
        : typeof data?.detail === 'string'
          ? data.detail
          : `Publish failed (${resp.status})`;
    throw new Error(msg);
  }
  return {
    success: !!data.success,
    story_key: String(data.story_key || opts.storyKey),
    created: Array.isArray(data.created) ? data.created : [],
    errors: Array.isArray(data.errors) ? data.errors : [],
  };
}

export async function uploadQaDataToDatabase(opts: {
  sessionId: string;
  accessToken: string | null;
  issueKey?: string | null;
  issueKeys?: string[] | null;
  runnerAccountId?: string | null;
  runnerDisplayName?: string | null;
}): Promise<unknown> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.accessToken) headers.Authorization = `Bearer ${opts.accessToken}`;
  const body: Record<string, unknown> = { session_id: opts.sessionId };
  if (opts.issueKeys && opts.issueKeys.length > 0) {
    body.issue_keys = opts.issueKeys;
  } else if (opts.issueKey) {
    body.issue_key = opts.issueKey;
  }
  const ra = (opts.runnerAccountId || '').trim();
  const rd = (opts.runnerDisplayName || '').trim();
  if (ra) body.runner_account_id = ra;
  if (rd) body.runner_display_name = rd;
  const resp = await fetch(apiUrl('/api/qa/upload'), {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = (await resp.json().catch(() => ({}))) as { detail?: string };
  if (!resp.ok) {
    throw new Error(data?.detail || 'Database upload failed');
  }
  return data;
}
