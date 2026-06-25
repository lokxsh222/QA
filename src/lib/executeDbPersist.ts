import type { RunTestsPersistencePayload, RunTestsSummary } from '@/api/runTests';

export type DbPersistLogKind = 'info' | 'fail';

/** User-visible log line after backend upserts to jira_details / test_case / test_execution_set. */
export function formatDbPersistLog(
  result: RunTestsPersistencePayload & { summary?: RunTestsSummary }
): { kind: DbPersistLogKind; msg: string } {
  if (result.persisted) {
    const s = result.summary;
    const uid = result.execution_uid ? ` run=${result.execution_uid}` : '';
    return {
      kind: 'info',
      msg: `[db] Results saved${uid} (${s?.passed ?? 0} passed, ${s?.failed ?? 0} failed, ${s?.skipped ?? 0} skipped).`,
    };
  }
  const detail = [result.reason, result.error].filter(Boolean).join(' — ');
  return {
    kind: 'fail',
    msg: `[db] Results not saved: ${detail || 'unknown'}`,
  };
}

/** Fields sent on every Behave stream so the BFF persists after each run. */
export function buildExecutePersistFields(opts: {
  sessionId: string;
  storyIds: string[];
  primaryJiraIssueKey?: string;
  jiraAccessToken?: string | null;
}): {
  sessionId: string;
  issueKey?: string;
  issueKeys?: string[];
  accessToken?: string | null;
  persistResults: true;
} {
  const sessionId = (opts.sessionId || '').trim();
  const storyIds = opts.storyIds.filter(Boolean);
  const primary = (opts.primaryJiraIssueKey || '').trim();
  return {
    sessionId,
    // story_ids alone scope persistence; issue_keys can filter out valid workspace folders.
    issueKey: primary || storyIds[0] || undefined,
    accessToken: opts.jiraAccessToken,
    persistResults: true,
  };
}
