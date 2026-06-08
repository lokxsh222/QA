import { fetchJiraMyself } from '@/api/jiraUser';
import { uploadQaDataToDatabase } from '@/api/publish';
import { storyKeysEligibleForDbSave } from '@/lib/storyKeysEligible';

export type PersistWorkflowExecutionResult = {
  stories_uploaded: number;
  total_test_cases_uploaded: number;
  failed_tests: number;
  passed_tests: number;
};

/** Best-effort: persist Behave results to Postgres after Execute / Retest (backend also auto-persists). */
export async function persistWorkflowExecutionToDatabase(opts: {
  sessionId: string;
  jiraAccessToken: string | null;
  bulkHierarchy: unknown[];
  issueKeys?: string[];
}): Promise<PersistWorkflowExecutionResult | null> {
  const sid = (opts.sessionId || '').trim();
  if (!sid) return null;

  const fromHierarchy = storyKeysEligibleForDbSave(opts.bulkHierarchy);
  const issueKeys = (opts.issueKeys?.length ? opts.issueKeys : fromHierarchy).filter(Boolean);
  if (issueKeys.length === 0) return null;

  let runnerAccountId: string | undefined;
  let runnerDisplayName: string | undefined;
  if (opts.jiraAccessToken?.trim()) {
    try {
      const me = await fetchJiraMyself(opts.jiraAccessToken);
      if (typeof me.accountId === 'string' && me.accountId.trim()) runnerAccountId = me.accountId.trim();
      if (typeof me.displayName === 'string' && me.displayName.trim()) {
        runnerDisplayName = me.displayName.trim();
      }
    } catch {
      /* runner attribution is best-effort */
    }
  }

  const data = (await uploadQaDataToDatabase({
    sessionId: sid,
    accessToken: opts.jiraAccessToken,
    issueKeys,
    runnerAccountId,
    runnerDisplayName,
  })) as {
    stories_uploaded?: number;
    total_test_cases_uploaded?: number;
    failed_tests?: number;
    passed_tests?: number;
  };

  return {
    stories_uploaded: Number(data.stories_uploaded ?? 0),
    total_test_cases_uploaded: Number(data.total_test_cases_uploaded ?? 0),
    failed_tests: Number(data.failed_tests ?? 0),
    passed_tests: Number(data.passed_tests ?? 0),
  };
}
