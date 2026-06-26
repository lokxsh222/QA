import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  FileText,
  ListChecks,
  Loader2,
  Pencil,
  Sparkles,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { formatScenarioFragmentDisplay, loosenGluedGherkinDisplay, parseScenarioFragment } from '@/lib/gherkin';
import {
  getMappedParsedFeaturesForFile,
  parsedFeaturesForMappedFile,
  patchStoryFeatureFileInHierarchy,
  serializedContentAfterScenarioReplace,
  type ScenarioFileRef,
} from '@/lib/qaPipeline';
import { putFeatureFile } from '@/api/features';
import type { JiraStoryRow } from '@/api/jiraBrowse';
import { extractFirstHttpUrlFromJiraStory, userStoryDisplayFromJiraRow } from '@/lib/jiraRequirementAdapters';
import { governanceTargetStoryId } from '@/lib/storyKeysEligible';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { useWizardStore } from '@/store/wizardStore';
import { runParallelStoryOrchestration } from '@/workflow/runParallelOrchestration';
import { runScenarioAiEditOrchestration } from '@/workflow/runScenarioAiEditOrchestration';

const ACCENT_BTN =
  'bg-[#d4a574] text-[#1a1a1a] hover:bg-[#c49a6c] dark:bg-[#d4a574] dark:text-[#1a1a1a] font-semibold';

function looksLikeHttpUrl(s: string): boolean {
  try {
    const u = new URL(s.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

type ACClassification = 'positive' | 'negative' | 'edge';

interface GeneratedTC {
  id: string;
  title: string;
}

interface ACGenNode {
  uid: string;
  code: string;
  description: string;
  classification: ACClassification;
  /** Parsed Gherkin tags (`@smoke`, `@api`, …); empty means fall back to classification-only badge. */
  tags: string[];
  /** Steps in this scenario (legacy field name). */
  testCount: number;
  tests: GeneratedTC[];
  scenarioDisplayText: string;
  scenarioRef?: ScenarioFileRef;
}

interface StoryGenNode {
  uid: string;
  key: string;
  title: string;
  acCount: number;
  testCount: number;
  asA: string;
  iWant: string;
  soThat: string;
  /** Optional clarity notes after AI / manual edits */
  narrative?: string;
  acceptanceCriteria: ACGenNode[];
}

interface EpicGenNode {
  uid: string;
  key: string;
  title: string;
  storyCount: number;
  testCount: number;
  stories: StoryGenNode[];
}

function classificationLabel(c: ACClassification): string {
  if (c === 'edge') return 'Edge Case';
  return c === 'positive' ? 'Positive' : 'Negative';
}

function classificationBadgeVariant(c: ACClassification): 'tcPositive' | 'tcNegative' | 'tcEdge' {
  if (c === 'positive') return 'tcPositive';
  if (c === 'negative') return 'tcNegative';
  return 'tcEdge';
}

function normalizeScenarioTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    let t = String(x || '').trim();
    if (!t) continue;
    const bare = t.replace(/^@+/, '').replace(/\s+/g, '').toLowerCase();
    if (!bare) continue;
    t = `@${bare}`;
    if (seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

function classificationFromGherkinTags(tags: string[]): ACClassification {
  const names = tags.map((t) => t.replace(/^@/, '').toLowerCase());
  if (names.includes('negative')) return 'negative';
  if (names.includes('edge')) return 'edge';
  return 'positive';
}

function formatTagLabel(raw: string): string {
  const s = String(raw).replace(/^@/, '').trim().toLowerCase();
  if (!s) return raw;
  if (s === 'api') return 'API';
  if (s === 'ui') return 'UI';
  if (s === 'e2e') return 'E2E';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function tagBadgeVariant(tag: string): 'tcPositive' | 'tcNegative' | 'tcEdge' | 'secondary' {
  const n = tag.replace(/^@/, '').toLowerCase();
  if (n === 'positive') return 'tcPositive';
  if (n === 'negative') return 'tcNegative';
  if (n === 'wip' || n === 'skip' || n === 'edge') return 'tcEdge';
  return 'secondary';
}

function bulkHierarchyToEpicGenNodes(hierarchy: unknown[]): EpicGenNode[] {
  if (!Array.isArray(hierarchy) || hierarchy.length === 0) return [];
  return hierarchy.map((epicRaw, ei) => {
    const epic = epicRaw as { epicId?: string; stories?: Record<string, unknown>[] };
    const storiesRaw = Array.isArray(epic.stories) ? epic.stories : [];
    const stories: StoryGenNode[] = storiesRaw.map((storyRaw, si) => {
      const story = storyRaw as {
        storyId?: string;
        status?: string;
        message?: string;
        features?: {
          fileName?: string;
          content?: string;
          parsedFeatures?: {
            name: string;
            scenarios: { name: string; tags?: string[]; steps: { text: string }[] }[];
          }[];
        }[];
      };
      const sid = String(story.storyId || `story-${si}`);
      const acnodes: ACGenNode[] = [];
      let tcount = 0;
      for (const mf of story.features || []) {
        const fileName = String((mf as { fileName?: string }).fileName || 'feature.feature').trim();
        const pfs = parsedFeaturesForMappedFile(mf as { content?: string; parsedFeatures?: import('@/lib/gherkin').GherkinFeature[] });
        for (let featureIndex = 0; featureIndex < pfs.length; featureIndex++) {
          const pf = pfs[featureIndex];
          const scenarios = pf.scenarios || [];
          for (let scenarioIndex = 0; scenarioIndex < scenarios.length; scenarioIndex++) {
            const sc = scenarios[scenarioIndex];
            const acUid = `${sid}-${acnodes.length}`;
            const steps = sc.steps || [];
            const tests: GeneratedTC[] = steps.map((st, ti) => ({
              id: `${sid}-T-${acnodes.length}-${ti}`,
              title: st.text,
            }));
            const tagList = normalizeScenarioTags(sc.tags);
            const scenarioDisplayText = formatScenarioFragmentDisplay(sc);
            acnodes.push({
              uid: acUid,
              code: `AC-${String(acnodes.length + 1).padStart(2, '0')}`,
              description: sc.name,
              classification: classificationFromGherkinTags(tagList),
              tags: tagList,
              testCount: tests.length,
              tests,
              scenarioDisplayText,
              scenarioRef: {
                storyId: sid,
                fileName,
                featureIndex,
                scenarioIndex,
              },
            });
            tcount += tests.length;
          }
        }
      }
      if (acnodes.length === 0) {
        acnodes.push({
          uid: `${sid}-ac0`,
          code: 'AC-01',
          description:
            story.status === 'failed' ? String(story.message || 'Generation failed') : 'No scenarios parsed yet',
          classification: 'negative',
          tags: [],
          testCount: 0,
          tests: [],
          scenarioDisplayText: '',
        });
      }
      return {
        uid: sid,
        key: sid,
        title: sid,
        acCount: acnodes.length,
        testCount: tcount,
        asA: 'user',
        iWant: sid,
        soThat: 'Tests are generated from BDD output',
        acceptanceCriteria: acnodes,
      };
    });
    const epicKey = String(epic.epicId || `E-${ei}`);
    const epicUid = `e-gen-${ei}`;
    const testCount = stories.reduce((a, s) => a + s.testCount, 0);
    return {
      uid: epicUid,
      key: epicKey,
      title: epicKey === 'UNASSIGNED' ? 'Generated output' : `Epic ${epicKey}`,
      storyCount: stories.length,
      testCount,
      stories,
    };
  });
}

/** Overlay user-story narrative (and parsed triple fields on nodes) from Jira rows matched by story key. */
function mergeJiraUserStoryIntoEpicNodes(epics: EpicGenNode[], jiraRows: JiraStoryRow[]): EpicGenNode[] {
  const byKey = new Map(jiraRows.map((s) => [s.key, s]));
  return epics.map((e) => ({
    ...e,
    stories: e.stories.map((story) => {
      const row = byKey.get(story.key);
      if (!row) return story;
      const d = userStoryDisplayFromJiraRow(row);
      return {
        ...story,
        title: d.title,
        asA: d.asA,
        iWant: d.iWant,
        soThat: d.soThat,
        ...(d.narrative !== undefined ? { narrative: d.narrative } : {}),
      };
    }),
  }));
}

function enrichAcceptanceCriterionWithIntentTags(ac: ACGenNode, intentTags: string[]): ACGenNode {
  const merged = normalizeScenarioTags([...ac.tags, ...intentTags]);
  const prevKey = JSON.stringify(ac.tags.map((x) => x.replace(/^@+/, '').toLowerCase()));
  const nextKey = JSON.stringify(merged.map((x) => x.replace(/^@+/, '').toLowerCase()));
  if (prevKey === nextKey) return ac;
  const classified = classificationFromGherkinTags(merged);
  const base: ACGenNode = { ...ac, tags: merged, classification: classified };
  const parsed = parseScenarioFragment(ac.scenarioDisplayText.trim() || '');
  if (parsed.ok) {
    return {
      ...base,
      scenarioDisplayText: formatScenarioFragmentDisplay({
        ...parsed.scenario,
        tags: merged.length ? merged : undefined,
        name: parsed.scenario.name.trim() ? parsed.scenario.name : ac.description,
      }),
    };
  }
  return base;
}

/** Merge `intent_plan[].tags` (per scenario name) with parsed Gherkin tags so badges match TCG output. */
function mergeIntentPlanTagsIntoEpicNodes(
  epics: EpicGenNode[],
  intentPlansByStory: Record<string, unknown[]>
): EpicGenNode[] {
  const plans = intentPlansByStory || {};
  return epics.map((e) => ({
    ...e,
    stories: e.stories.map((story) => {
      const plan = plans[String(story.key)];
      if (!Array.isArray(plan) || plan.length === 0) return story;
      const intentByScenario = new Map<string, string[]>();
      for (const item of plan) {
        if (typeof item !== 'object' || item === null) continue;
        const name = String((item as { name?: string }).name || '').trim();
        if (!name) continue;
        const it = normalizeScenarioTags((item as { tags?: unknown }).tags);
        if (it.length) intentByScenario.set(name.toLowerCase(), it);
      }
      if (intentByScenario.size === 0) return story;
      return {
        ...story,
        acceptanceCriteria: story.acceptanceCriteria.map((ac) => {
          const it = intentByScenario.get(ac.description.trim().toLowerCase());
          if (!it?.length) return ac;
          return enrichAcceptanceCriterionWithIntentTags(ac, it);
        }),
      };
    }),
  }));
}

function ACScenarioCard({
  ac,
  onAiEdit,
  onManualEdit,
}: {
  ac: ACGenNode;
  onAiEdit: () => void;
  onManualEdit: () => void;
}) {
  const bv = classificationBadgeVariant(ac.classification);
  const canPersist = Boolean(ac.scenarioRef);
  const labelSteps = `${ac.testCount} step${ac.testCount === 1 ? '' : 's'}`;
  const showGherkinTags = Array.isArray(ac.tags) && ac.tags.length > 0;

  return (
    <div className="rounded-xl bg-card/80 shadow-sm overflow-visible space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2 gap-y-2">
        <span className="font-mono text-xs font-semibold text-[#d4a574] shrink-0">{ac.code}</span>
        <span className="text-sm text-foreground flex-1 min-w-[160px] leading-snug">{ac.description}</span>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0 max-w-[min(100%,28rem)] justify-end sm:justify-start">
          {showGherkinTags ? (
            ac.tags.map((tg) => (
              <Badge key={tg} variant={tagBadgeVariant(tg)} className="normal-case text-[11px] px-2 py-0">
                {formatTagLabel(tg)}
              </Badge>
            ))
          ) : (
            <Badge variant={bv} className="shrink-0 normal-case">
              {classificationLabel(ac.classification)}
            </Badge>
          )}
        </div>
        <span className="text-xs text-muted-foreground tabular-nums shrink-0">{labelSteps}</span>
        <div className="flex shrink-0 flex-wrap items-center gap-2 ml-auto">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1 border-border/80 text-xs whitespace-nowrap"
            disabled={!canPersist}
            onClick={(e) => {
              e.stopPropagation();
              onAiEdit();
            }}
          >
            <Sparkles className="h-3.5 w-3.5 text-[#d4a574]" aria-hidden />
            AI edit
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1 border-border/80 text-xs whitespace-nowrap"
            disabled={!canPersist}
            onClick={(e) => {
              e.stopPropagation();
              onManualEdit();
            }}
          >
            <Pencil className="h-3.5 w-3.5 text-foreground/70" aria-hidden />
            Edit
          </Button>
        </div>
      </div>

      <div className="rounded-lg bg-muted/25 dark:bg-muted/15 px-4 py-3.5 overflow-x-auto">
        {canPersist && ac.scenarioDisplayText ? (
          <pre className="text-sm font-mono text-foreground leading-7 whitespace-pre-wrap break-words m-0 tracking-tight">
            {loosenGluedGherkinDisplay(ac.scenarioDisplayText)}
          </pre>
        ) : (
          <p className="text-sm text-muted-foreground m-0 leading-relaxed">
            No scenario parsed for this acceptance criterion yet. Edit is unavailable until generation succeeds.
          </p>
        )}
      </div>
    </div>
  );
}

function toggleSet(setter: Dispatch<SetStateAction<Set<string>>>, id: string, open: boolean) {
  setter((prev) => {
    const next = new Set(prev);
    if (open) next.add(id);
    else next.delete(id);
    return next;
  });
}

export function GenerateTestCasesStep({
  onBack,
  onRunGovernance,
}: {
  onBack: () => void;
  onRunGovernance: () => void;
}) {
  const bulkHierarchy = useOrchestrationStore((s) => s.bulkHierarchy);
  const generateStatus = useOrchestrationStore((s) => s.generateStatus);
  const jiraStories = useOrchestrationStore((s) => s.jiraStories);
  const sessionId = useOrchestrationStore((s) => s.sessionId);
  const setStoryTestUrls = useOrchestrationStore((s) => s.setStoryTestUrls);
  const setBulkHierarchy = useOrchestrationStore((s) => s.setBulkHierarchy);
  const setStats = useOrchestrationStore((s) => s.setStats);
  const setGenerateStatus = useOrchestrationStore((s) => s.setGenerateStatus);
  const setPrimaryJiraIssueKey = useOrchestrationStore((s) => s.setPrimaryJiraIssueKey);
  const intentPlansByStory = useOrchestrationStore((s) => s.intentPlansByStory);

  const pendingRevealGenerateTestTree = useWizardStore((s) => s.pendingRevealGenerateTestTree);
  const setPendingRevealGenerateTestTree = useWizardStore((s) => s.setPendingRevealGenerateTestTree);
  const applicationType = useWizardStore((s) => s.executionSetup.applicationType);

  const displayEpics = useMemo(
    () =>
      mergeIntentPlanTagsIntoEpicNodes(
        mergeJiraUserStoryIntoEpicNodes(bulkHierarchyToEpicGenNodes(bulkHierarchy), jiraStories),
        intentPlansByStory
      ),
    [bulkHierarchy, jiraStories, intentPlansByStory]
  );
  const treeEpics = displayEpics;

  const [inSetup, setInSetup] = useState(() => useOrchestrationStore.getState().bulkHierarchy.length === 0);
  /** Per-issue SUT base URL drafts for setup; seeded from store / Jira prose when the story becomes selected */
  const [storySutDraftByKey, setStorySutDraftByKey] = useState<Record<string, string>>({});
  const [selectedStoryKeys, setSelectedStoryKeys] = useState<Set<string>>(() => new Set());
  const [setupError, setSetupError] = useState<string | null>(null);

  useEffect(() => {
    const valid = new Set(jiraStories.map((s) => s.key));
    setSelectedStoryKeys((prev) => {
      let dropped = false;
      const next = new Set<string>();
      for (const k of prev) {
        if (valid.has(k)) next.add(k);
        else dropped = true;
      }
      if (!dropped && next.size === prev.size) return prev;
      return next;
    });
  }, [jiraStories]);

  useEffect(() => {
    const byKey = new Map(jiraStories.map((row) => [row.key, row]));
    const persisted = useOrchestrationStore.getState().storyTestUrls;
    setStorySutDraftByKey((prev) => {
      const next = { ...prev };
      for (const key of selectedStoryKeys) {
        if (key in next) continue;
        const row = byKey.get(key);
        const fromStore = persisted[key]?.trim() || '';
        const fromStory = row ? extractFirstHttpUrlFromJiraStory(row) : null;
        next[key] = fromStore || fromStory || '';
      }
      return next;
    });
  }, [selectedStoryKeys, jiraStories]);

  const selectedStoriesOrdered = useMemo(() => jiraStories.filter((s) => selectedStoryKeys.has(s.key)), [jiraStories, selectedStoryKeys]);

  const genAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      genAbortRef.current?.abort();
    };
  }, []);

  const pipelineStats = useMemo(() => {
    let userStories = 0;
    let acceptanceCriteria = 0;
    let testCases = 0;
    for (const e of treeEpics) {
      userStories += e.stories.length;
      for (const s of e.stories) {
        acceptanceCriteria += s.acceptanceCriteria.length;
        for (const ac of s.acceptanceCriteria) testCases += ac.tests.length;
      }
    }
    return { userStories, acceptanceCriteria, testCases };
  }, [treeEpics]);

  const showResultsPanel = displayEpics.length > 0 || jiraStories.length === 0;
  const isGenerating = generateStatus?.type === 'loading';
  const governanceStoryId = useMemo(() => governanceTargetStoryId(bulkHierarchy), [bulkHierarchy]);
  const canRunGovernance = Boolean(governanceStoryId) && !isGenerating;
  const governanceButtonTitle = isGenerating
    ? 'Wait for the current operation to finish.'
    : !governanceStoryId
      ? 'Generate test cases first so a story with feature output is available.'
      : undefined;

  const [openEpics, setOpenEpics] = useState<Set<string>>(() => new Set());
  const [openStories, setOpenStories] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!pendingRevealGenerateTestTree) return;
    if (displayEpics.length === 0) {
      setPendingRevealGenerateTestTree(false);
      return;
    }
    setOpenEpics(new Set(displayEpics.map((e) => e.uid)));
    setOpenStories(new Set(displayEpics.flatMap((e) => e.stories.map((s) => s.uid))));
    setPendingRevealGenerateTestTree(false);
  }, [pendingRevealGenerateTestTree, displayEpics, setPendingRevealGenerateTestTree]);

  const [scenarioManualUid, setScenarioManualUid] = useState<string | null>(null);
  const [scenarioManualDraft, setScenarioManualDraft] = useState('');
  const [scenarioManualError, setScenarioManualError] = useState<string | null>(null);
  const [scenarioManualSaving, setScenarioManualSaving] = useState(false);

  const [scenarioAiUid, setScenarioAiUid] = useState<string | null>(null);
  const [scenarioAiFeedback, setScenarioAiFeedback] = useState('');
  const [scenarioAiBusy, setScenarioAiBusy] = useState(false);
  const [scenarioAiError, setScenarioAiError] = useState<string | null>(null);

  const findAcNode = useCallback(
    (uid: string): ACGenNode | null => {
      for (const epic of treeEpics) {
        for (const s of epic.stories) {
          const hit = s.acceptanceCriteria.find((x) => x.uid === uid);
          if (hit) return hit;
        }
      }
      return null;
    },
    [treeEpics]
  );

  const persistScenarioFragmentToWorkspace = useCallback(
    async (ac: ACGenNode, fragmentText: string) => {
      const ref = ac.scenarioRef;
      if (!ref) throw new Error('Nothing to persist for this criterion.');
      const parsed = parseScenarioFragment(fragmentText);
      if (!parsed.ok) throw new Error(parsed.message);
      const hier = useOrchestrationStore.getState().bulkHierarchy;
      const slice = getMappedParsedFeaturesForFile(hier, ref.storyId, ref.fileName);
      if (!slice?.length) throw new Error('Cannot find mapped feature file. Run generation again.');
      const newContent = serializedContentAfterScenarioReplace(
        slice,
        ref.featureIndex,
        ref.scenarioIndex,
        parsed.scenario
      );
      const res = await putFeatureFile({
        session_id: sessionId,
        story_id: ref.storyId,
        file_name: ref.fileName,
        content: newContent,
        jira_key: ref.storyId.trim() || undefined,
      });
      const final =
        typeof res.content === 'string' && res.content.length > 0 ? res.content : newContent;
      const hierAfter = useOrchestrationStore.getState().bulkHierarchy;
      setBulkHierarchy(patchStoryFeatureFileInHierarchy(hierAfter, ref.storyId, ref.fileName, final));
    },
    [sessionId, setBulkHierarchy]
  );

  const onEpicOpen = useCallback((id: string, open: boolean) => {
    toggleSet(setOpenEpics, id, open);
  }, []);

  const onStoryOpen = useCallback((id: string, open: boolean) => {
    toggleSet(setOpenStories, id, open);
  }, []);

  const handleReturnToSetup = useCallback(() => {
    genAbortRef.current?.abort();
    genAbortRef.current = null;
    setBulkHierarchy([]);
    setGenerateStatus(null);
    setInSetup(true);
    setSetupError(null);
    setStorySutDraftByKey({});
    setSelectedStoryKeys(new Set());
    setScenarioManualUid(null);
    setScenarioAiUid(null);
  }, [setBulkHierarchy, setGenerateStatus]);

  const handleGenerate = useCallback(async () => {
    setSetupError(null);
    if (selectedStoryKeys.size === 0) {
      setSetupError('Select at least one user story from the list.');
      return;
    }
    const stories = jiraStories.filter((s) => selectedStoryKeys.has(s.key));
    if (stories.length === 0) {
      setSetupError('Selected stories were not found. Refresh Jira stories from step 1 if needed.');
      return;
    }

    for (const s of stories) {
      const urlTrim = (storySutDraftByKey[s.key] || '').trim();
      if (!urlTrim) {
        setSetupError(`Enter the SUT endpoint URL for ${s.key}.`);
        return;
      }
      if (!looksLikeHttpUrl(urlTrim)) {
        setSetupError(`URL for ${s.key} must start with http:// or https:// and be valid.`);
        return;
      }
    }

    const mergedUrls: Record<string, string> = { ...useOrchestrationStore.getState().storyTestUrls };
    for (const s of stories) {
      mergedUrls[s.key] = (storySutDraftByKey[s.key] || '').trim();
    }
    setStoryTestUrls(mergedUrls);

    genAbortRef.current?.abort();
    genAbortRef.current = new AbortController();
    const signal = genAbortRef.current.signal;

    try {
      const { hierarchy, stats } = await runParallelStoryOrchestration({
        sessionId,
        stories,
        storyTestUrls: mergedUrls,
        apiBaseUrl: '',
        applicationType,
        signal,
      });
      setBulkHierarchy(hierarchy);
      setStats(stats);
      if (stories[0]?.key) {
        setPrimaryJiraIssueKey(stories[0].key);
      }
      const genStatus = useOrchestrationStore.getState().generateStatus;
      const nodes = mergeJiraUserStoryIntoEpicNodes(bulkHierarchyToEpicGenNodes(hierarchy), jiraStories);
      if (nodes.length > 0) {
        setOpenEpics(new Set(nodes.map((n) => n.uid)));
        setOpenStories(new Set(nodes.flatMap((n) => n.stories.map((s) => s.uid))));
      }
      if (genStatus?.type !== 'error' && Number(stats.scenarios) > 0) {
        setInSetup(false);
      } else if (genStatus?.type === 'error' && genStatus.message) {
        setSetupError(genStatus.message);
      }
    } catch (e: unknown) {
      if ((e as { name?: string }).name === 'AbortError') return;
      const msg = e instanceof Error ? e.message : String(e);
      setSetupError(msg);
    }
  }, [
    jiraStories,
    selectedStoryKeys,
    sessionId,
    storySutDraftByKey,
    applicationType,
    setBulkHierarchy,
    setPrimaryJiraIssueKey,
    setStats,
    setStoryTestUrls,
  ]);

  const openManualScenarioEdit = useCallback((acUid: string) => {
    const ac = findAcNode(acUid);
    if (!ac?.scenarioRef) return;
    setScenarioManualUid(acUid);
    setScenarioManualDraft(ac.scenarioDisplayText || '');
    setScenarioManualError(null);
  }, [findAcNode]);

  const openAiScenarioEdit = useCallback((acUid: string) => {
    const ac = findAcNode(acUid);
    if (!ac?.scenarioRef) return;
    setScenarioAiUid(acUid);
    setScenarioAiFeedback('');
    setScenarioAiError(null);
  }, [findAcNode]);

  const saveManualScenario = useCallback(async () => {
    if (!scenarioManualUid) return;
    const ac = findAcNode(scenarioManualUid);
    if (!ac?.scenarioRef) return;
    setScenarioManualSaving(true);
    setScenarioManualError(null);
    try {
      await persistScenarioFragmentToWorkspace(ac, scenarioManualDraft);
      setScenarioManualUid(null);
    } catch (e: unknown) {
      setScenarioManualError(e instanceof Error ? e.message : String(e));
    } finally {
      setScenarioManualSaving(false);
    }
  }, [findAcNode, persistScenarioFragmentToWorkspace, scenarioManualDraft, scenarioManualUid]);

  const runWorkflowScenarioAiEdit = useCallback(async () => {
    if (!scenarioAiUid) return;
    const ac = findAcNode(scenarioAiUid);
    if (!ac?.scenarioRef) return;
    const fb = scenarioAiFeedback.trim();
    if (!fb) {
      setScenarioAiError('Enter instructions for the AI.');
      return;
    }
    setScenarioAiError(null);
    setScenarioAiBusy(true);
    try {
      await runScenarioAiEditOrchestration({
        storyKey: ac.scenarioRef.storyId,
        scenarioName: ac.description,
        scenarioRef: ac.scenarioRef,
        additionalPrompt: fb,
      });
      setScenarioAiUid(null);
      setScenarioAiFeedback('');
    } catch (e: unknown) {
      if ((e as { name?: string }).name === 'AbortError') return;
      setScenarioAiError(e instanceof Error ? e.message : String(e));
    } finally {
      setScenarioAiBusy(false);
    }
  }, [scenarioAiFeedback, scenarioAiUid, findAcNode]);

  const manualScenarioEditing = scenarioManualUid ? findAcNode(scenarioManualUid) : null;
  const aiScenarioEditing = scenarioAiUid ? findAcNode(scenarioAiUid) : null;

  return (
    <div className="flex flex-col gap-8 min-w-0 pb-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        {generateStatus?.type === 'loading' && generateStatus.message ? (
          <p className="text-sm text-muted-foreground flex items-center gap-2 order-last sm:order-none w-full sm:w-auto">
            <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden />
            {generateStatus.message}
          </p>
        ) : null}
        {generateStatus?.type === 'error' && generateStatus.message ? (
          <p className="text-sm text-destructive w-full sm:w-auto">{generateStatus.message}</p>
        ) : null}
        <div className="space-y-1 min-w-0">
          <h3 className="text-xl font-semibold text-foreground tracking-tight">Generated Test Cases</h3>
          <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
            Review test cases mapped to each user story&apos;s acceptance criteria.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center shrink-0">
          {displayEpics.length > 0 && !inSetup ? (
            <Button
              type="button"
              variant="outline"
              className="border-border/80 bg-background hover:bg-muted dark:bg-black/30 px-4"
              disabled={isGenerating}
              title={isGenerating ? 'Wait for the current operation to finish.' : undefined}
              onClick={handleReturnToSetup}
            >
              Change URL or story
            </Button>
          ) : null}
          <Button
            type="button"
            className={cn('shrink-0 gap-1.5 px-5', ACCENT_BTN)}
            disabled={!canRunGovernance}
            title={governanceButtonTitle}
            onClick={onRunGovernance}
          >
            Run QA Governance
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Button>
        </div>
      </div>

      {jiraStories.length === 0 ? (
        <div
          className={cn(
            'rounded-lg border border-border/50 dark:border-border bg-muted/20 dark:bg-black/20 px-4 py-3 text-sm text-muted-foreground'
          )}
        >
          Fetch Jira tickets from step 1 first, then return here to configure generation.
        </div>
      ) : null}

      {jiraStories.length > 0 && inSetup ? (
        <>
        <div
          className={cn(
            'rounded-xl border border-border/60 dark:border-border shadow-sm',
            'bg-black/5 dark:bg-black/15 p-4 sm:p-5 space-y-4 max-w-2xl'
          )}
        >
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">Generation setup</p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Select one or more Jira user stories, then enter a SUT base URL per story below when prompted. Nothing
              runs until you click Generate.
            </p>
          </div>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">User stories</span>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[11px]"
                  disabled={isGenerating}
                  onClick={() => setSelectedStoryKeys(new Set(jiraStories.map((s) => s.key)))}
                >
                  Select all
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[11px]"
                  disabled={isGenerating}
                  onClick={() => setSelectedStoryKeys(new Set())}
                >
                  Clear
                </Button>
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Tests for all selected stories are generated in parallel. Execute Test Suite runs every feature file in
              this session together.
            </p>
            <div
              className={cn(
                'max-h-56 overflow-y-auto rounded-lg border border-border/80 bg-background dark:bg-black/20',
                'p-2 space-y-1.5'
              )}
              role="group"
              aria-label="User stories to generate tests for"
            >
              {jiraStories.map((s) => {
                const checked = selectedStoryKeys.has(s.key);
                return (
                  <label
                    key={s.key}
                    className={cn(
                      'flex items-start gap-3 rounded-md px-2 py-2',
                      isGenerating
                        ? 'cursor-not-allowed opacity-60'
                        : 'cursor-pointer hover:bg-muted/40 dark:hover:bg-white/5'
                    )}
                  >
                    <Checkbox
                      checked={checked}
                      disabled={isGenerating}
                      onCheckedChange={(v) => {
                        setSelectedStoryKeys((prev) => {
                          const next = new Set(prev);
                          if (v === true) next.add(s.key);
                          else next.delete(s.key);
                          return next;
                        });
                      }}
                      className="mt-0.5"
                      aria-label={`${s.key} ${s.summary || ''}`}
                    />
                    <span className="min-w-0 flex-1 text-sm leading-snug">
                      <span className="font-mono text-xs font-semibold text-foreground">{s.key}</span>
                      <span className="text-muted-foreground"> — </span>
                      <span className="text-foreground/90">{s.summary || '(no summary)'}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>

      {selectedStoriesOrdered.length > 0 ? (
        <div className={cn('space-y-3 max-w-2xl')}>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">SUT URLs for selected stories</p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              If the story mentions an http(s) URL, it is pre-filled below; you can change it anytime. Stories without a
              URL in the ticket start blank for manual entry.
            </p>
          </div>
          <div className="space-y-3">
            {selectedStoriesOrdered.map((s) => (
              <div
                key={s.key}
                className={cn(
                  'rounded-xl border border-border/60 dark:border-border shadow-sm',
                  'bg-black/5 dark:bg-black/15 p-4 sm:p-5 space-y-3'
                )}
              >
                <div className="space-y-0.5">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    User story
                  </p>
                  <p className="text-sm text-foreground leading-snug">
                    <span className="font-mono text-xs font-semibold text-[#d4a574]">{s.key}</span>
                    <span className="text-muted-foreground"> — </span>
                    <span>{s.summary || '(no summary)'}</span>
                  </p>
                </div>
                <div className="space-y-2">
                  <label htmlFor={`gen-sut-story-${encodeURIComponent(s.key)}`} className="text-xs font-medium text-muted-foreground">
                    SUT endpoint URL
                  </label>
                  <Input
                    id={`gen-sut-story-${encodeURIComponent(s.key)}`}
                    type="url"
                    autoComplete="url"
                    placeholder="https://api.example.com"
                    value={storySutDraftByKey[s.key] ?? ''}
                    onChange={(e) =>
                      setStorySutDraftByKey((prev) => ({
                        ...prev,
                        [s.key]: e.target.value,
                      }))
                    }
                    disabled={isGenerating}
                    className="border-border/80 bg-background dark:bg-black/20"
                  />
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Sent as the orchestration <span className="font-mono">api_base_url</span> for{' '}
                    <span className="font-mono">{s.key}</span>.
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

          <div className="flex flex-col gap-3 max-w-2xl">
            {setupError ? <p className="text-sm text-destructive">{setupError}</p> : null}
            <Button
              type="button"
              className={cn('w-full sm:w-auto gap-2', ACCENT_BTN)}
              disabled={isGenerating}
              onClick={() => void handleGenerate()}
            >
              {isGenerating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden />
                  Generating…
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4 shrink-0" aria-hidden />
                  Generate test cases
                </>
              )}
            </Button>
          </div>
        </>
      ) : null}

      {showResultsPanel ? (
        <>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className={cn('border-border/60 dark:border-border shadow-sm')}>
          <CardContent className="p-5 flex items-center gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-muted/60 dark:bg-white/10">
              <FileText className="h-5 w-5 text-[#d4a574]" aria-hidden />
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">User Stories</p>
              <p className="text-2xl font-bold tabular-nums text-foreground">{pipelineStats.userStories}</p>
            </div>
          </CardContent>
        </Card>
        <Card className={cn('border-border/60 dark:border-border shadow-sm')}>
          <CardContent className="p-5 flex items-center gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-muted/60 dark:bg-white/10">
              <ListChecks className="h-5 w-5 text-[#d4a574]" aria-hidden />
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Test Cases</p>
              <p className="text-2xl font-bold tabular-nums text-foreground">
                {pipelineStats.acceptanceCriteria}
              </p>
            </div>
          </CardContent>
        </Card>
        <Card className={cn('border-border/60 dark:border-border shadow-sm')}>
          <CardContent className="p-5 flex items-center gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-muted/60 dark:bg-white/10">
              <ClipboardList className="h-5 w-5 text-[#d4a574]" aria-hidden />
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Steps</p>
              <p className="text-2xl font-bold tabular-nums text-foreground">{pipelineStats.testCases}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      <div
        className={cn(
          'rounded-xl border border-border/60 dark:border-border shadow-inner',
          'overflow-visible'
        )}
      >
        <div className="p-4 sm:p-5 space-y-3">
          {treeEpics.length === 0 ? (
            <p className="text-sm text-muted-foreground py-2">
              No stories loaded yet. Complete step 1 to see results here after generation.
            </p>
          ) : null}
          {treeEpics.map((epic) => {
            const epicOpen = openEpics.has(epic.uid);
            return (
              <Collapsible
                key={epic.uid}
                open={epicOpen}
                onOpenChange={(open) => onEpicOpen(epic.uid, open)}
                className="rounded-lg bg-black/10 dark:bg-black/20 overflow-visible"
              >
                <CollapsibleTrigger
                  className={cn(
                    'flex w-full items-center gap-3 px-4 py-3.5 text-left',
                    'hover:bg-muted/25 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#d4a574]/45'
                  )}
                >
                  <span className="font-semibold text-foreground min-w-0 flex-1 truncate">
                    {epic.key} {epic.title}
                  </span>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span className="text-xs text-muted-foreground tabular-nums">{epic.storyCount} Stories</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{epic.testCount} Steps</span>
                    {epicOpen ? (
                      <ChevronUp className="h-5 w-5 text-muted-foreground" aria-hidden />
                    ) : (
                      <ChevronDown className="h-5 w-5 text-muted-foreground" aria-hidden />
                    )}
                  </div>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="px-2 sm:px-3 pb-3 pt-1 space-y-3 pl-3 sm:pl-4">
                    {epic.stories.map((story) => {
                      const storyOpen = openStories.has(story.uid);

                      return (
                        <Collapsible
                          key={story.uid}
                          open={storyOpen}
                          onOpenChange={(open) => onStoryOpen(story.uid, open)}
                          className={cn(
                            'rounded-lg border border-border/55 dark:border-border overflow-visible',
                            'bg-background/40 dark:bg-background/20'
                          )}
                        >
                          <CollapsibleTrigger
                            className={cn(
                              'flex w-full min-w-0 items-center gap-3 px-2 py-2 sm:px-3 sm:py-2 text-left rounded-md',
                              'hover:bg-muted/20 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#d4a574]/35'
                            )}
                          >
                            <span className="font-medium text-foreground min-w-0 flex-1 truncate">
                              {story.key}: {story.title}
                            </span>
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <span className="text-xs text-muted-foreground tabular-nums">{story.acCount} TCs</span>
                              <span className="text-xs text-muted-foreground tabular-nums">{story.testCount} Steps</span>
                              {storyOpen ? (
                                <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden />
                              ) : (
                                <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden />
                              )}
                            </div>
                          </CollapsibleTrigger>

                          <CollapsibleContent>
                            <div className="px-2 sm:px-3 pb-3 pt-3 space-y-4 pl-3 sm:pl-4">
                              {story.narrative && (
                                <p className="text-sm text-foreground leading-relaxed rounded-xl bg-background/80 dark:bg-black/25 px-4 py-3 shadow-sm">
                                  {story.narrative}
                                </p>
                              )}

                              <div
                                className={cn(
                                  'rounded-xl border border-border/60 dark:border-border',
                                  'bg-black/5 dark:bg-black/20 p-3 sm:p-4 space-y-3'
                                )}
                              >
                                <p className="text-[10px] font-bold uppercase tracking-wider text-foreground px-0.5">
                                  Acceptance criteria & scenarios
                                </p>
                                <div className="space-y-3">
                                  {story.acceptanceCriteria.map((ac) => (
                                    <ACScenarioCard
                                      key={ac.uid}
                                      ac={ac}
                                      onAiEdit={() => openAiScenarioEdit(ac.uid)}
                                      onManualEdit={() => openManualScenarioEdit(ac.uid)}
                                    />
                                  ))}
                                </div>
                              </div>
                            </div>
                          </CollapsibleContent>
                        </Collapsible>
                      );
                    })}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            );
          })}
        </div>
      </div>
        </>
      ) : null}

      <Dialog
        open={scenarioManualUid !== null}
        onOpenChange={(open) => {
          if (!open) {
            setScenarioManualUid(null);
            setScenarioManualError(null);
          }
        }}
      >
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit scenario (Gherkin)</DialogTitle>
            <DialogDescription>
              Changes are validated and saved to the workspace `.feature` file for story{' '}
              <span className="font-mono">{manualScenarioEditing?.scenarioRef?.storyId ?? '—'}</span>
              {manualScenarioEditing?.scenarioRef?.fileName ? (
                <>
                  {' '}
                  ({manualScenarioEditing.scenarioRef.fileName})
                </>
              ) : null}
              .
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-1">
            {scenarioManualError ? (
              <p className="text-sm text-destructive">{scenarioManualError}</p>
            ) : null}
            <Textarea
              value={scenarioManualDraft}
              onChange={(e) => setScenarioManualDraft(e.target.value)}
              spellCheck={false}
              placeholder={`Scenario: ...\n    Given ...\n    When ...\n    Then ...`}
              className="min-h-[220px] border-border/80 dark:bg-black/20 font-mono text-xs leading-relaxed"
            />
          </div>
          <DialogFooter className="gap-2 flex-col-reverse sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setScenarioManualUid(null)}
              disabled={scenarioManualSaving}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className={ACCENT_BTN}
              disabled={scenarioManualSaving || !scenarioManualDraft.trim()}
              onClick={() => void saveManualScenario()}
            >
              {scenarioManualSaving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin mr-2" aria-hidden />
                  Saving…
                </>
              ) : (
                'Save to feature file'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={scenarioAiUid !== null}
        onOpenChange={(open) => {
          if (!open) {
            setScenarioAiUid(null);
            setScenarioAiFeedback('');
            setScenarioAiError(null);
          }
        }}
      >
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>AI-assisted scenario edit</DialogTitle>
            <DialogDescription>
              Describe what should change. Regeneration runs the full orchestrate pipeline (TCG + feature files) for
              this scenario only, using the saved intent plan from your last Generate run.
            </DialogDescription>
          </DialogHeader>

          {aiScenarioEditing?.scenarioDisplayText ? (
            <pre className="text-sm font-mono text-foreground leading-6 rounded-lg border border-border/50 bg-muted/20 dark:bg-muted/10 p-3 max-h-[140px] overflow-y-auto whitespace-pre-wrap">
              {loosenGluedGherkinDisplay(aiScenarioEditing.scenarioDisplayText)}
            </pre>
          ) : null}

          <div className="grid gap-3 py-1">
            {scenarioAiError ? <p className="text-sm text-destructive">{scenarioAiError}</p> : null}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">What should improve?</label>
              <Textarea
                value={scenarioAiFeedback}
                onChange={(e) => setScenarioAiFeedback(e.target.value)}
                placeholder="e.g. Add negative path for 400 validation error."
                className="min-h-[72px] border-border/80 dark:bg-black/20"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              className="w-full gap-2 border-[#d4a574]/45 hover:bg-[#d4a574]/10"
              disabled={scenarioAiBusy || !scenarioAiUid || !scenarioAiFeedback.trim()}
              onClick={() => void runWorkflowScenarioAiEdit()}
            >
              {scenarioAiBusy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Regenerating…
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4 text-[#d4a574]" aria-hidden />
                  Regenerate with AI
                </>
              )}
            </Button>
          </div>

          <DialogFooter className="gap-2 flex-col-reverse sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => setScenarioAiUid(null)} disabled={scenarioAiBusy}>
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <footer className="flex justify-start border-t border-border/60 pt-6 dark:border-border">
        <Button
          type="button"
          variant="outline"
          className="border-border/80 bg-background hover:bg-muted dark:bg-black/30 px-6"
          disabled={isGenerating}
          title={isGenerating ? 'Wait for the current operation to finish.' : undefined}
          onClick={onBack}
        >
          Back
        </Button>
      </footer>
    </div>
  );
}
