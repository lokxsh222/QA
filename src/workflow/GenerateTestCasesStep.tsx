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
  patchStoryFeatureFileInHierarchy,
  serializedContentAfterScenarioReplace,
  type ScenarioFileRef,
} from '@/lib/qaPipeline';
import { putFeatureFile } from '@/api/features';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { useWizardStore } from '@/store/wizardStore';
import { runParallelStoryOrchestration } from '@/workflow/runParallelOrchestration';
import { runScenarioAiEditOrchestration } from '@/workflow/runScenarioAiEditOrchestration';

const ACCENT_BTN =
  'bg-[#d4a574] text-[#1a1a1a] hover:bg-[#c49a6c] dark:bg-[#d4a574] dark:text-[#1a1a1a] font-semibold';

const READY_THRESHOLD_PCT = 85;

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
  /** Estimated readiness for generation / execution */
  readinessPct?: number;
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
          parsedFeatures?: {
            name: string;
            scenarios: { name: string; steps: { text: string }[] }[];
          }[];
        }[];
      };
      const sid = String(story.storyId || `story-${si}`);
      const acnodes: ACGenNode[] = [];
      let tcount = 0;
      for (const mf of story.features || []) {
        const fileName = String((mf as { fileName?: string }).fileName || 'feature.feature').trim();
        const pfs = (mf.parsedFeatures || []) as import('@/lib/gherkin').GherkinFeature[];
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
            const scenarioDisplayText = formatScenarioFragmentDisplay(sc);
            acnodes.push({
              uid: acUid,
              code: `AC-${String(acnodes.length + 1).padStart(2, '0')}`,
              description: sc.name,
              classification: 'positive',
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
        readinessPct: story.status === 'completed' ? 90 : 65,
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

function mergeStoryNode(base: StoryGenNode, patch?: Partial<StoryGenNode>): StoryGenNode {
  if (!patch) return base;
  return {
    ...base,
    ...patch,
    acceptanceCriteria: patch.acceptanceCriteria ?? base.acceptanceCriteria,
  };
}

function mockAiSuggestion(story: StoryGenNode, feedback: string): string {
  const fb = feedback.trim() || 'general clarity';
  return [
    `Suggested refinement for ${story.key} (${story.title})`,
    '',
    `— Based on: "${fb.slice(0, 200)}${feedback.length > 200 ? '…' : ''}"`,
    '',
    '• Tighten the actor scope (role, preconditions, and entry channel).',
    `• "${story.iWant}" → spell measurable outcomes (success paths, error codes, timeouts).`,
    '• Align each acceptance criterion with one observable behavior or API contract.',
    '• Add negative paths the tests already imply (expiry, lockout, OAuth revocation).',
    '',
    'You can apply this below or edit manually before regenerating tests.',
  ].join('\n');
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

  return (
    <div className="rounded-xl border border-border/60 bg-card shadow-sm overflow-visible space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2 gap-y-2">
        <span className="font-mono text-xs font-semibold text-[#d4a574] shrink-0">{ac.code}</span>
        <span className="text-sm text-foreground flex-1 min-w-[160px] leading-snug">{ac.description}</span>
        <Badge variant={bv} className="shrink-0 normal-case">
          {classificationLabel(ac.classification)}
        </Badge>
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

      <div className="rounded-lg border border-border/50 bg-muted/25 dark:bg-muted/15 px-4 py-3.5 overflow-x-auto">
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
  const storyTestUrls = useOrchestrationStore((s) => s.storyTestUrls);
  const setApiBaseUrl = useOrchestrationStore((s) => s.setApiBaseUrl);
  const setBulkHierarchy = useOrchestrationStore((s) => s.setBulkHierarchy);
  const setStats = useOrchestrationStore((s) => s.setStats);
  const setGenerateStatus = useOrchestrationStore((s) => s.setGenerateStatus);
  const setPrimaryJiraIssueKey = useOrchestrationStore((s) => s.setPrimaryJiraIssueKey);

  const pendingRevealGenerateTestTree = useWizardStore((s) => s.pendingRevealGenerateTestTree);
  const setPendingRevealGenerateTestTree = useWizardStore((s) => s.setPendingRevealGenerateTestTree);

  const displayEpics = useMemo(() => bulkHierarchyToEpicGenNodes(bulkHierarchy), [bulkHierarchy]);
  const treeEpics = displayEpics;

  const [inSetup, setInSetup] = useState(() => useOrchestrationStore.getState().bulkHierarchy.length === 0);
  const [endpointDraft, setEndpointDraft] = useState(() => useOrchestrationStore.getState().apiBaseUrl);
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

  const [storyPatches, setStoryPatches] = useState<Record<string, Partial<StoryGenNode>>>({});
  const [aiEditStoryUid, setAiEditStoryUid] = useState<string | null>(null);
  const [aiFeedback, setAiFeedback] = useState('');
  const [aiSuggestion, setAiSuggestion] = useState('');
  const [aiBusy, setAiBusy] = useState(false);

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

  const getStoryBase = useCallback(
    (uid: string) => {
      for (const epic of treeEpics) {
        const s = epic.stories.find((x) => x.uid === uid);
        if (s) return s;
      }
      return null;
    },
    [treeEpics]
  );

  const displayStory = useCallback(
    (base: StoryGenNode) => mergeStoryNode(base, storyPatches[base.uid]),
    [storyPatches]
  );

  const aiEditingStory = aiEditStoryUid ? getStoryBase(aiEditStoryUid) : null;
  const aiMergedPreview =
    aiEditingStory ? mergeStoryNode(aiEditingStory, storyPatches[aiEditStoryUid!]) : null;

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
    setEndpointDraft(useOrchestrationStore.getState().apiBaseUrl);
    setSelectedStoryKeys(new Set());
    setStoryPatches({});
    setScenarioManualUid(null);
    setScenarioAiUid(null);
  }, [setBulkHierarchy, setGenerateStatus]);

  const handleGenerate = useCallback(async () => {
    setSetupError(null);
    const urlTrim = endpointDraft.trim();
    if (!urlTrim) {
      setSetupError('Enter the SUT endpoint URL (e.g. https://api.example.com).');
      return;
    }
    if (!looksLikeHttpUrl(urlTrim)) {
      setSetupError('URL must start with http:// or https:// and be valid.');
      return;
    }
    if (selectedStoryKeys.size === 0) {
      setSetupError('Select at least one user story from the list.');
      return;
    }
    const stories = jiraStories.filter((s) => selectedStoryKeys.has(s.key));
    if (stories.length === 0) {
      setSetupError('Selected stories were not found. Refresh Jira stories from step 1 if needed.');
      return;
    }

    setApiBaseUrl(urlTrim);
    genAbortRef.current?.abort();
    genAbortRef.current = new AbortController();
    const signal = genAbortRef.current.signal;

    try {
      const { hierarchy, stats } = await runParallelStoryOrchestration({
        sessionId,
        stories,
        storyTestUrls,
        apiBaseUrl: urlTrim,
        signal,
      });
      setBulkHierarchy(hierarchy);
      setStats(stats);
      if (stories[0]?.key) {
        setPrimaryJiraIssueKey(stories[0].key);
      }
      const nodes = bulkHierarchyToEpicGenNodes(hierarchy);
      if (nodes.length > 0) {
        setOpenEpics(new Set(nodes.map((n) => n.uid)));
        setOpenStories(new Set(nodes.flatMap((n) => n.stories.map((s) => s.uid))));
      }
      setInSetup(false);
    } catch (e: unknown) {
      if ((e as { name?: string }).name === 'AbortError') return;
      const msg = e instanceof Error ? e.message : String(e);
      setSetupError(msg);
    }
  }, [
    endpointDraft,
    jiraStories,
    selectedStoryKeys,
    sessionId,
    setApiBaseUrl,
    setBulkHierarchy,
    setPrimaryJiraIssueKey,
    setStats,
    storyTestUrls,
  ]);

  const openAiEdit = useCallback((uid: string) => {
    setAiEditStoryUid(uid);
    setAiFeedback('');
    setAiSuggestion('');
  }, []);

  const runMockAi = useCallback(() => {
    if (!aiMergedPreview) return;
    setAiBusy(true);
    window.setTimeout(() => {
      setAiSuggestion(mockAiSuggestion(aiMergedPreview, aiFeedback));
      setAiBusy(false);
    }, 900);
  }, [aiMergedPreview, aiFeedback]);

  const applyAiAndClose = useCallback(() => {
    if (!aiEditStoryUid || !aiMergedPreview) return;
    const suggestion = aiSuggestion.trim();
    setStoryPatches((prev) => ({
      ...prev,
      [aiEditStoryUid]: {
        ...prev[aiEditStoryUid],
        narrative: suggestion || prev[aiEditStoryUid]?.narrative,
      },
    }));
    setAiEditStoryUid(null);
    setAiSuggestion('');
    setAiFeedback('');
  }, [aiEditStoryUid, aiMergedPreview, aiSuggestion]);

  const saveManualStoryEdits = useCallback(() => {
    if (!aiEditStoryUid || !aiMergedPreview) return;
    setStoryPatches((prev) => ({
      ...prev,
      [aiEditStoryUid]: {
        ...prev[aiEditStoryUid],
        title: aiMergedPreview.title,
        asA: aiMergedPreview.asA,
        iWant: aiMergedPreview.iWant,
        soThat: aiMergedPreview.soThat,
        narrative: aiMergedPreview.narrative,
      },
    }));
    setAiEditStoryUid(null);
    setAiFeedback('');
    setAiSuggestion('');
  }, [aiEditStoryUid, aiMergedPreview]);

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
              onClick={handleReturnToSetup}
            >
              Change URL or story
            </Button>
          ) : null}
          <Button type="button" className={cn('shrink-0 gap-1.5 px-5', ACCENT_BTN)} onClick={onRunGovernance}>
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
        <div
          className={cn(
            'rounded-xl border border-border/60 dark:border-border shadow-sm',
            'bg-black/5 dark:bg-black/15 p-4 sm:p-5 space-y-4 max-w-2xl'
          )}
        >
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">Generation setup</p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Enter the system-under-test base URL and select one or more Jira user stories. Nothing runs until you
              click Generate.
            </p>
          </div>
          <div className="space-y-2">
            <label htmlFor="gen-sut-url" className="text-xs font-medium text-muted-foreground">
              SUT endpoint URL
            </label>
            <Input
              id="gen-sut-url"
              type="url"
              autoComplete="url"
              placeholder="https://api.example.com"
              value={endpointDraft}
              onChange={(e) => setEndpointDraft(e.target.value)}
              className="border-border/80 bg-background dark:bg-black/20"
            />
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Used as the orchestration <span className="font-mono">api_base_url</span> when no per-story testing URL
              is configured.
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
                  onClick={() => setSelectedStoryKeys(new Set(jiraStories.map((s) => s.key)))}
                >
                  Select all
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[11px]"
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
                      'flex cursor-pointer items-start gap-3 rounded-md px-2 py-2',
                      'hover:bg-muted/40 dark:hover:bg-white/5'
                    )}
                  >
                    <Checkbox
                      checked={checked}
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
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Acceptance Criteria
              </p>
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
                className="rounded-lg border border-border/50 dark:border-border bg-black/10 dark:bg-black/20 overflow-visible"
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
                    <span className="text-xs text-muted-foreground tabular-nums">{epic.testCount} Tests</span>
                    {epicOpen ? (
                      <ChevronUp className="h-5 w-5 text-muted-foreground" aria-hidden />
                    ) : (
                      <ChevronDown className="h-5 w-5 text-muted-foreground" aria-hidden />
                    )}
                  </div>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="border-t border-border/40 dark:border-border px-3 pb-3 pt-3 space-y-2 ml-1 border-l-2 border-[#d4a574]/25 pl-4">
                    {epic.stories.map((storyBase) => {
                      const story = displayStory(storyBase);
                      const storyOpen = openStories.has(story.uid);
                      const pct = story.readinessPct ?? 0;
                      const ready = pct >= READY_THRESHOLD_PCT;

                      return (
                        <Collapsible
                          key={story.uid}
                          open={storyOpen}
                          onOpenChange={(open) => onStoryOpen(story.uid, open)}
                          className="rounded-lg border border-border/40 dark:border-border/50 bg-background/40 overflow-visible"
                        >
                          <div className="flex flex-wrap items-stretch gap-2 px-2 py-2 sm:px-3 sm:py-2">
                            <CollapsibleTrigger
                              className={cn(
                                'flex flex-1 min-w-0 items-center gap-3 px-2 py-2 text-left rounded-md',
                                'hover:bg-muted/20 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#d4a574]/35'
                              )}
                            >
                              <span className="font-medium text-foreground min-w-0 flex-1 truncate">
                                {story.key}: {story.title}
                              </span>
                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <Badge
                                  variant={ready ? 'success' : 'outline'}
                                  className={cn(
                                    'tabular-nums shrink-0 border',
                                    ready && 'text-emerald-600 dark:text-emerald-400',
                                    !ready && 'border-amber-500/45 text-amber-700 dark:text-amber-400 bg-amber-500/10'
                                  )}
                                >
                                  {ready ? 'Story ready' : 'Needs review'} ({pct}%)
                                </Badge>
                                <span className="text-xs text-muted-foreground tabular-nums">{story.acCount} ACs</span>
                                <span className="text-xs text-muted-foreground tabular-nums">{story.testCount} Tests</span>
                                {storyOpen ? (
                                  <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden />
                                ) : (
                                  <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden />
                                )}
                              </div>
                            </CollapsibleTrigger>
                            <div className="flex shrink-0 items-center gap-2 self-center pr-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 gap-1 border-border/80 text-xs whitespace-nowrap"
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openAiEdit(story.uid);
                                }}
                              >
                                <Sparkles className="h-3.5 w-3.5 text-[#d4a574]" aria-hidden />
                                AI edit
                              </Button>
                            </div>
                          </div>

                          <CollapsibleContent>
                            <div className="border-t border-border/40 px-3 pb-3 pt-4 space-y-4 ml-2 border-l-2 border-l-[#d4a574]/35 pl-3">
                              {story.narrative && (
                                <p className="text-sm text-foreground leading-relaxed rounded-xl border border-border/60 bg-background px-4 py-3 shadow-sm">
                                  {story.narrative}
                                </p>
                              )}

                              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4 rounded-xl border border-border/60 bg-card p-4 shadow-sm">
                                <div>
                                  <p className="text-[10px] font-bold uppercase tracking-wider text-foreground mb-1.5">
                                    As a
                                  </p>
                                  <p className="text-sm text-foreground leading-relaxed">{story.asA}</p>
                                </div>
                                <div>
                                  <p className="text-[10px] font-bold uppercase tracking-wider text-foreground mb-1.5">
                                    I want
                                  </p>
                                  <p className="text-sm text-foreground leading-relaxed">{story.iWant}</p>
                                </div>
                                <div>
                                  <p className="text-[10px] font-bold uppercase tracking-wider text-foreground mb-1.5">
                                    So that
                                  </p>
                                  <p className="text-sm text-foreground leading-relaxed">{story.soThat}</p>
                                </div>
                              </div>

                              <div className="space-y-3">
                                <p className="text-[10px] font-bold uppercase tracking-wider text-foreground px-1">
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
        open={aiEditStoryUid !== null}
        onOpenChange={(o) => {
          if (!o) {
            setAiEditStoryUid(null);
            setAiFeedback('');
            setAiSuggestion('');
          }
        }}
      >
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>AI-assisted story edit</DialogTitle>
            <DialogDescription>
              If generated tests do not match what you need, describe the gap and let AI propose clearer wording. Apply
              the suggestion or edit fields manually—demo only, no Jira sync.
            </DialogDescription>
          </DialogHeader>

          {aiMergedPreview && (
            <div className="grid gap-3 py-1">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">Title</label>
                <textarea
                  className={cn(
                    'flex min-h-[40px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm',
                    'ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                  )}
                  value={aiMergedPreview.title}
                  onChange={(e) =>
                    setStoryPatches((prev) => ({
                      ...prev,
                      [aiEditStoryUid!]: { ...prev[aiEditStoryUid!], title: e.target.value },
                    }))
                  }
                  rows={2}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">As a</label>
                  <input
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={aiMergedPreview.asA}
                    onChange={(e) =>
                      setStoryPatches((prev) => ({
                        ...prev,
                        [aiEditStoryUid!]: { ...prev[aiEditStoryUid!], asA: e.target.value },
                      }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">I want</label>
                  <input
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={aiMergedPreview.iWant}
                    onChange={(e) =>
                      setStoryPatches((prev) => ({
                        ...prev,
                        [aiEditStoryUid!]: { ...prev[aiEditStoryUid!], iWant: e.target.value },
                      }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">So that</label>
                  <input
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={aiMergedPreview.soThat}
                    onChange={(e) =>
                      setStoryPatches((prev) => ({
                        ...prev,
                        [aiEditStoryUid!]: { ...prev[aiEditStoryUid!], soThat: e.target.value },
                      }))
                    }
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">What should improve?</label>
                <Textarea
                  value={aiFeedback}
                  onChange={(e) => setAiFeedback(e.target.value)}
                  placeholder="e.g. OTP channel is unclear; add recovery after expiry."
                  className="min-h-[72px] border-border/80 dark:bg-black/20"
                />
              </div>

              <Button
                type="button"
                variant="outline"
                className="w-full gap-2 border-[#d4a574]/45 hover:bg-[#d4a574]/10"
                disabled={aiBusy}
                onClick={runMockAi}
              >
                {aiBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    Generating…
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4 text-[#d4a574]" aria-hidden />
                    Generate AI suggestion
                  </>
                )}
              </Button>

              {aiSuggestion ? (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Suggestion (editable)</label>
                  <Textarea
                    value={aiSuggestion}
                    onChange={(e) => setAiSuggestion(e.target.value)}
                    className="min-h-[140px] border-border/80 dark:bg-black/20 font-mono text-xs leading-relaxed"
                  />
                </div>
              ) : null}
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-2 flex-col sm:flex-row">
            <Button type="button" variant="outline" onClick={() => setAiEditStoryUid(null)}>
              Cancel
            </Button>
            <Button type="button" variant="outline" onClick={saveManualStoryEdits}>
              Save manual edits
            </Button>
            <Button type="button" className={ACCENT_BTN} disabled={!aiSuggestion.trim()} onClick={applyAiAndClose}>
              Apply suggestion to story
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
          onClick={onBack}
        >
          Back
        </Button>
      </footer>
    </div>
  );
}
