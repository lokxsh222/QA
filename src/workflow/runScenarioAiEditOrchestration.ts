import { apiUrl, jsonRequest, newId } from '@/apiBase';
import { serializeStepsToGherkin } from '@/lib/gherkin';
import { buildPipelineStepsForUi } from '@/lib/orchestrationProgress';
import {
  aggregateScenarioStepCountsFromHierarchy,
  buildGenerationItemForStoryKey,
  buildUserTextFromItem,
  getMappedParsedFeaturesForFile,
  humanizeFetchError,
  mapOutputFilesToRunResult,
  mergeStoryResultIntoBulkHierarchy,
  type GenerationItem,
  type ScenarioFileRef,
} from '@/lib/qaPipeline';
import { closeOrchestrationStream, openOrchestrationStatusStream } from '@/lib/orchestrationStream';
import { useOrchestrationStore } from '@/store/orchestrationStore';

/** Build TARGET_SCENARIO_GHERKIN for TCG (steps + docstrings), from parsed hierarchy. */
export function scenarioGherkinForAiEdit(hierarchy: unknown[], ref: ScenarioFileRef): string {
  const slice = getMappedParsedFeaturesForFile(hierarchy, ref.storyId, ref.fileName);
  if (!slice?.length) return '';
  const pf = slice[ref.featureIndex];
  const sc = pf?.scenarios?.[ref.scenarioIndex];
  if (!sc) return '';
  return serializeStepsToGherkin(sc.steps || []);
}

/**
 * Execute Workflow: per-scenario AI Edit via full orchestrate (TCG + feature creation + coverage).
 */
export async function runScenarioAiEditOrchestration(opts: {
  storyKey: string;
  scenarioName: string;
  scenarioRef: ScenarioFileRef;
  additionalPrompt: string;
  signal?: AbortSignal;
}): Promise<void> {
  const { storyKey, scenarioName, scenarioRef, additionalPrompt, signal } = opts;
  const note = additionalPrompt.trim();
  if (!note) {
    throw new Error('Enter instructions for the AI.');
  }

  const {
    sessionId,
    jiraStories,
    storyTestUrls,
    apiBaseUrl,
    bulkHierarchy,
    intentPlansByStory,
    setBulkHierarchy,
    setStats,
    setGenerateStatus,
    setIntentPlanForStory,
  } = useOrchestrationStore.getState();

  const prior = intentPlansByStory[String(storyKey)];
  if (!Array.isArray(prior) || prior.length === 0) {
    throw new Error(
      'No intent plan for this story. Run Generate Tests once so AI Edit can anchor on prior intents.'
    );
  }

  const sn = String(scenarioName || '').trim();
  const nameMatch = prior.some(
    (p) => typeof p === 'object' && p !== null && String((p as { name?: string }).name || '').trim() === sn
  );
  if (!nameMatch) {
    throw new Error(
      `No intent named "${sn}" in the saved plan. Scenario titles must match intent names after generation.`
    );
  }

  const item = buildGenerationItemForStoryKey(
    storyKey,
    jiraStories as unknown as GenerationItem[],
    storyTestUrls,
    apiBaseUrl
  );
  if (!(item.testing_url || '').trim()) {
    throw new Error(`Testing URL is required for story ${storyKey}. Configure the API base URL.`);
  }

  const hierarchy = Array.isArray(bulkHierarchy) ? bulkHierarchy : [];
  const scenarioGherkin = scenarioGherkinForAiEdit(hierarchy, scenarioRef).trim();
  if (!scenarioGherkin) {
    throw new Error('Could not read scenario steps for AI Edit. Try re-running generation.');
  }

  const initialSteps = buildPipelineStepsForUi(
    { agent_statuses: {}, orchestration_active: false },
    { holdLastStepForParallelBatch: false }
  );
  setGenerateStatus({
    message: `AI Edit: ${sn}…`,
    type: 'loading',
    orchestrationSteps: initialSteps,
  });
  openOrchestrationStatusStream((steps) => {
    const prev = useOrchestrationStore.getState().generateStatus;
    if (!prev || prev.type !== 'loading') return;
    setGenerateStatus({ ...prev, orchestrationSteps: steps });
  });

  try {
    const body = {
      request_id: newId(),
      task_id: newId(),
      thread_id: sessionId,
      session_id: sessionId,
      story_id: String(item.jira_story_id),
      api_base_url: item.testing_url,
      user_text: buildUserTextFromItem(item),
      qa_generation_refinement: note,
      prior_intent_plan: prior,
      qa_scenario_ai_edit: {
        scenario_name: sn,
        scenario_gherkin: scenarioGherkin,
        feature_file: scenarioRef.fileName,
      },
    };

    const orch = await jsonRequest<{
      output?: { files?: { path?: string; content?: string }[]; intent_plan?: unknown[] };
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
    const r = mapOutputFilesToRunResult(item, files, { qaReuseSummary, coverageAnalysis });

    const ip = orch?.output?.intent_plan;
    if (Array.isArray(ip) && ip.length > 0) {
      setIntentPlanForStory(String(item.jira_story_id), ip);
    }

    const prevH = useOrchestrationStore.getState().bulkHierarchy;
    const nextHierarchy = mergeStoryResultIntoBulkHierarchy(
      Array.isArray(prevH) ? prevH : [],
      item,
      r.mappedStory
    );
    setBulkHierarchy(nextHierarchy);
    const c = aggregateScenarioStepCountsFromHierarchy(nextHierarchy);
    setStats({
      features: String(c.featureBlocks),
      scenarios: String(c.scenarioCount),
      steps: String(c.stepCount),
    });

    setGenerateStatus({ message: 'AI Edit complete.', type: 'success', orchestrationSteps: null });
  } catch (e: unknown) {
    if ((e as { name?: string }).name === 'AbortError') throw e;
    setGenerateStatus({
      message: humanizeFetchError(e instanceof Error ? e.message : String(e)),
      type: 'error',
      orchestrationSteps: null,
    });
    throw e;
  } finally {
    closeOrchestrationStream();
  }
}
