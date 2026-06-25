import { apiUrl, jsonRequest, newId } from '@/apiBase';
import { buildPipelineStepsForUi } from '@/lib/orchestrationProgress';
import {
  aggregateScenarioStepCountsFromHierarchy,
  buildUserTextFromItem,
  humanizeFetchError,
  mapOutputFilesToRunResult,
  mergeStoryResultIntoBulkHierarchy,
  buildGenerationItemForStoryKey,
  type GenerationItem,
} from '@/lib/qaPipeline';
import { refinementTargetStoryKeys } from '@/lib/storyKeysEligible';
import { closeOrchestrationStream, openOrchestrationStatusStream } from '@/lib/orchestrationStream';
import { useOrchestrationStore } from '@/store/orchestrationStore';

/** Re-run orchestrate with `qa_generation_refinement` for target stories (Governance step). */
export async function runGovernanceRefinement(opts: {
  message: string;
  signal?: AbortSignal;
}): Promise<{ anySuccess: boolean }> {
  const note = (opts.message || '').trim();
  if (!note) {
    throw new Error('Add refinement instructions before regenerating.');
  }

  const {
    sessionId,
    jiraStories,
    storyTestUrls,
    apiBaseUrl,
    bulkHierarchy,
    primaryJiraIssueKey,
    setBulkHierarchy,
    setStats,
    setGenerateStatus,
  } = useOrchestrationStore.getState();

  const storyKeys = refinementTargetStoryKeys(
    bulkHierarchy,
    primaryJiraIssueKey,
    (jiraStories || []).map((s) => s.key).filter(Boolean)
  );
  if (!storyKeys.length) {
    throw new Error('No Jira stories to refine. Complete setup and generation first.');
  }

  const items = storyKeys.map((sk) =>
    buildGenerationItemForStoryKey(sk, jiraStories as GenerationItem[], storyTestUrls, apiBaseUrl)
  );
  const missing = items.find((it) => !(it.testing_url || '').trim());
  if (missing) {
    throw new Error(`API base URL / testing URL is required for story ${missing.jira_story_id}.`);
  }

  const parallel = items.length > 1;
  const initialSteps = buildPipelineStepsForUi(
    { agent_statuses: {}, orchestration_active: false },
    { holdLastStepForParallelBatch: parallel }
  );
  setGenerateStatus({
    message: `Regenerating ${items.length} stor${items.length === 1 ? 'y' : 'ies'} with governance notes…`,
    type: 'loading',
    orchestrationSteps: initialSteps,
  });

  openOrchestrationStatusStream(
    (steps) => {
      const prev = useOrchestrationStore.getState().generateStatus;
      if (!prev || prev.type !== 'loading') return;
      setGenerateStatus({ ...prev, orchestrationSteps: steps });
    },
    { holdLastStepForParallelBatch: parallel }
  );

  let hierarchy: unknown[] = Array.isArray(bulkHierarchy) ? [...bulkHierarchy] : [];

  try {
    const results = await Promise.all(
      items.map(async (item) => {
        const body: Record<string, unknown> = {
          request_id: newId(),
          task_id: newId(),
          thread_id: sessionId,
          session_id: sessionId,
          story_id: String(item.jira_story_id),
          api_base_url: item.testing_url,
          user_text: buildUserTextFromItem(item),
          qa_generation_refinement: note,
        };
        try {
          const orch = await jsonRequest<{
            output?: { files?: { path?: string; content?: string }[]; intent_plan?: unknown[] };
            context?: unknown;
          }>(apiUrl('/api/qa/orchestrate'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: opts.signal,
          });
          const files = Array.isArray(orch?.output?.files) ? orch.output.files : [];
          const qaReuseSummary = (orch as { output?: { qa_reuse_summary?: unknown } }).output?.qa_reuse_summary ?? null;
          const coverageAnalysis =
            (orch as { output?: { coverage_analysis?: unknown } }).output?.coverage_analysis ?? null;
          const mapped = mapOutputFilesToRunResult(item, files, { qaReuseSummary, coverageAnalysis });
          hierarchy = mergeStoryResultIntoBulkHierarchy(hierarchy, item, mapped.mappedStory);
          const ip = orch?.output?.intent_plan;
          if (Array.isArray(ip) && ip.length > 0) {
            useOrchestrationStore.getState().setIntentPlanForStory(String(item.jira_story_id), ip);
          }
          return { ok: true };
        } catch (e: unknown) {
          if ((e as { name?: string }).name === 'AbortError') throw e;
          const msg = humanizeFetchError(e instanceof Error ? e.message : String(e));
          hierarchy = mergeStoryResultIntoBulkHierarchy(hierarchy, item, {
            storyId: item.jira_story_id,
            status: 'failed',
            message: msg,
            features: [],
            test_count: 0,
          });
          return { ok: false };
        }
      })
    );

    setBulkHierarchy(hierarchy);
    const c = aggregateScenarioStepCountsFromHierarchy(hierarchy);
    setStats({
      features: String(c.featureBlocks),
      scenarios: String(c.scenarioCount),
      steps: String(c.stepCount),
    });

    const failed = results.filter((r) => !r.ok).length;
    const anySuccess = results.some((r) => r.ok);
    if (failed > 0) {
      setGenerateStatus({
        message: `${failed} of ${items.length} refinement run(s) failed.`,
        type: 'error',
        orchestrationSteps: null,
      });
    } else {
      setGenerateStatus({
        message: 'Regeneration complete.',
        type: 'success',
        orchestrationSteps: null,
      });
    }
    return { anySuccess };
  } finally {
    closeOrchestrationStream();
  }
}
