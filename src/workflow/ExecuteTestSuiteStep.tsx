import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleCheck,
  ExternalLink,
  Loader2,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import {
  jiraIssueBrowseUrl,
  jiraSoftwareProjectBoardUrl,
  looksLikeJiraProjectKey,
  projectKeyFromIssueKey,
} from '@/lib/jiraLinks';
import { apiUrl, bffAbsoluteUrl } from '@/apiBase';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { useWizardStore } from '@/store/wizardStore';
import { streamRunTests } from '@/api/runTests';
import { fetchLatestReport, fetchSessionRunMeta } from '@/api/reports';
import {
  liveFlatFromStdout,
  trimExecuteLogLines,
  durationMsFromRunMeta,
  type PersistedExecuteStepSnapshot,
} from '@/lib/executeStepSnapshot';
import { commitExecuteStepSnapshot } from '@/lib/workflowSessionSync';
import { persistWorkflowExecutionToDatabase } from '@/lib/persistWorkflowExecution';
import { fetchJiraMyself } from '@/api/jiraUser';
import {
  aggregateScenarioStats,
  applyBehaveReportScenarioPatch,
  basenameFromBehaveLocation,
  behaveScenarioReportKey,
  getBehaveFeatureList,
  listScenarioLabelsFromBehaveReport,
  mergeBehaveReportsConcatFeatures,
  mergeTestExecutionIntoHierarchy,
} from '@/lib/behaveReport';
import {
  aggregateScenarioCountForStory,
  gapScenarioTitlesForStory,
  listPlannedScenarioLabelsForStory,
  pendingScenarioTitlesNotInBehaveReport,
  storyKeyForFeatureBasename,
} from '@/lib/qaPipeline';
import { createScenarioParser, buildScenarioLabel } from '@/lib/behaveStreamScenarioParser';
import { completedStoryIdsForRun } from '@/lib/storyKeysEligible';
import { publishFailedBugsToJira } from '@/api/publish';
import { resolveStoryTestingUrl } from '@/lib/testingUrl';
import { fetchJiraActiveSprints, pickJiraPrimaryBoardId } from '@/api/jiraBrowse';

const ACCENT_BTN =
  'bg-[#d4a574] text-[#1a1a1a] hover:bg-[#c49a6c] dark:bg-[#d4a574] dark:text-[#1a1a1a] font-semibold';

function downloadExcelMapping() {
  const rows = [
    ['Test Case ID', 'Jira Issue Key', 'Epic Key', 'Summary'],
    ['TC-REG-011', 'QA-10442', 'E-101', 'OTP dispatched'],
    ['TC-REG-013', 'QA-10443', 'E-101', 'OTP expiry boundary'],
    ['TC-PAY-014', 'QA-10450', 'E-103', 'Settlement webhook timeout'],
    ['TC-KYC-022', 'QA-10461', 'E-102', 'Document re-upload'],
  ];
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'test-jira-mapping.csv';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

type LogKind = 'run' | 'pass' | 'fail' | 'info';

interface EpicLogLine {
  t: string;
  kind: LogKind;
  msg: string;
}

function normScenarioLabel(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

function runningLabelFromParserState(st: {
  active: boolean;
  stepPulse: boolean;
  lastFeatureName: string;
  currentScenarioTitle: string;
}): string | null {
  if (st.active && (st.currentScenarioTitle || st.lastFeatureName)) {
    return buildScenarioLabel(st.lastFeatureName, st.currentScenarioTitle);
  }
  if (st.stepPulse && st.currentScenarioTitle) {
    return buildScenarioLabel(st.lastFeatureName, st.currentScenarioTitle);
  }
  return null;
}

interface FailedRow {
  id: string;
  title: string;
  /** Gherkin scenario name substring for Behave `-n`. */
  behaveScenarioName: string;
  /** `featureBasename NUL scenarioName`; stable across reordering failed rows after retries. */
  scenarioReportKey: string;
  retryCount: number;
}

type RetryQueuedJob = { behaveScenarioName: string; scenarioReportKey: string; displayId: string };

/** Stable sidebar label derived from behaveScenarioReportKey (feature file › scenario name). */
function stableFailedRowId(scenarioReportKey: string): string {
  const parts = scenarioReportKey.split('\u0000').filter(Boolean);
  if (parts.length >= 2) return `${parts[0]} › ${parts[1]}`;
  return parts[0] || scenarioReportKey || 'scenario';
}

function formatLogTime(): string {
  const d = new Date();
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${Math.floor(d.getMilliseconds() / 10)
    .toString()
    .padStart(2, '0')}`;
}

function inferLogKind(line: string, channel: 'stdout' | 'stderr'): LogKind {
  const l = line.toLowerCase();
  if (channel === 'stderr') return l.includes('error') || l.includes('traceback') ? 'fail' : 'info';
  if (/\.\.\.\s+failed|\bassertionerror\b|\bassert\s+false\b/i.test(line)) return 'fail';
  if (/\.\.\.\s+passed|\bpassed\b/i.test(line) && /scenario|feature|step/i.test(l)) return 'pass';
  if (/scenario|feature|running|\bwhen\b|\bgiven\b|\bthen\b/i.test(l)) return 'run';
  return 'info';
}

/** Use inner text when log lines wrap Behave output in JSON so the scenario parser can match headers. */
function lineForScenarioParser(raw: string): string {
  const t = raw.trim();
  if (!t.startsWith('{')) return raw;
  try {
    const o = JSON.parse(t) as Record<string, unknown>;
    for (const k of ['message', 'msg', 'text', 'line', 'body']) {
      const v = o[k];
      if (typeof v === 'string' && v.trim()) return v;
    }
  } catch {
    /* ignore */
  }
  return raw;
}

function failedRowsFromReport(report: unknown, retryLedger?: Map<string, number>): FailedRow[] {
  const features = getBehaveFeatureList(report);
  const rows: FailedRow[] = [];
  let n = 0;
  for (const feature of features) {
    const f = feature as {
      name?: string;
      location?: string;
      elements?: { type?: string; name?: string; status?: string }[];
    };
    const basename = basenameFromBehaveLocation(f.location);
    for (const el of f.elements || []) {
      if (el.type === 'background') continue;
      if (!el.name) continue;
      const st = (el.status || '').toLowerCase();
      if (st !== 'failed' && st !== 'error') continue;
      const scenarioReportKey = behaveScenarioReportKey(basename, el.name);
      const ledgerRetries = retryLedger?.get(scenarioReportKey) ?? 0;
      n += 1;
      rows.push({
        id: stableFailedRowId(scenarioReportKey),
        title: `${f.name || 'Feature'} — ${el.name}`,
        behaveScenarioName: el.name,
        scenarioReportKey,
        retryCount: Math.min(2, ledgerRetries),
      });
    }
  }
  return rows;
}

function formatElapsed(ms: number): string {
  if (ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  const cs = Math.floor((ms % 1000) / 100);
  return `${m}:${s.toString().padStart(2, '0')}.${cs}`;
}

type FlatLogRow = { epicKey: string; epicTitle: string; t: string; kind: LogKind; msg: string };

function groupLinesForDisplay(flat: FlatLogRow[]) {
  const order: string[] = [];
  const bucket = new Map<string, { epicTitle: string; lines: EpicLogLine[] }>();

  for (const row of flat) {
    const { epicKey, epicTitle, t, kind, msg } = row;
    if (!bucket.has(epicKey)) {
      order.push(epicKey);
      bucket.set(epicKey, { epicTitle, lines: [] });
    }
    bucket.get(epicKey)!.lines.push({ t, kind, msg });
  }

  return order.map((k) => ({
    epicKey: k,
    epicTitle: bucket.get(k)!.epicTitle,
    lines: bucket.get(k)!.lines,
  }));
}

function ExpandableStatusCard({
  label,
  value,
  className,
  children,
  defaultOpen,
}: {
  label: string;
  value: number;
  className: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(!!defaultOpen);

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-lg border border-white/5 overflow-hidden">
      <CollapsibleTrigger
        className={cn(
          'flex w-full items-center justify-between gap-2 px-4 py-3 text-left outline-none',
          'hover:bg-white/[0.04] transition-colors focus-visible:ring-2 focus-visible:ring-[#d4a574]/40',
          className
        )}
      >
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide opacity-90">{label}</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
        </div>
        <span className="shrink-0 text-white/70">
          {open ? <ChevronUp className="h-4 w-4" aria-hidden /> : <ChevronDown className="h-4 w-4" aria-hidden />}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="border-t border-white/10 bg-black/25 px-3 py-2 max-h-[220px] overflow-y-auto text-xs space-y-1">
          {children}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

type ExecutePhase = 'idle' | 'running' | 'complete';

type PublishPhase = 'idle' | 'publishing' | 'success';

export function ExecuteTestSuiteStep({
  onBack,
  onContinueToRetest,
}: {
  onBack: () => void;
  onContinueToRetest: () => void;
}) {
  const sessionId = useOrchestrationStore((s) => s.sessionId);
  const apiBaseUrl = useOrchestrationStore((s) => s.apiBaseUrl);
  const storyTestUrls = useOrchestrationStore((s) => s.storyTestUrls);
  const jiraStories = useOrchestrationStore((s) => s.jiraStories);
  const bulkHierarchy = useOrchestrationStore((s) => s.bulkHierarchy);
  const primaryJiraIssueKey = useOrchestrationStore((s) => s.primaryJiraIssueKey);
  const jiraAccessToken = useOrchestrationStore((s) => s.jiraAccessToken);
  const jiraSiteUrl = useOrchestrationStore((s) => s.jiraSiteUrl);
  const stats = useOrchestrationStore((s) => s.stats);
  const reportData = useOrchestrationStore((s) => s.reportData);
  const setReportData = useOrchestrationStore((s) => s.setReportData);
  const setBulkHierarchy = useOrchestrationStore((s) => s.setBulkHierarchy);
  const executeStepSnapshot = useOrchestrationStore((s) => s.executeStepSnapshot);

  const wizardProjectId = useWizardStore((s) => s.executionSetup.projectId);
  /** Epic scope from Execution Setup (Jira epic issue key when narrowed). */
  const wizardEpicKey = useWizardStore((s) => s.executionSetup.feature);
  const wizardPrimaryJiraBoardId = useWizardStore((s) => s.executionSetup.primaryJiraBoardId);

  /** Same keys the user generated tests for in step 3 (`completed` in hierarchy); else primary Jira key fallback. */
  const storiesGeneratedForRun = useMemo(() => {
    const done = completedStoryIdsForRun(bulkHierarchy);
    if (done.length > 0) return done;
    const p = (primaryJiraIssueKey || '').trim();
    return p ? [p] : [];
  }, [bulkHierarchy, primaryJiraIssueKey]);

  const jiraSummaryByKey = useMemo(() => new Map(jiraStories.map((r) => [r.key, r.summary || ''])), [jiraStories]);

  const testingUrlByStory = useMemo(() => {
    const m: Record<string, string> = {};
    for (const sk of storiesGeneratedForRun) {
      m[sk] = resolveStoryTestingUrl(sk, storyTestUrls, apiBaseUrl);
    }
    return m;
  }, [storiesGeneratedForRun, storyTestUrls, apiBaseUrl]);

  const allStoriesHaveTestingUrl = useMemo(
    () =>
      storiesGeneratedForRun.length === 0
        ? false
        : storiesGeneratedForRun.every((sk) => Boolean(testingUrlByStory[sk])),
    [storiesGeneratedForRun, testingUrlByStory]
  );

  /** When stories resolve to more than one distinct http(s) base, Behave must run once per URL (backend single API_BASE_URL per process). */
  const usePerStorySequentialRuns = useMemo(() => {
    const urls = storiesGeneratedForRun.map((sk) => testingUrlByStory[sk]).filter(Boolean);
    if (urls.length === 0) return false;
    return new Set(urls).size > 1;
  }, [storiesGeneratedForRun, testingUrlByStory]);

  const [phase, setPhase] = useState<ExecutePhase>('idle');
  const [progressPct, setProgressPct] = useState(0);
  const [queuedCount, setQueuedCount] = useState(0);
  const [passedCountDisplay, setPassedCountDisplay] = useState(0);
  const [failedCountDisplay, setFailedCountDisplay] = useState(0);
  const [failedRows, setFailedRows] = useState<FailedRow[]>([]);
  const [passedDetailLabels, setPassedDetailLabels] = useState<string[]>([]);
  const [liveFailedLabels, setLiveFailedLabels] = useState<string[]>([]);
  const [runningScenarioLabel, setRunningScenarioLabel] = useState<string | null>(null);
  const [retryLogLines, setRetryLogLines] = useState<{ epicKey: string; msg: string }[]>([]);
  const [publishPhase, setPublishPhase] = useState<PublishPhase>('idle');
  const [publishError, setPublishError] = useState<string | null>(null);
  const [publishedBugs, setPublishedBugs] = useState<{ scenario: string; issue_key: string; story_key?: string }[]>(
    []
  );
  const [publishedBugsDetailOpen, setPublishedBugsDetailOpen] = useState(false);
  const [liveFlat, setLiveFlat] = useState<FlatLogRow[]>([]);
  const [parserRunning, setParserRunning] = useState(0);
  const parserRef = useRef(createScenarioParser());
  const runAbortRef = useRef<AbortController | null>(null);

  const lastMergedReportRef = useRef<unknown>(null);
  /** Per-scenario-report-key consumer retries consumed (cap 2) for rebuilding failedRows after merges. */
  const retryLedgerRef = useRef<Map<string, number>>(new Map());
  const retryAbortRef = useRef<AbortController | null>(null);
  const retryQueueRef = useRef<RetryQueuedJob[]>([]);
  const retryDrainLockedRef = useRef(false);
  /** Scenarios waiting on a Behave retry stream (keeps row visible in the failed list). */
  const retryPendingScenarioKeysRef = useRef<Set<string>>(new Set());
  const [retryPendingBump, setRetryPendingBump] = useState(0);
  const [retryExecuting, setRetryExecuting] = useState(false);

  const [elapsedMs, setElapsedMs] = useState(0);
  const runStartedAtRef = useRef<number | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const finalElapsedRef = useRef<number>(0);

  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const liveFlatRef = useRef<FlatLogRow[]>([]);
  const failedRowsRef = useRef<FailedRow[]>([]);
  const passedCountRef = useRef(0);
  const failedCountRef = useRef(0);
  const passedLabelsRef = useRef<string[]>([]);
  const liveFailedLabelsRef = useRef<string[]>([]);
  const progressPctRef = useRef(0);

  liveFlatRef.current = liveFlat;
  failedRowsRef.current = failedRows;
  passedCountRef.current = passedCountDisplay;
  failedCountRef.current = failedCountDisplay;
  passedLabelsRef.current = passedDetailLabels;
  liveFailedLabelsRef.current = liveFailedLabels;
  progressPctRef.current = progressPct;

  const buildExecuteSnapshot = useCallback(
    (elapsedOverride: number, phaseValue: PersistedExecuteStepSnapshot['phase'] = 'complete'): PersistedExecuteStepSnapshot => ({
      phase: phaseValue,
      progressPct: phaseValue === 'complete' ? 100 : progressPctRef.current,
      elapsedMs: elapsedOverride,
      queuedCount,
      passedCountDisplay: passedCountRef.current,
      failedCountDisplay: failedCountRef.current,
      passedDetailLabels: [...passedLabelsRef.current],
      liveFailedLabels: [...liveFailedLabelsRef.current],
      liveFlat: trimExecuteLogLines(liveFlatRef.current),
      failedRows: failedRowsRef.current.map((row) => ({ ...row })),
      publishPhase,
      publishedBugs,
    }),
    [queuedCount, publishPhase, publishedBugs]
  );

  const finalizeExecutionDuration = useCallback(async (sid: string): Promise<number> => {
    const clientElapsed =
      (runStartedAtRef.current ? Date.now() - runStartedAtRef.current : 0) || finalElapsedRef.current || elapsedMs;
    const meta = await fetchSessionRunMeta(sid);
    return durationMsFromRunMeta(meta, clientElapsed);
  }, [elapsedMs]);

  const persistExecutionSnapshotNow = useCallback(
    async (elapsedOverride: number) => {
      const sid = (sessionId || '').trim();
      if (!sid) return;
      progressPctRef.current = 100;
      setProgressPct(100);
      const snap = buildExecuteSnapshot(elapsedOverride, 'complete');
      await commitExecuteStepSnapshot(sid, snap);
    },
    [sessionId, buildExecuteSnapshot]
  );

  useEffect(() => {
    return () => {
      timersRef.current.forEach(clearTimeout);
      if (tickRef.current) clearInterval(tickRef.current);
      runAbortRef.current?.abort();
      retryAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (publishPhase !== 'success') {
      setPublishedBugsDetailOpen(false);
    }
  }, [publishPhase]);

  useEffect(() => {
    if (phase === 'idle') {
      const saved = useOrchestrationStore.getState().executeStepSnapshot;
      if (saved?.phase === 'complete') {
        return;
      }
      setElapsedMs(0);
      finalElapsedRef.current = 0;
      runStartedAtRef.current = null;
      if (tickRef.current) {
        clearInterval(tickRef.current);
        tickRef.current = null;
      }
      return;
    }

    if (phase === 'running') {
      runStartedAtRef.current = Date.now();
      if (tickRef.current) clearInterval(tickRef.current);
      tickRef.current = setInterval(() => {
        if (runStartedAtRef.current) {
          setElapsedMs(Date.now() - runStartedAtRef.current);
        }
      }, 100);
      return () => {
        if (tickRef.current) clearInterval(tickRef.current);
        tickRef.current = null;
      };
    }

    if (phase === 'complete') {
      if (tickRef.current) {
        clearInterval(tickRef.current);
        tickRef.current = null;
      }
      if (runStartedAtRef.current) {
        finalElapsedRef.current = Date.now() - runStartedAtRef.current;
        setElapsedMs(finalElapsedRef.current);
      }
    }
  }, [phase]);

  const executionComplete = phase === 'complete';
  const isRunning = phase === 'running';
  const executionRestoredRef = useRef(false);

  const hydrateFromBehaveSnapshot = useCallback(
    (rep: unknown) => {
      lastMergedReportRef.current = rep;
      setReportData(rep);
      const feats = getBehaveFeatureList(rep);
      const cur = useOrchestrationStore.getState().bulkHierarchy;
      if (Array.isArray(cur) && cur.length > 0 && feats.length > 0) {
        setBulkHierarchy(mergeTestExecutionIntoHierarchy(cur, feats));
      }
      const agg = aggregateScenarioStats(feats);
      setFailedRows(failedRowsFromReport(rep, retryLedgerRef.current));
      setPassedDetailLabels(listScenarioLabelsFromBehaveReport(rep, 'passed'));
      setLiveFailedLabels([]);
      setPassedCountDisplay(agg.passed);
      setFailedCountDisplay(agg.failed);
    },
    [setBulkHierarchy, setReportData]
  );

  const applyPersistedExecuteSnapshot = useCallback((snap: PersistedExecuteStepSnapshot) => {
    const progress = snap.phase === 'complete' ? 100 : snap.progressPct;
    setPhase(snap.phase);
    setProgressPct(progress);
    progressPctRef.current = progress;
    setElapsedMs(snap.elapsedMs);
    finalElapsedRef.current = snap.elapsedMs;
    setQueuedCount(snap.queuedCount);
    setPassedCountDisplay(snap.passedCountDisplay);
    setFailedCountDisplay(snap.failedCountDisplay);
    setPassedDetailLabels(snap.passedDetailLabels);
    setLiveFailedLabels(snap.liveFailedLabels);
    setLiveFlat(snap.liveFlat as FlatLogRow[]);
    setFailedRows(snap.failedRows as FailedRow[]);
    setParserRunning(0);
    setRunningScenarioLabel(null);
    if (snap.publishPhase) setPublishPhase(snap.publishPhase);
    if (snap.publishedBugs) setPublishedBugs(snap.publishedBugs);
  }, []);

  /** Restore completed execution UI when resuming a session or navigating back from later steps. */
  useEffect(() => {
    if (executionRestoredRef.current || phase === 'running') return;
    const sid = (sessionId || '').trim();
    if (!sid) return;

    let cancelled = false;
    void (async () => {
      let snap = useOrchestrationStore.getState().executeStepSnapshot;
      if (snap?.phase === 'complete') {
        if (cancelled) return;
        const meta = await fetchSessionRunMeta(sid);
        if (cancelled) return;
        const elapsed = durationMsFromRunMeta(meta, snap.elapsedMs || 0);
        snap = {
          ...snap,
          elapsedMs: elapsed > 0 ? elapsed : snap.elapsedMs,
          progressPct: 100,
        };
        applyPersistedExecuteSnapshot(snap);
        executionRestoredRef.current = true;
        return;
      }

      if (phase !== 'idle') return;

      let rep = useOrchestrationStore.getState().reportData ?? reportData;
      if (!rep) {
        rep = await fetchLatestReport(sid);
        if (cancelled || !rep) return;
        setReportData(rep);
      }

      const feats = getBehaveFeatureList(rep);
      if (feats.length === 0) return;

      hydrateFromBehaveSnapshot(rep);
      const meta = await fetchSessionRunMeta(sid);
      if (cancelled) return;

      const duration = durationMsFromRunMeta(
        meta,
        finalElapsedRef.current || elapsedMs
      );
      if (duration > 0) {
        setElapsedMs(duration);
        finalElapsedRef.current = duration;
      }

      const stdout = String(meta?.stdout || '').trim();
      if (stdout) {
        setLiveFlat(liveFlatFromStdout(stdout, inferLogKind) as FlatLogRow[]);
      }

      setQueuedCount(0);
      setParserRunning(0);
      setProgressPct(100);
      progressPctRef.current = 100;
      setPhase('complete');
      void persistExecutionSnapshotNow(duration > 0 ? duration : finalElapsedRef.current || elapsedMs);
      executionRestoredRef.current = true;
    })();

    return () => {
      cancelled = true;
    };
  }, [
    sessionId,
    reportData,
    executeStepSnapshot,
    phase,
    applyPersistedExecuteSnapshot,
    hydrateFromBehaveSnapshot,
    setReportData,
    persistExecutionSnapshotNow,
  ]);

  /** Persist execute snapshot when leaving step 5 (e.g. advancing to retest). */
  useEffect(() => {
    return () => {
      const sid = (sessionId || '').trim();
      if (!sid || phase !== 'complete') return;
      const elapsed = finalElapsedRef.current || elapsedMs;
      void persistExecutionSnapshotNow(elapsed);
    };
  }, [sessionId, phase, elapsedMs, persistExecutionSnapshotNow]);

  /** Re-persist execute snapshot when publish state changes after completion. */
  useEffect(() => {
    if (phase !== 'complete') return;
    const sid = (sessionId || '').trim();
    if (!sid) return;
    const elapsed = finalElapsedRef.current || elapsedMs;
    if (elapsed <= 0) return;
    void persistExecutionSnapshotNow(elapsed);
  }, [phase, sessionId, elapsedMs, publishPhase, publishedBugs, persistExecutionSnapshotNow]);

  const resolvedRunStoryId = useMemo(
    () => (storiesGeneratedForRun[0] || (primaryJiraIssueKey || '').trim()),
    [storiesGeneratedForRun, primaryJiraIssueKey]
  );

  const effectiveJiraProjectKey = useMemo(() => {
    const raw = (wizardProjectId || '').trim();
    const fromWizard = raw && raw !== '_none' && looksLikeJiraProjectKey(raw) ? raw : '';
    const fromStory = projectKeyFromIssueKey((resolvedRunStoryId || '').trim()) || '';
    return fromWizard || fromStory;
  }, [wizardProjectId, resolvedRunStoryId]);

  const boardIdFromWizard = useMemo(() => {
    const raw = (wizardProjectId || '').trim();
    if (!raw || raw === '_none' || !looksLikeJiraProjectKey(raw)) return null;
    const b = wizardPrimaryJiraBoardId;
    return typeof b === 'number' && Number.isFinite(b) && b > 0 ? b : null;
  }, [wizardProjectId, wizardPrimaryJiraBoardId]);

  const [lazyJiraBoardId, setLazyJiraBoardId] = useState<number | null>(null);

  useEffect(() => {
    const epic = (wizardEpicKey || '').trim();
    if (epic && projectKeyFromIssueKey(epic)) {
      setLazyJiraBoardId(null);
      return;
    }
    if (boardIdFromWizard != null) {
      setLazyJiraBoardId(null);
      return;
    }
    const envRaw = import.meta.env.VITE_JIRA_SITE_URL;
    const envSite = typeof envRaw === 'string' ? envRaw.trim().replace(/\/$/, '') : '';
    const site = ((jiraSiteUrl || '').trim().replace(/\/$/, '') || envSite).trim();
    const pk = effectiveJiraProjectKey;
    if (!site || !pk) {
      setLazyJiraBoardId(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const { primaryBoardId, sprints } = await fetchJiraActiveSprints(pk, jiraAccessToken);
        const board = pickJiraPrimaryBoardId(primaryBoardId, sprints);
        if (!cancelled) setLazyJiraBoardId(board);
      } catch {
        if (!cancelled) setLazyJiraBoardId(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [boardIdFromWizard, jiraSiteUrl, jiraAccessToken, effectiveJiraProjectKey, wizardEpicKey]);

  const jiraExternalLink = useMemo(() => {
    const envRaw = import.meta.env.VITE_JIRA_SITE_URL;
    const envSite = typeof envRaw === 'string' ? envRaw.trim().replace(/\/$/, '') : '';
    const site = ((jiraSiteUrl || '').trim().replace(/\/$/, '') || envSite).trim();
    if (!site) return null;
    const epic = (wizardEpicKey || '').trim();
    if (epic && projectKeyFromIssueKey(epic)) {
      return {
        href: jiraIssueBrowseUrl(site, epic),
        title: 'Open the selected epic in Jira in a new tab',
        label: 'Go to Jira Epic',
      } as const;
    }
    const key = effectiveJiraProjectKey;
    if (!key) return null;
    const boardId = boardIdFromWizard ?? lazyJiraBoardId;
    return {
      href: jiraSoftwareProjectBoardUrl(site, key, boardId),
      title: 'Open this project in Jira in a new tab',
      label: 'Go to Jira Project',
    } as const;
  }, [jiraSiteUrl, wizardEpicKey, effectiveJiraProjectKey, boardIdFromWizard, lazyJiraBoardId]);

  const statsScenarioTotal = useMemo(() => {
    const n = parseInt(String(stats.scenarios).replace(/\D/g, ''), 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [stats.scenarios]);

  const hierarchyScenarioTotal = useMemo(
    () =>
      storiesGeneratedForRun.reduce((sum, id) => sum + aggregateScenarioCountForStory(bulkHierarchy, id), 0),
    [bulkHierarchy, storiesGeneratedForRun]
  );

  const executionTotal = useMemo(() => {
    if (hierarchyScenarioTotal > 0) return Math.max(hierarchyScenarioTotal, statsScenarioTotal);
    return statsScenarioTotal;
  }, [hierarchyScenarioTotal, statsScenarioTotal]);

  const plannedScenarioLabels = useMemo(() => {
    const labels: string[] = [];
    for (const id of storiesGeneratedForRun) {
      labels.push(...listPlannedScenarioLabelsForStory(bulkHierarchy, id));
    }
    return labels;
  }, [bulkHierarchy, storiesGeneratedForRun]);

  const queuedScenarioLabels = useMemo(() => {
    if (queuedCount <= 0) return [];
    if (!plannedScenarioLabels.length) return [];
    const done = new Set<string>();
    for (const x of passedDetailLabels) done.add(normScenarioLabel(x));
    for (const x of liveFailedLabels) done.add(normScenarioLabel(x));
    for (const f of failedRows) done.add(normScenarioLabel(f.title));
    const running = runningScenarioLabel ? normScenarioLabel(runningScenarioLabel) : '';
    return plannedScenarioLabels.filter((l) => {
      const n = normScenarioLabel(l);
      return !done.has(n) && n !== running;
    });
  }, [
    queuedCount,
    plannedScenarioLabels,
    passedDetailLabels,
    liveFailedLabels,
    failedRows,
    runningScenarioLabel,
    retryExecuting,
  ]);

  /** Serial Behave rerun queue (Execute step retries). Duplicate Gherkin scenario titles across `.feature` files collide on `-n` filters, same as Behave. */
  const startRetryDrainIfIdle = () => {
    if (retryDrainLockedRef.current) return;
    const sid = (sessionId || '').trim();
    if (!sid) return;
    const { storyTestUrls: stUrls, apiBaseUrl: storeApi } = useOrchestrationStore.getState();
    const hier = useOrchestrationStore.getState().bulkHierarchy;
    retryDrainLockedRef.current = true;
    setRetryExecuting(true);
    void (async () => {
      try {
        while (retryQueueRef.current.length > 0) {
          retryAbortRef.current?.abort();
          retryAbortRef.current = new AbortController();
          const signal = retryAbortRef.current.signal;

          const batch: RetryQueuedJob[] = [];
          while (retryQueueRef.current.length > 0) {
            batch.push(retryQueueRef.current.shift()!);
          }

          const releasePendingForBatch = () => {
            let changed = false;
            for (const j of batch) {
              if (retryPendingScenarioKeysRef.current.delete(j.scenarioReportKey)) changed = true;
            }
            if (changed) setRetryPendingBump((x) => x + 1);
          };

          const storyOrder = new Map(storiesGeneratedForRun.map((k, i) => [k, i]));
          const jobsByStory = new Map<string, RetryQueuedJob[]>();
          for (const job of batch) {
            const base = job.scenarioReportKey.split('\u0000')[0] || '';
            const sk =
              storyKeyForFeatureBasename(hier, base) ||
              (resolvedRunStoryId || '').trim() ||
              storiesGeneratedForRun[0] ||
              '';
            if (!jobsByStory.has(sk)) jobsByStory.set(sk, []);
            jobsByStory.get(sk)!.push(job);
          }

          const orderedStoryKeys = [...jobsByStory.keys()].sort(
            (a, b) => (storyOrder.get(a) ?? 999) - (storyOrder.get(b) ?? 999)
          );

          let abortRetryWhile = false;

          for (const groupStoryKey of orderedStoryKeys) {
            const groupJobs = jobsByStory.get(groupStoryKey)!;
            const groupApi = resolveStoryTestingUrl(groupStoryKey, stUrls, storeApi);
            if (!groupApi) {
              setLiveFlat((prev) => [
                ...prev,
                {
                  epicKey: 'BEHAVE',
                  epicTitle: 'Behave test run',
                  t: formatLogTime(),
                  kind: 'fail',
                  msg: `[retry] No SUT URL for story ${groupStoryKey}. Set it in step 3 (Generate Test Cases).`,
                },
              ]);
              continue;
            }

            const batchBehaveNames: string[] = [];
            const seenLower = new Set<string>();
            for (const job of groupJobs) {
              const n = job.behaveScenarioName.trim();
              if (!n) continue;
              const kl = n.toLowerCase();
              if (seenLower.has(kl)) continue;
              seenLower.add(kl);
              batchBehaveNames.push(n);
            }
            if (batchBehaveNames.length === 0) continue;

            const batchDiag = groupJobs.map((j) => j.displayId).join(', ');
            parserRef.current = createScenarioParser();
            const totalScenarios = batchBehaveNames.length;
            setQueuedCount(totalScenarios);
            setPassedCountDisplay(0);
            setFailedCountDisplay(0);
            setParserRunning(0);
            setProgressPct(0);
            setLiveFailedLabels([]);
            setPassedDetailLabels([]);

            try {
              setLiveFlat((prev) => [
                ...prev,
                {
                  epicKey: 'BEHAVE',
                  epicTitle: 'Behave test run',
                  t: formatLogTime(),
                  kind: 'info',
                  msg: `[retry] Story ${groupStoryKey} → POST ${bffAbsoluteUrl('/api/qa/run-tests/stream')} — scenario_filters=${batchBehaveNames.map((x) => `"${x}"`).join(', ')} — SUT ${groupApi}`,
                },
              ]);

              await streamRunTests({
                sessionId: sid,
                apiBaseUrl: groupApi,
                storyIds: [groupStoryKey],
                storyId: groupStoryKey,
                scenarioNames: batchBehaveNames,
                signal,
                accessToken: jiraAccessToken,
                onLog: (channel, line) => {
                  parserRef.current.onLine(lineForScenarioParser(line));
                  const st = parserRef.current.state;
                  const cap =
                    totalScenarios > 0 && st.summaryScenarioCap > 0
                      ? Math.min(totalScenarios, st.summaryScenarioCap)
                      : totalScenarios;
                  const run = st.active || st.stepPulse ? 1 : 0;
                  const done = st.completedPass + st.completedFail;
                  const queued = cap > 0 ? Math.max(0, cap - done - run) : 0;
                  setQueuedCount(queued);
                  setPassedCountDisplay(st.completedPass);
                  setFailedCountDisplay(st.completedFail);
                  setParserRunning(run);
                  setPassedDetailLabels([...st.passedScenarioLabels]);
                  setLiveFailedLabels([...st.failedScenarioLabels]);
                  setRunningScenarioLabel(runningLabelFromParserState(st));
                  if (cap > 0) {
                    setProgressPct(Math.min(99, Math.round(((done + run) / cap) * 100)));
                  } else {
                    setProgressPct((p) => Math.min(95, p + 1));
                  }
                  setLiveFlat((prev) => [
                    ...prev,
                    {
                      epicKey: 'BEHAVE',
                      epicTitle: 'Behave test run',
                      t: formatLogTime(),
                      kind: inferLogKind(line, channel),
                      msg: channel === 'stderr' ? `[retry stderr] ${line}` : `[retry] ${line}`,
                    },
                  ]);
                },
              });

              parserRef.current.flush();
              const st = parserRef.current.state;
              setPassedCountDisplay(st.completedPass);
              setFailedCountDisplay(st.completedFail);
              setParserRunning(0);
              setQueuedCount(0);
              setPassedDetailLabels([...st.passedScenarioLabels]);
              setLiveFailedLabels([...st.failedScenarioLabels]);
              setRunningScenarioLabel(null);

              const patchReport = await fetchLatestReport(sid);
              if (!patchReport) {
                setLiveFlat((prev) => [
                  ...prev,
                  {
                    epicKey: 'BEHAVE',
                    epicTitle: 'Behave test run',
                    t: formatLogTime(),
                    kind: 'fail',
                    msg: `[retry] [${batchDiag}] no Behave JSON report returned after rerun (-n filters: ${batchBehaveNames.map((x) => `"${x}"`).join(', ')}).`,
                  },
                ]);
                continue;
              }

              const merged = applyBehaveReportScenarioPatch(lastMergedReportRef.current ?? patchReport, patchReport);
              lastMergedReportRef.current = merged;
              setReportData(merged);

              const features = getBehaveFeatureList(merged);
              const cur = useOrchestrationStore.getState().bulkHierarchy;
              if (Array.isArray(cur) && cur.length > 0 && features.length > 0) {
                setBulkHierarchy(mergeTestExecutionIntoHierarchy(cur, features));
              }
              const agg = aggregateScenarioStats(features);
              setFailedRows(failedRowsFromReport(merged, retryLedgerRef.current));
              setPassedDetailLabels(listScenarioLabelsFromBehaveReport(merged, 'passed'));
              setLiveFailedLabels([]);
              setPassedCountDisplay(agg.passed);
              setFailedCountDisplay(agg.failed);
              setProgressPct(100);
            } catch (e) {
              if ((e as { name?: string }).name === 'AbortError') {
                abortRetryWhile = true;
                break;
              }
              const msg = e instanceof Error ? e.message : String(e);
              setLiveFlat((prev) => [
                ...prev,
                {
                  epicKey: 'BEHAVE',
                  epicTitle: 'Behave test run',
                  t: formatLogTime(),
                  kind: 'fail',
                  msg: `[retry] [${batchDiag}] streamed run failed (${batchBehaveNames.map((x) => `"${x}"`).join(', ')}): ${msg}`,
                },
              ]);
              const patchReportErr = await fetchLatestReport(sid).catch(() => null);
              if (patchReportErr && lastMergedReportRef.current != null) {
                const merged = applyBehaveReportScenarioPatch(lastMergedReportRef.current, patchReportErr);
                lastMergedReportRef.current = merged;
                const features = getBehaveFeatureList(merged);
                const agg = aggregateScenarioStats(features);
                setFailedRows(failedRowsFromReport(merged, retryLedgerRef.current));
                setPassedCountDisplay(agg.passed);
                setFailedCountDisplay(agg.failed);
              }
            }
          }

          releasePendingForBatch();
          if (abortRetryWhile) break;
        }
      } finally {
        retryDrainLockedRef.current = false;
        setQueuedCount(0);
        setParserRunning(0);
        setRunningScenarioLabel(null);
        if (retryQueueRef.current.length > 0) {
          startRetryDrainIfIdle();
        } else {
          setRetryExecuting(false);
          setQueuedCount(0);
        }
      }
    })();
  };

  const groupedLogs = useMemo(() => {
    if (liveFlat.length > 0) return groupLinesForDisplay(liveFlat);
    return [];
  }, [liveFlat]);

  const runningCount = (isRunning || retryExecuting) ? parserRunning : 0;

  const enqueueFailedScenarioRetry = (row: FailedRow) => {
    if (!executionComplete || row.retryCount >= 2) return;
    const sid = (sessionId || '').trim();
    const base = row.scenarioReportKey.split('\u0000')[0] || '';
    const storyKey =
      storyKeyForFeatureBasename(bulkHierarchy, base) || (resolvedRunStoryId || '').trim();
    const url = resolveStoryTestingUrl(storyKey, storyTestUrls, apiBaseUrl);
    if (!sid || !url) return;
    const nm = row.behaveScenarioName.trim();
    if (!nm) return;

    if (retryPendingScenarioKeysRef.current.has(row.scenarioReportKey)) return;

    const nextLedger = Math.min(2, (retryLedgerRef.current.get(row.scenarioReportKey) ?? 0) + 1);
    retryLedgerRef.current.set(row.scenarioReportKey, nextLedger);

    retryPendingScenarioKeysRef.current.add(row.scenarioReportKey);
    setRetryPendingBump((x) => x + 1);

    setRetryLogLines((prev) => [
      ...prev,
      {
        epicKey: 'BEHAVE',
        msg: `[retry queue] ${row.id} (${row.title}) attempt ${nextLedger}/2 — Behave -n "${nm}"`,
      },
    ]);

    retryQueueRef.current.push({
      behaveScenarioName: nm,
      scenarioReportKey: row.scenarioReportKey,
      displayId: row.id,
    });

    startRetryDrainIfIdle();
  };

  const handleStartExecution = () => {
    retryAbortRef.current?.abort();
    retryAbortRef.current = null;
    retryQueueRef.current.length = 0;
    retryLedgerRef.current.clear();
    retryDrainLockedRef.current = false;
    lastMergedReportRef.current = null;
    setRetryExecuting(false);
    retryPendingScenarioKeysRef.current.clear();
    setRetryPendingBump((x) => x + 1);

    runAbortRef.current?.abort();
    runAbortRef.current = new AbortController();
    const signal = runAbortRef.current.signal;

    setProgressPct(0);
    setQueuedCount(0);
    setPassedCountDisplay(0);
    setFailedCountDisplay(0);
    setFailedRows([]);
    setPassedDetailLabels([]);
    setLiveFailedLabels([]);
    setRunningScenarioLabel(null);
    setRetryLogLines([]);
    setLiveFlat([]);
    setParserRunning(0);
    setPublishPhase('idle');
    setPublishError(null);
    setPublishedBugs([]);
    parserRef.current = createScenarioParser();

    if (storiesGeneratedForRun.length === 0) {
      setLiveFlat([
        {
          epicKey: 'BEHAVE',
          epicTitle: 'Behave test run',
          t: formatLogTime(),
          kind: 'fail',
          msg: 'No stories with generated tests to execute. Finish generation (step 3) for your selected stories or set a primary Jira issue key.',
        },
      ]);
      setPhase('complete');
      setProgressPct(100);
      return;
    }

    for (const sk of storiesGeneratedForRun) {
      const u = testingUrlByStory[sk];
      if (!u) {
        setLiveFlat([
          {
            epicKey: 'BEHAVE',
            epicTitle: 'Behave test run',
            t: formatLogTime(),
            kind: 'fail',
            msg: `SUT endpoint URL is required for story ${sk}. Set it in step 3 (Generate Test Cases), or configure a default API base URL in orchestration settings.`,
          },
        ]);
        setPhase('complete');
        setProgressPct(100);
        return;
      }
    }

    setPhase('running');

    const totalScenarios = executionTotal;
    if (totalScenarios > 0) {
      setQueuedCount(totalScenarios);
      setPassedCountDisplay(0);
      setFailedCountDisplay(0);
      setParserRunning(0);
      setProgressPct(0);
    }

    void (async () => {
      const runSequential = usePerStorySequentialRuns;

      try {
        let consolidatedReport: unknown | null = null;
        let scenarioOffset = 0;
        const unifiedUrl = testingUrlByStory[storiesGeneratedForRun[0]];

        let runnerAccountId: string | undefined;
        let runnerDisplayName: string | undefined;
        if (jiraAccessToken?.trim()) {
          try {
            const me = await fetchJiraMyself(jiraAccessToken);
            if (typeof me.accountId === 'string' && me.accountId.trim()) {
              runnerAccountId = me.accountId.trim();
            }
            if (typeof me.displayName === 'string' && me.displayName.trim()) {
              runnerDisplayName = me.displayName.trim();
            }
          } catch {
            /* runner attribution is best-effort */
          }
        }
        const dbRunOpts = {
          accessToken: jiraAccessToken,
          runnerAccountId,
          runnerDisplayName,
        };

        const attachOnLog = (streamTotal: number) => (channel: 'stdout' | 'stderr', line: string) => {
          parserRef.current.onLine(lineForScenarioParser(line));
          const st = parserRef.current.state;
          const cap =
            streamTotal > 0 && st.summaryScenarioCap > 0
              ? Math.min(streamTotal, st.summaryScenarioCap)
              : streamTotal;
          const run = (st.active || st.stepPulse) ? 1 : 0;
          const done = st.completedPass + st.completedFail;
          const queued = cap > 0 ? Math.max(0, cap - done - run) : 0;
          setQueuedCount(queued);
          setPassedCountDisplay(st.completedPass);
          setFailedCountDisplay(st.completedFail);
          setParserRunning(run);
          setPassedDetailLabels([...st.passedScenarioLabels]);
          setLiveFailedLabels([...st.failedScenarioLabels]);
          setRunningScenarioLabel(runningLabelFromParserState(st));
          if (runSequential && totalScenarios > 0) {
            const gDone = scenarioOffset + done + run;
            setProgressPct(Math.min(99, Math.round((gDone / totalScenarios) * 100)));
          } else if (cap > 0) {
            setProgressPct(Math.min(99, Math.round(((done + run) / cap) * 100)));
          } else {
            setProgressPct((p) => Math.min(95, p + 1));
          }
          setLiveFlat((prev) => [
            ...prev,
            {
              epicKey: 'BEHAVE',
              epicTitle: 'Behave test run',
              t: formatLogTime(),
              kind: inferLogKind(line, channel),
              msg: channel === 'stderr' ? `[stderr] ${line}` : line,
            },
          ]);
        };

        if (!runSequential) {
          await streamRunTests({
            sessionId,
            apiBaseUrl: unifiedUrl,
            storyIds: storiesGeneratedForRun,
            storyId: resolvedRunStoryId || undefined,
            signal,
            onLog: attachOnLog(totalScenarios),
            ...dbRunOpts,
          });

          parserRef.current.flush();
          const stDone = parserRef.current.state;
          setPassedCountDisplay(stDone.completedPass);
          setFailedCountDisplay(stDone.completedFail);
          setParserRunning(0);
          setQueuedCount(0);
          setPassedDetailLabels([...stDone.passedScenarioLabels]);
          setLiveFailedLabels([...stDone.failedScenarioLabels]);
          setRunningScenarioLabel(null);

          consolidatedReport = await fetchLatestReport(sessionId);
          if (consolidatedReport) hydrateFromBehaveSnapshot(consolidatedReport);
        } else {
          for (const sk of storiesGeneratedForRun) {
            if (signal.aborted) break;
            const url = testingUrlByStory[sk];
            const capStory = Math.max(1, aggregateScenarioCountForStory(bulkHierarchy, sk));

            setLiveFlat((prev) => [
              ...prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Behave test run',
                t: formatLogTime(),
                kind: 'info',
                msg: `[execute] Story ${sk} → SUT ${url} (sequential run; Behave uses one API_BASE_URL per process).`,
              },
            ]);

            parserRef.current = createScenarioParser();

            await streamRunTests({
              sessionId,
              apiBaseUrl: url,
              storyIds: [sk],
              storyId: sk,
              signal,
              onLog: attachOnLog(capStory),
              ...dbRunOpts,
            });

            parserRef.current.flush();
            const stEnd = parserRef.current.state;
            scenarioOffset += stEnd.completedPass + stEnd.completedFail;
            setPassedCountDisplay(stEnd.completedPass);
            setFailedCountDisplay(stEnd.completedFail);
            setParserRunning(0);
            setQueuedCount(0);
            setPassedDetailLabels([...stEnd.passedScenarioLabels]);
            setLiveFailedLabels([...stEnd.failedScenarioLabels]);
            setRunningScenarioLabel(null);

            const latest = await fetchLatestReport(sessionId);
            if (latest) {
              consolidatedReport =
                consolidatedReport == null
                  ? latest
                  : mergeBehaveReportsConcatFeatures(consolidatedReport, latest);
              hydrateFromBehaveSnapshot(consolidatedReport);
            }
          }
        }

        const queuedScenarioTitlesGap = consolidatedReport
          ? pendingScenarioTitlesNotInBehaveReport(consolidatedReport, plannedScenarioLabels)
          : [];
        if (!signal.aborted && queuedScenarioTitlesGap.length > 0) {
          if (!runSequential) {
            setLiveFlat((prev) => [
              ...prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Behave test run',
                t: formatLogTime(),
                kind: 'info',
                msg: `[suite follow-up] ${queuedScenarioTitlesGap.length} queued planner scenario(s) absent from Behave JSON → POST ${bffAbsoluteUrl('/api/qa/run-tests/stream')} with ${queuedScenarioTitlesGap.map((x) => `-n "${x}"`).join(', ')}. SUT (${unifiedUrl}).`,
              },
            ]);

            parserRef.current = createScenarioParser();
            const followTotal = queuedScenarioTitlesGap.length;
            setQueuedCount(followTotal);
            setPassedCountDisplay(0);
            setFailedCountDisplay(0);
            setProgressPct(0);

            await streamRunTests({
              sessionId,
              apiBaseUrl: unifiedUrl,
              storyIds: storiesGeneratedForRun,
              storyId: resolvedRunStoryId || undefined,
              scenarioNames: queuedScenarioTitlesGap,
              signal,
              ...dbRunOpts,
              onLog: (channel, line) => {
                parserRef.current.onLine(lineForScenarioParser(line));
                const pst = parserRef.current.state;
                const cap =
                  followTotal > 0 && pst.summaryScenarioCap > 0
                    ? Math.min(followTotal, pst.summaryScenarioCap)
                    : followTotal;
                const run = pst.active || pst.stepPulse ? 1 : 0;
                const done = pst.completedPass + pst.completedFail;
                const q = cap > 0 ? Math.max(0, cap - done - run) : 0;
                setQueuedCount(q);
                setPassedCountDisplay(pst.completedPass);
                setFailedCountDisplay(pst.completedFail);
                setParserRunning(run);
                setPassedDetailLabels([...pst.passedScenarioLabels]);
                setLiveFailedLabels([...pst.failedScenarioLabels]);
                setRunningScenarioLabel(runningLabelFromParserState(pst));
                if (cap > 0) {
                  setProgressPct(Math.min(99, Math.round(((done + run) / cap) * 100)));
                }
                setLiveFlat((prev) => [
                  ...prev,
                  {
                    epicKey: 'BEHAVE',
                    epicTitle: 'Behave test run',
                    t: formatLogTime(),
                    kind: inferLogKind(line, channel),
                    msg:
                      channel === 'stderr'
                        ? `[suite follow-up stderr] ${line}`
                        : `[suite follow-up] ${line}`,
                  },
                ]);
              },
            });

            parserRef.current.flush();
            const stFu = parserRef.current.state;
            setPassedCountDisplay(stFu.completedPass);
            setFailedCountDisplay(stFu.completedFail);
            setParserRunning(0);
            setQueuedCount(0);
            setPassedDetailLabels([...stFu.passedScenarioLabels]);
            setLiveFailedLabels([...stFu.failedScenarioLabels]);
            setRunningScenarioLabel(null);

            const patchFu = await fetchLatestReport(sessionId);
            if (patchFu) {
              consolidatedReport =
                consolidatedReport != null
                  ? applyBehaveReportScenarioPatch(consolidatedReport, patchFu)
                  : patchFu;
              hydrateFromBehaveSnapshot(consolidatedReport);
            }
          } else {
            for (const sk of storiesGeneratedForRun) {
              if (signal.aborted) break;
              const titlesThis = gapScenarioTitlesForStory(queuedScenarioTitlesGap, bulkHierarchy, sk);
              if (titlesThis.length === 0) continue;
              const gapUrl = testingUrlByStory[sk];

              setLiveFlat((prev) => [
                ...prev,
                {
                  epicKey: 'BEHAVE',
                  epicTitle: 'Behave test run',
                  t: formatLogTime(),
                  kind: 'info',
                  msg: `[suite follow-up] Story ${sk}: ${titlesThis.length} scenario(s) → SUT ${gapUrl} — ${titlesThis.map((x) => `-n "${x}"`).join(', ')}`,
                },
              ]);

              parserRef.current = createScenarioParser();
              const followTotal = titlesThis.length;
              setQueuedCount(followTotal);
              setPassedCountDisplay(0);
              setFailedCountDisplay(0);
              setProgressPct(0);

              await streamRunTests({
                sessionId,
                apiBaseUrl: gapUrl,
                storyIds: [sk],
                storyId: sk,
                scenarioNames: titlesThis,
                signal,
                ...dbRunOpts,
                onLog: (channel, line) => {
                  parserRef.current.onLine(lineForScenarioParser(line));
                  const pst = parserRef.current.state;
                  const cap =
                    followTotal > 0 && pst.summaryScenarioCap > 0
                      ? Math.min(followTotal, pst.summaryScenarioCap)
                      : followTotal;
                  const run = pst.active || pst.stepPulse ? 1 : 0;
                  const done = pst.completedPass + pst.completedFail;
                  const q = cap > 0 ? Math.max(0, cap - done - run) : 0;
                  setQueuedCount(q);
                  setPassedCountDisplay(pst.completedPass);
                  setFailedCountDisplay(pst.completedFail);
                  setParserRunning(run);
                  setPassedDetailLabels([...pst.passedScenarioLabels]);
                  setLiveFailedLabels([...pst.failedScenarioLabels]);
                  setRunningScenarioLabel(runningLabelFromParserState(pst));
                  if (cap > 0) {
                    setProgressPct(Math.min(99, Math.round(((done + run) / cap) * 100)));
                  }
                  setLiveFlat((prev) => [
                    ...prev,
                    {
                      epicKey: 'BEHAVE',
                      epicTitle: 'Behave test run',
                      t: formatLogTime(),
                      kind: inferLogKind(line, channel),
                      msg:
                        channel === 'stderr'
                          ? `[suite follow-up stderr] ${line}`
                          : `[suite follow-up] ${line}`,
                    },
                  ]);
                },
              });

              parserRef.current.flush();
              const stSk = parserRef.current.state;
              setPassedCountDisplay(stSk.completedPass);
              setFailedCountDisplay(stSk.completedFail);
              setParserRunning(0);
              setQueuedCount(0);
              setPassedDetailLabels([...stSk.passedScenarioLabels]);
              setLiveFailedLabels([...stSk.failedScenarioLabels]);
              setRunningScenarioLabel(null);

              const patchFu = await fetchLatestReport(sessionId);
              if (patchFu && consolidatedReport != null) {
                consolidatedReport = applyBehaveReportScenarioPatch(consolidatedReport, patchFu);
                hydrateFromBehaveSnapshot(consolidatedReport);
              }
            }
          }
        }

        const duration = await finalizeExecutionDuration(sessionId);
        finalElapsedRef.current = duration;
        setElapsedMs(duration);
        setProgressPct(100);
        progressPctRef.current = 100;
        setPhase('complete');
        await persistExecutionSnapshotNow(duration);
        try {
          await persistWorkflowExecutionToDatabase({
            sessionId,
            jiraAccessToken,
            bulkHierarchy: useOrchestrationStore.getState().bulkHierarchy,
          });
        } catch {
          /* backend auto-persist is primary; this is a best-effort duplicate with runner */
        }
      } catch (e) {
        if ((e as { name?: string }).name === 'AbortError') return;
        const msg = e instanceof Error ? e.message : String(e);
        setLiveFlat((prev) => [
          ...prev,
          {
            epicKey: 'BEHAVE',
            epicTitle: 'Behave test run',
            t: formatLogTime(),
            kind: 'fail',
            msg: `[error] ${msg}`,
          },
        ]);
        setProgressPct(0);
        setQueuedCount(0);
        setParserRunning(0);
        setPassedDetailLabels([]);
        setLiveFailedLabels([]);
        setRunningScenarioLabel(null);
        setPhase('complete');
      }
    })();
  };

  const hasFailures = failedCountDisplay > 0 || failedRows.length > 0;

  const handlePublishBugs = useCallback(async () => {
    setPublishError(null);
    const storyKey = (resolvedRunStoryId || '').trim();
    if (!executionComplete) return;
    if (!storyKey) {
      setPublishError(
        'No user story key for this run. Set a primary Jira issue or complete generation for a story first.'
      );
      return;
    }
    if (!hasFailures) {
      setPublishError('There are no failed scenarios to publish.');
      return;
    }
    const sid = (sessionId || '').trim();
    if (!sid) {
      setPublishError('Session ID is missing.');
      return;
    }
    setPublishPhase('publishing');
    try {
      const result = await publishFailedBugsToJira({
        sessionId: sid,
        storyKey,
        accessToken: jiraAccessToken,
        behaveReport: reportData ?? undefined,
      });
      if (result.success) {
        setPublishedBugs(result.created);
        setPublishPhase('success');
        return;
      }
      const errParts: string[] = [];
      if (result.created.length > 0) {
        errParts.push(
          `Created ${result.created.length} issue(s): ${result.created.map((c) => c.issue_key).join(', ')}.`
        );
      }
      if (result.errors.length > 0) {
        errParts.push(
          result.errors
            .map((e) => [e.scenario, e.issue_key, e.error ?? ''].filter(Boolean).join(' — '))
            .join(' | ')
        );
      }
      setPublishError(errParts.join(' ') || 'Publish finished with errors.');
      setPublishPhase('idle');
    } catch (e) {
      setPublishPhase('idle');
      setPublishError(e instanceof Error ? e.message : String(e));
    }
  }, [executionComplete, resolvedRunStoryId, sessionId, jiraAccessToken, hasFailures, reportData]);

  const summaryEpicCount = bulkHierarchy.length;

  const summaryStoriesInTestCount = storiesGeneratedForRun.length;

  const summaryTestCaseCount = useMemo(() => {
    let n = storiesGeneratedForRun.reduce(
      (sum, id) => sum + aggregateScenarioCountForStory(bulkHierarchy, id),
      0
    );
    if (n <= 0) {
      const fromStats = parseInt(String(stats.scenarios).replace(/\D/g, ''), 10);
      if (Number.isFinite(fromStats) && fromStats > 0) n = fromStats;
    }
    return n;
  }, [bulkHierarchy, storiesGeneratedForRun, stats.scenarios]);

  const summaryBugsAfterExecution = executionComplete
    ? Math.max(failedRows.length, failedCountDisplay)
    : 0;

  const firstStoryForZip = (primaryJiraIssueKey || '').trim() || completedStoryIdsForRun(bulkHierarchy)[0] || '';
  const featureZipHref =
    sessionId && firstStoryForZip
      ? apiUrl(
          `/api/features/download/all?session_id=${encodeURIComponent(sessionId)}&story_id=${encodeURIComponent(
            firstStoryForZip
          )}`
        )
      : null;

  return (
    <div className="flex flex-col gap-8 min-w-0 pb-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1 min-w-0 flex-1">
          <h3 className="text-xl font-semibold text-foreground tracking-tight">Execute Test Suite</h3>
          <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
            Runs automated tests for the user stories selected in step 3.
          </p>
          {storiesGeneratedForRun.length > 0 ? (
            <div
              className={cn(
                'mt-3 rounded-lg border border-border/60 dark:border-border bg-muted/15 dark:bg-black/20',
                'px-3 py-3 space-y-2 max-w-2xl'
              )}
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                SUT endpoints (from step 3)
              </p>
              <ul className="space-y-2 text-xs text-foreground m-0 list-none p-0">
                {storiesGeneratedForRun.map((sk) => (
                  <li key={sk} className="leading-snug">
                    <span className="font-mono font-semibold text-[#d4a574]">{sk}</span>
                    {jiraSummaryByKey.get(sk) ? (
                      <span className="text-muted-foreground"> — {jiraSummaryByKey.get(sk)}</span>
                    ) : null}
                    <div className="mt-0.5 font-mono text-[11px] text-foreground/90 break-all">
                      {testingUrlByStory[sk] || (
                        <span className="text-destructive">Missing URL — set in Generate Test Cases</span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center shrink-0">
          <div
            className={cn(
              'rounded-xl border border-border/70 bg-black/20 dark:bg-black/35 px-4 py-3 min-w-[140px]',
              'shadow-inner'
            )}
          >
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Execution time</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-[#d4a574]">{formatElapsed(elapsedMs)}</p>
            <p className="text-[10px] text-muted-foreground mt-0.5">
              {phase === 'idle' ? 'Starts when you run' : executionComplete ? 'Final duration' : 'Live'}
            </p>
          </div>
          <Button
            type="button"
            variant={phase === 'idle' ? 'default' : 'outline'}
            disabled={isRunning || executionComplete || storiesGeneratedForRun.length === 0 || !allStoriesHaveTestingUrl}
            title={
              executionComplete
                ? 'Execution finished for this run'
                : isRunning
                  ? 'Execution in progress'
                  : storiesGeneratedForRun.length === 0
                    ? 'Complete generation (step 3) for your stories or set a primary Jira issue first'
                    : !allStoriesHaveTestingUrl
                      ? 'Each story needs a SUT URL from step 3 (or a default API base URL)'
                      : undefined
            }
            onClick={handleStartExecution}
            className={cn(
              'gap-2 sm:self-center',
              phase === 'idle' && ACCENT_BTN,
              (isRunning || executionComplete) && 'border-border/70 bg-background dark:bg-black/25 opacity-90'
            )}
          >
            {isRunning ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Running…
              </>
            ) : (
              'Start Execution'
            )}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_280px] lg:gap-8 lg:items-start">
        <div className="space-y-5 min-w-0">
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">Execution Progress</span>
              <span className="text-lg font-bold tabular-nums text-[#d4a574]">{progressPct}%</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-muted/60 dark:bg-black/40 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#d4a574] transition-all duration-500"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-semibold text-foreground">Live Execution Log</p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Logs are grouped by epic so large batches stay readable—expand each epic to focus on one area.
            </p>
            <div
              className={cn(
                'rounded-lg border border-white/15 bg-[#050505] shadow-inner',
                'overflow-auto max-h-[min(420px,52vh)] min-h-[140px]'
              )}
            >
              <div className="p-3 sm:p-4 space-y-3">
                {phase === 'idle' ? (
                  <p className="font-mono text-[11px] sm:text-xs text-zinc-500 italic px-1">
                    Click &quot;Start Execution&quot; to run the suite.
                  </p>
                ) : groupedLogs.length === 0 ? (
                  <p className="font-mono text-[11px] sm:text-xs text-zinc-500 italic px-1">
                    {isRunning ? 'Waiting for Behave output…' : 'No log lines captured for this run.'}
                  </p>
                ) : (
                  <>
                    {groupedLogs.map((group) => (
                      <Collapsible
                        key={group.epicKey}
                        defaultOpen={group.epicKey === (groupedLogs[0]?.epicKey ?? '')}
                        className="rounded-md border border-white/10 bg-black/40"
                      >
                        <CollapsibleTrigger
                          className={cn(
                            'flex w-full items-center gap-2 px-3 py-2 text-left font-mono text-[11px] sm:text-xs',
                            'text-[#d4a574] hover:bg-white/[0.03] outline-none focus-visible:ring-2 focus-visible:ring-[#d4a574]/35',
                            'data-[state=open]:[&_.log-chevron]:rotate-90'
                          )}
                        >
                          <ChevronRight className="log-chevron h-3.5 w-3.5 shrink-0 opacity-80 transition-transform duration-200" aria-hidden />
                          <span className="font-semibold">{group.epicKey}</span>
                          <span className="text-zinc-400 font-normal truncate">{group.epicTitle}</span>
                          <span className="ml-auto tabular-nums text-zinc-500 shrink-0">{group.lines.length} lines</span>
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                          <div className="border-t border-white/10 px-3 py-2 space-y-1.5 font-mono text-[11px] sm:text-xs leading-relaxed">
                            {group.lines.map((line, i) => (
                              <div key={`${group.epicKey}-${line.t}-${i}`} className="flex flex-wrap gap-x-2 gap-y-0.5">
                                <span className="text-zinc-600 shrink-0 tabular-nums">[{line.t}]</span>
                                {line.kind === 'pass' ? (
                                  <>
                                    <span className="text-emerald-400 font-semibold shrink-0">PASS:</span>
                                    <span className="text-zinc-300">{line.msg}</span>
                                  </>
                                ) : line.kind === 'fail' ? (
                                  <>
                                    <span className="text-red-400 font-semibold shrink-0">FAIL:</span>
                                    <span className="text-zinc-300">{line.msg}</span>
                                  </>
                                ) : line.kind === 'run' ? (
                                  <>
                                    <span className="text-zinc-500 shrink-0">Running:</span>
                                    <span className="text-zinc-200">{line.msg}</span>
                                  </>
                                ) : (
                                  <span className="text-zinc-500">{line.msg}</span>
                                )}
                              </div>
                            ))}
                          </div>
                        </CollapsibleContent>
                      </Collapsible>
                    ))}
                    {retryLogLines.length > 0 && (
                      <div className="rounded-md border border-amber-500/25 bg-amber-950/20 px-3 py-2 space-y-1">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-amber-400/90">Retry queue</p>
                        {retryLogLines.map((r, i) => (
                          <p key={i} className="font-mono text-[11px] text-amber-100/90">
                            [{r.epicKey}] {r.msg}
                          </p>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-3 min-w-0 lg:pt-0">
          <p className="text-sm font-semibold text-foreground">Status Overview</p>
          <div className="grid grid-cols-1 gap-3">
            <ExpandableStatusCard
              label="Queued scenarios"
              value={queuedCount}
              defaultOpen={false}
              className="bg-zinc-800/80 text-zinc-100 dark:bg-zinc-900/90"
            >
              {queuedScenarioLabels.map((s, i) => (
                <div key={`${s}-${i}`} className="text-zinc-300 py-0.5 border-b border-white/5 last:border-0 truncate" title={s}>
                  · {s}
                </div>
              ))}
              {queuedCount > 0 && queuedScenarioLabels.length === 0 ? (
                <p className="text-zinc-400 py-1 text-xs leading-relaxed">
                  Scenario names are listed here when they exist in your generated Gherkin for this story. Until then, use the
                  live log — the queue count still reflects progress.
                </p>
              ) : null}
              {queuedCount === 0 && <p className="text-zinc-500 py-1">Nothing queued.</p>}
            </ExpandableStatusCard>

            <ExpandableStatusCard
              label="Running"
              value={runningCount}
              defaultOpen={false}
              className="bg-blue-950/70 text-blue-200 border-blue-800/30"
            >
              {runningCount > 0 && runningScenarioLabel ? (
                <div className="text-blue-100/95 py-0.5 border-b border-blue-900/30 last:border-0 truncate" title={runningScenarioLabel}>
                  ▶ {runningScenarioLabel}
                </div>
              ) : null}
              {runningCount > 0 && !runningScenarioLabel ? (
                <p className="text-blue-300/85 py-1 text-xs leading-relaxed">
                  A scenario is executing; the name appears when Behave logs a Scenario line.
                </p>
              ) : null}
              {runningCount === 0 ? (
                <p className="text-blue-400/80 py-1 text-xs">No scenario is active right now.</p>
              ) : null}
              <p className="text-[10px] text-blue-300/70 mt-1">From the live execution stream</p>
            </ExpandableStatusCard>

            <ExpandableStatusCard
              label="Passed scenarios"
              value={passedCountDisplay}
              defaultOpen={false}
              className="bg-emerald-950/55 text-emerald-300 border-emerald-800/25"
            >
              {passedDetailLabels.map((s, i) => (
                <div key={`${s}-${i}`} className="text-emerald-200/90 py-0.5 border-b border-emerald-900/30 last:border-0 truncate" title={s}>
                  ✓ {s}
                </div>
              ))}
              {passedCountDisplay > 0 && passedDetailLabels.length === 0 ? (
                <p className="text-emerald-400/85 py-1 text-xs leading-relaxed">
                  Pass counts are updating from Behave; scenario titles will appear as each scenario completes or when the
                  JSON report loads.
                </p>
              ) : null}
              {passedCountDisplay === 0 && <p className="text-emerald-500/80 py-1">No passes yet.</p>}
            </ExpandableStatusCard>

            <ExpandableStatusCard
              label="Failed scenarios"
              value={failedCountDisplay}
              defaultOpen={executionComplete}
              className="bg-red-950/55 text-red-300 border-red-900/30"
            >
              {failedRows.map((f) => {
                void retryPendingBump;
                const retryQueued = retryPendingScenarioKeysRef.current.has(f.scenarioReportKey);
                return (
                <div
                  key={f.scenarioReportKey}
                  className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-red-900/25 last:border-0"
                >
                  <span className="text-red-100/95 min-w-0">
                    <span className="font-mono text-[10px] text-red-400">{f.id}</span> · {f.title}
                    {retryQueued ? (
                      <span className="ml-2 text-[10px] text-amber-300/95">(retry queued…)</span>
                    ) : null}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={f.retryCount >= 2 || !executionComplete || retryQueued || retryExecuting}
                    title={
                      retryQueued
                        ? 'This scenario is queued for a Behave rerun'
                        : retryExecuting
                          ? 'Another retry batch is running'
                          : undefined
                    }
                    className="h-7 text-[10px] gap-1 border-red-500/40 text-red-100 hover:bg-red-950/80 shrink-0"
                    onClick={() => enqueueFailedScenarioRetry(f)}
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden />
                    {retryQueued ? 'Queued' : `Retry (${Math.max(0, 2 - f.retryCount)} left)`}
                  </Button>
                </div>
                );
              })}
              {failedRows.length === 0 &&
                liveFailedLabels.map((title, i) => (
                  <div
                    key={`live-fail-${i}-${title}`}
                    className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-red-900/25 last:border-0"
                  >
                    <span className="text-red-100/95 min-w-0 truncate" title={title}>
                      <span className="font-mono text-[10px] text-red-400">live</span> · {title}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled
                      className="h-7 text-[10px] gap-1 border-red-500/40 text-red-100/60 shrink-0"
                      title="Retry is available after the Behave JSON report is available"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden />
                      Retry
                    </Button>
                  </div>
                ))}
              {failedCountDisplay > 0 && failedRows.length === 0 && liveFailedLabels.length === 0 && (
                <p className="text-red-200/80 py-1 text-xs leading-relaxed">
                  Failures are counted from the run summary — open the Live Execution Log above for details.
                </p>
              )}
              {failedCountDisplay === 0 && failedRows.length === 0 && liveFailedLabels.length === 0 && (
                <p className="text-red-400/70 py-1">No failures.</p>
              )}
            </ExpandableStatusCard>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-[#d4a574]/35 bg-[#d4a574]/10 dark:bg-[#d4a574]/10 px-5 py-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Epics</p>
          <p className="mt-2 text-3xl font-bold tabular-nums text-[#e8c088]">{summaryEpicCount}</p>
        </div>
        <div className="rounded-xl border border-violet-500/35 bg-violet-950/35 px-5 py-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-violet-300/90">User stories in test</p>
          <p className="mt-2 text-3xl font-bold tabular-nums text-violet-100">{summaryStoriesInTestCount}</p>
        </div>
        <div className="rounded-xl border border-cyan-500/35 bg-cyan-950/30 px-5 py-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-300/90">Test cases</p>
          <p className="mt-2 text-3xl font-bold tabular-nums text-cyan-100">{summaryTestCaseCount}</p>
        </div>
        <div className="rounded-xl border border-red-500/35 bg-red-950/40 px-5 py-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-red-300/90">Bugs</p>
          <p className="mt-2 text-3xl font-bold tabular-nums text-red-100">{summaryBugsAfterExecution}</p>
        </div>
      </div>

      {publishPhase !== 'success' && (
        <div className="flex flex-col gap-3 sm:justify-start">
          <div className="flex flex-wrap items-center justify-center gap-3 sm:justify-start">
            <Button
              type="button"
              className={cn('gap-2 h-11 px-8 rounded-xl font-semibold shadow-sm', ACCENT_BTN)}
              disabled={
                !executionComplete ||
                retryExecuting ||
                publishPhase === 'publishing' ||
                !hasFailures ||
                !(resolvedRunStoryId || '').trim()
              }
              title={
                !executionComplete
                  ? 'Finish execution first'
                  : retryExecuting
                    ? 'Wait for queued scenario retries to finish'
                    : !hasFailures
                      ? 'No failed scenarios in the Behave report'
                      : !(resolvedRunStoryId || '').trim()
                        ? 'Set a user story (primary Jira key or completed generation) first'
                        : undefined
              }
              onClick={() => void handlePublishBugs()}
            >
              {publishPhase === 'publishing' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Publishing…
                </>
              ) : (
                <>
                  <Upload className="h-4 w-4 shrink-0" aria-hidden />
                  Publish bugs to Jira
                </>
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              className={cn(
                'gap-2 h-11 rounded-xl border-border/80 bg-transparent px-6 font-semibold',
                'text-foreground hover:bg-muted/40 dark:border-border dark:hover:bg-white/[0.06]'
              )}
              disabled={!jiraExternalLink}
              title={
                jiraExternalLink
                  ? jiraExternalLink.title
                  : 'Jira site or project is unknown — pick a Jira project in Execution Setup, choose an epic, complete a run with a story key, or set VITE_JIRA_SITE_URL'
              }
              onClick={() => {
                if (!jiraExternalLink) return;
                window.open(jiraExternalLink.href, '_blank', 'noopener,noreferrer');
              }}
            >
              <ExternalLink className="h-4 w-4 shrink-0" aria-hidden />
              {jiraExternalLink?.label ?? 'Open in Jira'}
            </Button>
          </div>
          {publishError ? (
            <p className="text-sm text-destructive leading-relaxed max-w-xl" role="alert">
              {publishError}
            </p>
          ) : null}
        </div>
      )}

      {publishPhase === 'success' && (
        <div className="mx-auto w-full max-w-lg rounded-2xl border border-emerald-500/45 bg-emerald-950/35 px-7 py-9 shadow-lg shadow-emerald-950/20 text-center space-y-6">
          <div className="flex flex-col items-center gap-3">
            <span
              className="flex size-12 items-center justify-center rounded-full bg-emerald-500/15 ring-1 ring-emerald-400/30"
              aria-hidden
            >
              <CircleCheck className="size-7 text-emerald-400" strokeWidth={1.75} />
            </span>
            <p className="text-balance text-lg font-semibold tracking-tight text-emerald-50">
              Bugs published to Jira successfully.
            </p>
          </div>
          {publishedBugs.length > 0 ? (
            <>
              <div className="flex justify-center">
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-xl border-emerald-500/45 bg-emerald-950/20 px-6 text-emerald-100 hover:bg-emerald-900/35 hover:text-emerald-50"
                  onClick={() => setPublishedBugsDetailOpen(true)}
                >
                  View details
                </Button>
              </div>
              <Dialog open={publishedBugsDetailOpen} onOpenChange={setPublishedBugsDetailOpen}>
                <DialogContent
                  className={cn(
                    'max-h-[90vh] gap-4 border-emerald-500/45 bg-emerald-950 text-emerald-50 shadow-xl sm:max-w-lg',
                    '[&>button]:text-emerald-200/80 [&>button]:hover:text-emerald-50 [&>button]:hover:bg-emerald-900/40'
                  )}
                >
                  <DialogHeader className="text-left">
                    <DialogTitle className="text-emerald-50">Published bugs</DialogTitle>
                  </DialogHeader>
                  <ul
                    className={cn(
                      'max-h-[min(60vh,28rem)] space-y-2 overflow-y-auto rounded-lg border border-emerald-500/30 bg-black/35 px-4 py-3',
                      'text-sm text-emerald-100/95',
                      '[scrollbar-width:thin] [scrollbar-color:rgba(16,185,129,0.55)_rgba(6,78,59,0.35)]',
                      '[&::-webkit-scrollbar]:w-2',
                      '[&::-webkit-scrollbar-track]:rounded-full [&::-webkit-scrollbar-track]:bg-emerald-950/50',
                      '[&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-emerald-600/70',
                      '[&::-webkit-scrollbar-thumb:hover]:bg-emerald-500/80'
                    )}
                  >
                    {publishedBugs.map((row) => (
                      <li key={row.issue_key} className="font-mono text-xs leading-snug sm:text-sm">
                        <span className="text-emerald-300">{row.issue_key}</span>
                        {row.story_key ? (
                          <span className="text-emerald-200/90">
                            {' '}
                            → <span className="text-emerald-50/95">{row.story_key}</span>
                          </span>
                        ) : null}
                        <span className="text-emerald-200/75"> — {row.scenario}</span>
                      </li>
                    ))}
                  </ul>
                  <DialogFooter className="sm:justify-center sm:space-x-0">
                    <DialogClose asChild>
                      <Button
                        type="button"
                        variant="outline"
                        className="rounded-xl border-emerald-500/45 bg-transparent text-emerald-100 hover:bg-emerald-900/40 hover:text-emerald-50"
                      >
                        Close
                      </Button>
                    </DialogClose>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </>
          ) : null}
        </div>
      )}

      {executionComplete ? (
        <>
          <div className="rounded-xl border border-border/60 bg-card/60 dark:bg-black/25 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <p className="text-sm font-semibold text-foreground">Excel mapping</p>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Test case IDs ↔ Jira issue keys for bulk attach (CSV).
              </p>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              {featureZipHref ? (
                <Button type="button" variant="outline" className="border-border/80 dark:bg-black/20" asChild>
                  <a href={featureZipHref} rel="noopener noreferrer">
                    Download features (zip)
                  </a>
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                className="border-border/80 dark:bg-black/20"
                onClick={downloadExcelMapping}
              >
                Download Excel mapping
              </Button>
            </div>
          </div>

          <div className="flex justify-center pt-2">
            <Button
              type="button"
              className={cn('min-w-[10rem] px-8 rounded-xl', ACCENT_BTN)}
              disabled={retryExecuting || publishPhase === 'publishing'}
              title={
                publishPhase === 'publishing'
                  ? 'Wait for publish to finish'
                  : retryExecuting
                    ? 'Wait for queued scenario retries to finish'
                    : undefined
              }
              onClick={onContinueToRetest}
            >
              Continue
            </Button>
          </div>
        </>
      ) : null}

      <footer className="flex justify-start border-t border-border/60 pt-6 dark:border-border">
        <Button
          type="button"
          variant="ghost"
          className="text-muted-foreground hover:text-foreground px-0 sm:px-4"
          onClick={onBack}
        >
          Back
        </Button>
      </footer>
    </div>
  );
}
