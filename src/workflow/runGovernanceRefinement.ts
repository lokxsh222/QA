import { apiUrl, jsonRequest, newId } from '@/apiBase';
import { putFeatureFile } from '@/api/features';
import { isWebAppApplicationType } from '@/lib/applicationType';
import { buildPipelineStepsForUi } from '@/lib/orchestrationProgress';
import {
  aggregateScenarioStepCountsFromHierarchy,
  buildUserTextFromItem,
  humanizeFetchError,
  mapOutputFilesToRunResult,
  mergeStoryResultIntoBulkHierarchy,
  buildGenerationItemForStoryKey,
  mergeRefinementScenariosIntoFeatureContent,
  primaryGeneratedFeatureContent,
  type GenerationItem,
} from '@/lib/qaPipeline';
import {
  formatRefinementScopeBlock,
  parseRefinementTargetTypes,
} from '@/lib/refinementTargetTypes';
import { refinementTargetStoryKeys } from '@/lib/storyKeysEligible';
import { closeOrchestrationStream, openOrchestrationStatusStream } from '@/lib/orchestrationStream';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { useWizardStore } from '@/store/wizardStore';

/** Re-run orchestrate with scoped `qa_generation_refinement` for target stories (Governance step). */
export async function runGovernanceRefinement(opts: {
  message: string;
  signal?: AbortSignal;
}): Promise<{ anySuccess: boolean }> {
  const note = (opts.message || '').trim();
  if (!note) {
    throw new Error('Add refinement instructions before regenerating.');
  }

  const targetTypes = parseRefinementTargetTypes(note);
  const scopedNote = formatRefinementScopeBlock(note, targetTypes, 'add_only');

  const {
    sessionId,
    jiraStories,
    storyTestUrls,
    apiBaseUrl,
    bulkHierarchy,
    primaryJiraIssueKey,
    intentPlansByStory,
    setBulkHierarchy,
    setStats,
    setGenerateStatus,
  } = useOrchestrationStore.getState();
  const useFrontendPoc = isWebAppApplicationType(
    useWizardStore.getState().executionSetup.applicationType
  );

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

  const parallel = !useFrontendPoc && items.length > 1;
  const initialSteps = buildPipelineStepsForUi(
    { agent_statuses: {}, orchestration_active: false },
    { holdLastStepForParallelBatch: parallel }
  );
  setGenerateStatus({
    message: `Regenerating ${items.length} stor${items.length === 1 ? 'y' : 'ies'} with governance notes…`,
    type: 'loading',
    orchestrationSteps: useFrontendPoc ? null : initialSteps,
  });

  if (!useFrontendPoc) {
    openOrchestrationStatusStream(
      (steps) => {
        const prev = useOrchestrationStore.getState().generateStatus;
        if (!prev || prev.type !== 'loading') return;
        setGenerateStatus({ ...prev, orchestrationSteps: steps });
      },
      { holdLastStepForParallelBatch: parallel }
    );
  }

  let hierarchy: unknown[] = Array.isArray(bulkHierarchy) ? [...bulkHierarchy] : [];

  try {
    const refineOne = async (item: GenerationItem): Promise<{ ok: boolean }> => {
      try {
        if (useFrontendPoc) {
          const storyId = String(item.jira_story_id);
          const priorContent = primaryGeneratedFeatureContent(hierarchy, storyId);
          const jiraMarkdown = `${buildUserTextFromItem(item)}\n\n${scopedNote}\n`;
          const poc = await jsonRequest<{
            files?: { path?: string; content?: string }[];
          }>(apiUrl('/api/qa/frontend-poc/generate'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jira_markdown: jiraMarkdown,
              frontend_base_url: item.testing_url,
              run_snapshot: true,
            }),
            signal: opts.signal,
          });
          const files = Array.isArray(poc?.files) ? poc.files : [];
          const mergedFiles: { path?: string; content?: string }[] = [];
          for (const fileEntry of files) {
            let content = fileEntry?.content || '';
            if (!content.trim()) continue;
            if (priorContent?.trim()) {
              content = mergeRefinementScenariosIntoFeatureContent(
                priorContent,
                content,
                targetTypes
              );
            }
            const fileName =
              (fileEntry?.path && fileEntry.path.split('/').pop()) || 'generated.feature';
            try {
              await putFeatureFile({
                session_id: sessionId,
                story_id: storyId,
                file_name: fileName,
                content,
                jira_key: item.key ?? undefined,
              });
            } catch (persistErr) {
              console.warn('Failed to persist refined frontend POC feature file', persistErr);
            }
            mergedFiles.push({
              path: fileEntry?.path || fileName,
              content,
            });
          }
          const mapped = mapOutputFilesToRunResult(item, mergedFiles, {});
          if (mapped.scCount === 0) {
            throw new Error(
              'Frontend POC returned no scenarios after refinement. Check FRONTEND_POC_URL and Azure OpenAI on the BFF.'
            );
          }
          hierarchy = mergeStoryResultIntoBulkHierarchy(hierarchy, item, mapped.mappedStory);
        } else {
          const prior = intentPlansByStory[String(item.jira_story_id)];
          const body: Record<string, unknown> = {
            request_id: newId(),
            task_id: newId(),
            thread_id: sessionId,
            session_id: sessionId,
            story_id: String(item.jira_story_id),
            api_base_url: item.testing_url,
            user_text: buildUserTextFromItem(item),
            qa_generation_refinement: scopedNote,
          };
          if (targetTypes?.length) {
            body.qa_refinement_target_types = targetTypes;
          }
          if (Array.isArray(prior) && prior.length > 0) {
            body.qa_accumulate_intents = true;
            body.prior_intent_plan = prior;
          }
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
          if (mapped.scCount === 0) {
            throw new Error('Refinement returned no scenarios. Confirm the story has a prior intent plan and the API base URL is valid.');
          }
          hierarchy = mergeStoryResultIntoBulkHierarchy(hierarchy, item, mapped.mappedStory);
          const ip = orch?.output?.intent_plan;
          if (Array.isArray(ip) && ip.length > 0) {
            useOrchestrationStore.getState().setIntentPlanForStory(String(item.jira_story_id), ip);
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

    const results = useFrontendPoc ? [] : await Promise.all(items.map((item) => refineOne(item)));
    if (useFrontendPoc) {
      for (const item of items) {
        results.push(await refineOne(item));
      }
    }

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
    if (!useFrontendPoc) {
      closeOrchestrationStream();
    }
  }
}
