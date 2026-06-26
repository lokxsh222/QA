import { apiUrl, jsonRequest, newId } from '@/apiBase';
import { putFeatureFile } from '@/api/features';
import type { JiraStoryRow } from '@/api/jiraBrowse';
import { isWebAppApplicationType } from '@/lib/applicationType';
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

async function generateStoryViaFrontendPoc(
  item: GenerationItem,
  signal?: AbortSignal
): Promise<{ files: { path?: string; content?: string }[] }> {
  const poc = await jsonRequest<{
    files?: { path?: string; content?: string }[];
  }>(apiUrl('/api/qa/frontend-poc/generate'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jira_markdown: buildUserTextFromItem(item),
      frontend_base_url: item.testing_url,
      run_snapshot: true,
    }),
    signal,
  });
  const files = Array.isArray(poc?.files) ? poc.files : [];
  return { files };
}

async function generateStoryViaOrchestrate(
  item: GenerationItem,
  sessionId: string,
  signal?: AbortSignal
): Promise<{
  files: { path?: string; content?: string }[];
  qaReuseSummary: unknown;
  coverageAnalysis: unknown;
  intentPlan: unknown[] | null;
}> {
  const body = {
    request_id: newId(),
    task_id: newId(),
    thread_id: sessionId,
    session_id: sessionId,
    story_id: String(item.jira_story_id),
    api_base_url: item.testing_url,
    user_text: buildUserTextFromItem(item),
  };
  const orch = await jsonRequest<{
    output?: {
      files?: { path?: string; content?: string }[];
      intent_plan?: unknown[];
      qa_reuse_summary?: unknown;
      coverage_analysis?: unknown;
    };
    context?: unknown;
  }>(apiUrl('/api/qa/orchestrate'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const files = Array.isArray(orch?.output?.files) ? orch.output.files : [];
  const qaReuseSummary = orch?.output?.qa_reuse_summary ?? null;
  const coverageAnalysis = orch?.output?.coverage_analysis ?? null;
  const ip = orch?.output?.intent_plan;
  const intentPlan = Array.isArray(ip) && ip.length > 0 ? ip : null;
  return { files, qaReuseSummary, coverageAnalysis, intentPlan };
}

export async function runParallelStoryOrchestration(opts: {
  sessionId: string;
  stories: JiraStoryRow[];
  storyTestUrls: Record<string, string>;
  apiBaseUrl: string;
  applicationType?: string;
  signal?: AbortSignal;
}): Promise<{ hierarchy: unknown[]; stats: { features: string; scenarios: string; steps: string } }> {
  const { sessionId, stories, storyTestUrls, apiBaseUrl, applicationType = 'Web App', signal } = opts;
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

  const useFrontendPoc = isWebAppApplicationType(applicationType);
  const parallel = !useFrontendPoc && stories.length > 1;

  if (useFrontendPoc) {
    useOrchestrationStore.getState().setGenerateStatus({
      message: `Generating Playwright UI test cases for ${stories.length} user stor${stories.length === 1 ? 'y' : 'ies'}…`,
      type: 'loading',
      orchestrationSteps: null,
    });
  } else {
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
  }

  let hierarchy: unknown[] = [];

  try {
    const runOne = async (story: JiraStoryRow): Promise<{ ok: boolean }> => {
      const item = storyToGenerationItem(story, storyTestUrls, apiBaseUrl);
      try {
        if (useFrontendPoc) {
          const { files } = await generateStoryViaFrontendPoc(item, signal);
          for (const fileEntry of files) {
            const content = fileEntry?.content || '';
            if (!content.trim()) continue;
            const fileName =
              (fileEntry?.path && fileEntry.path.split('/').pop()) || 'generated.feature';
            try {
              await putFeatureFile({
                session_id: sessionId,
                story_id: String(item.jira_story_id),
                file_name: fileName,
                content,
                jira_key: item.key ?? undefined,
              });
            } catch (persistErr) {
              console.warn('Failed to persist frontend POC feature file', persistErr);
            }
          }
          const mapped = mapOutputFilesToRunResult(item, files, {});
          if (mapped.scCount === 0) {
            throw new Error(
              'Frontend POC returned no scenarios. Confirm FRONTEND_POC_URL on the BFF and Azure OpenAI credentials for QA-Agent-Frontend-Testing.'
            );
          }
          hierarchy = mergeStoryResultIntoBulkHierarchy(hierarchy, item, mapped.mappedStory);
        } else {
          const { files, qaReuseSummary, coverageAnalysis, intentPlan } = await generateStoryViaOrchestrate(
            item,
            sessionId,
            signal
          );
          const mapped = mapOutputFilesToRunResult(item, files, { qaReuseSummary, coverageAnalysis });
          if (mapped.scCount === 0) {
            throw new Error(
              'Orchestration returned no feature files. For UI stories set Application type to Web App on step 1; for API backends use an OpenAPI base URL.'
            );
          }
          hierarchy = mergeStoryResultIntoBulkHierarchy(hierarchy, item, mapped.mappedStory);
          if (intentPlan) {
            useOrchestrationStore.getState().setIntentPlanForStory(String(item.jira_story_id), intentPlan);
          }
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
    };

    const results = useFrontendPoc
      ? []
      : await Promise.all(stories.map((story) => runOne(story)));

    if (useFrontendPoc) {
      for (const story of stories) {
        results.push(await runOne(story));
      }
    }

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
    } else if (c.scenarioCount === 0) {
      useOrchestrationStore.getState().setGenerateStatus({
        message: useFrontendPoc
          ? 'No scenarios were generated. Check FRONTEND_POC_URL and Azure OpenAI on the BFF.'
          : 'No scenarios were generated. Use Web App application type for UI stories.',
        type: 'error',
        orchestrationSteps: null,
      });
    } else {
      useOrchestrationStore.getState().setGenerateStatus({
        message: useFrontendPoc ? 'UI test generation complete!' : 'Generation complete!',
        type: 'success',
        orchestrationSteps: null,
      });
    }

    return { hierarchy, stats };
  } finally {
    if (!useFrontendPoc) {
      closeOrchestrationStream();
    }
  }
}
