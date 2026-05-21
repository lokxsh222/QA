import { apiUrl, jsonRequest, newId } from '@/apiBase';
import type { JiraStoryRow } from '@/api/jiraBrowse';
import {
  aggregateScenarioStepCountsFromHierarchy,
  buildUserTextFromItem,
  humanizeFetchError,
  mapOutputFilesToRunResult,
  mergeStoryResultIntoBulkHierarchy,
  type GenerationItem,
} from '@/lib/qaPipeline';
import { buildPipelineStepsForUi } from '@/lib/orchestrationProgress';
import { closeOrchestrationStream, openOrchestrationStatusStream } from '@/lib/orchestrationStream';
import { useOrchestrationStore } from '@/store/orchestrationStore';

function storyToGenerationItem(
  story: JiraStoryRow,
  storyTestUrls: Record<string, string>,
  apiBaseUrl: string
): GenerationItem {
  const key = story.key;
  const resolved = (storyTestUrls[key] || apiBaseUrl || '').trim();
  return {
    jira_story_id: key,
    jira_internal_id: story.id ?? null,
    key,
    id: story.id ?? null,
    summary: story.summary ?? null,
    description: story.description ?? null,
    epic_id: story.epic_key ?? null,
    epic_key: story.epic_key ?? null,
    status: story.status ?? null,
    priority: story.priority ?? null,
    labels: story.labels || [],
    assignee: story.assignee ?? null,
    reporter: story.reporter ?? null,
    created: story.created ?? null,
    updated: story.updated ?? null,
    issue_type: story.issue_type ?? null,
    acceptance_criteria: story.acceptance_criteria ?? null,
    testing_url: resolved,
  };
}

export async function runParallelStoryOrchestration(opts: {
  sessionId: string;
  stories: JiraStoryRow[];
  storyTestUrls: Record<string, string>;
  apiBaseUrl: string;
  signal?: AbortSignal;
}): Promise<{ hierarchy: unknown[]; stats: { features: string; scenarios: string; steps: string } }> {
  const { sessionId, stories, storyTestUrls, apiBaseUrl, signal } = opts;
  if (!stories.length) {
    return {
      hierarchy: [],
      stats: { features: '-', scenarios: '-', steps: '-' },
    };
  }

  const missing = stories.find((s) => !(storyTestUrls[s.key] || apiBaseUrl || '').trim());
  if (missing) {
    throw new Error(
      `SUT endpoint URL is required for story ${missing.key}. Enter an http(s) URL for each story on the Generated Test Cases setup step (or populate story testing URLs).`
    );
  }

  const parallel = stories.length > 1;
  const initialSteps = buildPipelineStepsForUi(
    { agent_statuses: {}, orchestration_active: false },
    { holdLastStepForParallelBatch: parallel }
  );
  useOrchestrationStore.getState().setGenerateStatus({
    message: `Generating test cases for ${stories.length} user stor${stories.length === 1 ? 'y' : 'ies'}…`,
    type: 'loading',
    orchestrationSteps: initialSteps,
  });

  openOrchestrationStatusStream(
    (steps) => {
      const prev = useOrchestrationStore.getState().generateStatus;
      if (!prev || prev.type !== 'loading') return;
      useOrchestrationStore.getState().setGenerateStatus({ ...prev, orchestrationSteps: steps });
    },
    { holdLastStepForParallelBatch: parallel }
  );

  let hierarchy: unknown[] = [];

  try {
    const results = await Promise.all(
      stories.map(async (story) => {
        const item = storyToGenerationItem(story, storyTestUrls, apiBaseUrl);
        const body = {
          request_id: newId(),
          task_id: newId(),
          thread_id: sessionId,
          session_id: sessionId,
          story_id: String(item.jira_story_id),
          api_base_url: item.testing_url,
          user_text: buildUserTextFromItem(item),
        };
        try {
          const orch = await jsonRequest<{
            output?: {
              files?: { path?: string; content?: string }[];
              intent_plan?: unknown[];
            };
            context?: unknown;
          }>(apiUrl('/api/qa/orchestrate'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal,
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

    const failed = results.filter((r) => !r.ok).length;
    const c = aggregateScenarioStepCountsFromHierarchy(hierarchy);
    const stats = {
      features: String(c.featureBlocks),
      scenarios: String(c.scenarioCount),
      steps: String(c.stepCount),
    };

    if (failed > 0) {
      useOrchestrationStore.getState().setGenerateStatus({
        message: `${failed} of ${stories.length} stor${stories.length === 1 ? 'y' : 'ies'} failed.`,
        type: 'error',
        orchestrationSteps: null,
      });
    } else {
      useOrchestrationStore.getState().setGenerateStatus({
        message: 'Generation complete!',
        type: 'success',
        orchestrationSteps: null,
      });
    }

    return { hierarchy, stats };
  } finally {
    closeOrchestrationStream();
  }
}
