/** Stories that finished generation and have Behave execution totals (parity with QA-Agent-Frontend App.jsx). */

export function storyKeysEligibleForDbSave(bulkHierarchy: unknown[]): string[] {
  const keys = (bulkHierarchy || []).flatMap((epic) => {
    const e = epic as {
      stories?: {
        status?: string;
        storyId?: string;
        testExecution?: { total?: number };
      }[];
    };
    return (e.stories || [])
      .filter(
        (s) =>
          s &&
          s.status === 'completed' &&
          s.storyId &&
          s.testExecution &&
          Number(s.testExecution.total) > 0
      )
      .map((s) => String(s.storyId).trim())
      .filter(Boolean);
  });
  return Array.from(new Set(keys));
}

export function completedStoryIdsForRun(bulkHierarchy: unknown[]): string[] {
  const keys = (bulkHierarchy || []).flatMap((epic) => {
    const e = epic as { stories?: { status?: string; storyId?: string }[] };
    return (e.stories || [])
      .filter((s) => s && s.status === 'completed' && s.storyId)
      .map((s) => String(s.storyId).trim())
      .filter(Boolean);
  });
  return Array.from(new Set(keys));
}

export function governanceTargetStoryId(bulkHierarchy: unknown[]): string | null {
  for (const epic of bulkHierarchy || []) {
    const e = epic as { stories?: { storyId?: string; features?: unknown[] }[] };
    for (const s of e.stories || []) {
      const sid = String(s?.storyId || '').trim();
      if (!sid) continue;
      const feats = s?.features;
      if (Array.isArray(feats) && feats.length > 0) return sid;
    }
  }
  const done = completedStoryIdsForRun(bulkHierarchy);
  return done[0] ?? null;
}

export function refinementTargetStoryKeys(
  bulkHierarchy: unknown[],
  primaryIssueKey: string,
  fallbackStoryKeys: string[]
): string[] {
  const done = completedStoryIdsForRun(bulkHierarchy);
  if (done.length) return done;
  const p = (primaryIssueKey || '').trim();
  if (p) return [p];
  return fallbackStoryKeys.filter(Boolean);
}
