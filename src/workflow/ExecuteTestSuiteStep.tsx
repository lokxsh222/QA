import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type MutableRefObject } from 'react';
import { flushSync } from 'react-dom';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleCheck,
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
import { apiUrl, bffAbsoluteUrl } from '@/apiBase';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { useWizardStore } from '@/store/wizardStore';
import { persistExecutionResults, streamFrontendPocRun, streamRunTests } from '@/api/runTests';
import { isWebAppApplicationType } from '@/lib/applicationType';
import { persistWebAppRunResults } from '@/lib/webAppRunPersistence';
import { frontendPocVideoUrl } from '@/lib/frontendPocVideo';
import {
  appendRecordingRowAtEnd,
  applyRecordingToLiveFlat,
  appendLiveLogWithBoundary,
  formatLogTime,
  inferLogKind,
  lineForScenarioParser,
  openScenarioFromParserState,
  scenarioRecordingLogKind,
  type LiveLogKind,
  type PendingScenarioRecording,
} from '@/lib/liveLogUtils';
import { LiveLogLineView } from '@/workflow/LiveLogLineView';
import { buildExecutePersistFields, formatDbPersistLog } from '@/lib/executeDbPersist';
import { fetchLatestReport } from '@/api/reports';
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
  primaryGeneratedFeatureContent,
  storyKeyForFeatureBasename,
} from '@/lib/qaPipeline';
import { createScenarioParser, buildScenarioLabel } from '@/lib/behaveStreamScenarioParser';
import { completedStoryIdsForRun } from '@/lib/storyKeysEligible';
import { publishFailedBugsToJira } from '@/api/publish';
import { resolveStoryTestingUrl } from '@/lib/testingUrl';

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

interface EpicLogLine {
  t: string;
  kind: LiveLogKind;
  msg: string;
  videoUrl?: string;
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
  if (st.stepPulse && st.lastFeatureName) {
    return buildScenarioLabel(st.lastFeatureName, '…');
  }
  return null;
}

type ScenarioParserState = {
  active: boolean;
  stepPulse: boolean;
  completedPass: number;
  completedFail: number;
  summaryScenarioCap: number;
  lastFeatureName: string;
  currentScenarioTitle: string;
  passedScenarioLabels: string[];
  failedScenarioLabels: string[];
};

function effectiveStreamCap(streamTotal: number, st: ScenarioParserState): number {
  const inFlight = st.completedPass + st.completedFail + (st.active || st.stepPulse ? 1 : 0);
  if (streamTotal > 0 && st.summaryScenarioCap > 0) {
    return Math.max(Math.min(streamTotal, st.summaryScenarioCap), inFlight);
  }
  if (streamTotal > 0) return Math.max(streamTotal, inFlight);
  if (st.summaryScenarioCap > 0) return Math.max(st.summaryScenarioCap, inFlight);
  return inFlight;
}

function failedRowsFromParserLabels(labels: string[]): FailedRow[] {
  return labels.map((label, i) => {
    const parts = label.split(' — ');
    const scenarioName = (parts.length > 1 ? parts[parts.length - 1] : label).trim() || label;
    const scenarioReportKey = behaveScenarioReportKey('generated.feature', scenarioName);
    return {
      id: stableFailedRowId(scenarioReportKey) || `fail-${i + 1}`,
      title: label,
      behaveScenarioName: scenarioName,
      scenarioReportKey,
      retryCount: 0,
    };
  });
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

type FlatLogRow = { epicKey: string; epicTitle: string; t: string; kind: LiveLogKind; msg: string; videoUrl?: string };

function appendLiveLogRow(
  prev: FlatLogRow[],
  row: FlatLogRow,
  boundaryLine: string,
  pendingRef: MutableRefObject<PendingScenarioRecording<FlatLogRow> | null>
): FlatLogRow[] {
  const applied = appendLiveLogWithBoundary(prev, row, boundaryLine, pendingRef.current);
  pendingRef.current = applied.pending;
  return applied.rows;
}

function applyRecordingRow(
  prev: FlatLogRow[],
  row: FlatLogRow,
  scenario: string,
  pendingRef: MutableRefObject<PendingScenarioRecording<FlatLogRow> | null>
): FlatLogRow[] {
  const applied = applyRecordingToLiveFlat(prev, row, scenario, pendingRef.current);
  pendingRef.current = applied.pending;
  return applied.rows;
}

function groupLinesForDisplay(flat: FlatLogRow[]) {
  const order: string[] = [];
  const bucket = new Map<string, { epicTitle: string; lines: EpicLogLine[] }>();

  for (const row of flat) {
    const { epicKey, epicTitle, t, kind, msg, videoUrl } = row;
    if (!bucket.has(epicKey)) {
      order.push(epicKey);
      bucket.set(epicKey, { epicTitle, lines: [] });
    }
    bucket.get(epicKey)!.lines.push({ t, kind, msg, videoUrl });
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
  const stats = useOrchestrationStore((s) => s.stats);
  const reportData = useOrchestrationStore((s) => s.reportData);
  const setReportData = useOrchestrationStore((s) => s.setReportData);
  const setBulkHierarchy = useOrchestrationStore((s) => s.setBulkHierarchy);

  /** Same keys the user generated tests for in step 3 (`completed` in hierarchy); else primary Jira key fallback. */
  const storiesGeneratedForRun = useMemo(() => {
    const done = completedStoryIdsForRun(bulkHierarchy);
    if (done.length > 0) return done;
    const p = (primaryJiraIssueKey || '').trim();
    return p ? [p] : [];
  }, [bulkHierarchy, primaryJiraIssueKey]);

  /** Shared fields for Behave stream + Postgres persistence (backend uses existing tables). */
  const executeRunPersistOpts = useMemo(
    () =>
      buildExecutePersistFields({
        sessionId: sessionId || '',
        storyIds: storiesGeneratedForRun,
        primaryJiraIssueKey: primaryJiraIssueKey || '',
        jiraAccessToken,
      }),
    [sessionId, primaryJiraIssueKey, storiesGeneratedForRun, jiraAccessToken]
  );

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
  const pendingRecordingRef = useRef<PendingScenarioRecording<FlatLogRow> | null>(null);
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
  /** Wall clock when the current retry segment started (excludes idle gap before user clicks Retry). */
  const retrySegmentStartedAtRef = useRef<number | null>(null);

  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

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
    const stopTick = () => {
      if (tickRef.current) {
        clearInterval(tickRef.current);
        tickRef.current = null;
      }
    };

    if (phase === 'idle') {
      setElapsedMs(0);
      finalElapsedRef.current = 0;
      runStartedAtRef.current = null;
      retrySegmentStartedAtRef.current = null;
      stopTick();
      return;
    }

    if (phase === 'running') {
      retrySegmentStartedAtRef.current = null;
      if (!runStartedAtRef.current) {
        runStartedAtRef.current = Date.now();
      }
      stopTick();
      tickRef.current = setInterval(() => {
        if (runStartedAtRef.current) {
          setElapsedMs(Date.now() - runStartedAtRef.current);
        }
      }, 100);
      return stopTick;
    }

    if (phase === 'complete' && retryExecuting) {
      if (!retrySegmentStartedAtRef.current) {
        retrySegmentStartedAtRef.current = Date.now();
      }
      stopTick();
      tickRef.current = setInterval(() => {
        if (retrySegmentStartedAtRef.current) {
          setElapsedMs(
            finalElapsedRef.current + (Date.now() - retrySegmentStartedAtRef.current)
          );
        }
      }, 100);
      return stopTick;
    }

    if (phase === 'complete') {
      stopTick();
      if (retrySegmentStartedAtRef.current) {
        finalElapsedRef.current += Date.now() - retrySegmentStartedAtRef.current;
        retrySegmentStartedAtRef.current = null;
      } else if (runStartedAtRef.current) {
        finalElapsedRef.current = Date.now() - runStartedAtRef.current;
      }
      setElapsedMs(finalElapsedRef.current);
    }
  }, [phase, retryExecuting]);

  const executionComplete = phase === 'complete';
  const isRunning = phase === 'running';

  const resolvedRunStoryId = useMemo(
    () => (storiesGeneratedForRun[0] || (primaryJiraIssueKey || '').trim()),
    [storiesGeneratedForRun, primaryJiraIssueKey]
  );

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
            pendingRecordingRef.current = null;
            setParserRunning(0);

            try {
              const webAppRetry = isWebAppApplicationType(
                useWizardStore.getState().executionSetup.applicationType
              );

              setLiveFlat((prev) => [
                ...prev,
                {
                  epicKey: 'BEHAVE',
                  epicTitle: webAppRetry ? 'Playwright test run' : 'Behave test run',
                  t: formatLogTime(),
                  kind: 'info',
                  msg: webAppRetry
                    ? `[retry] Story ${groupStoryKey} → POST ${bffAbsoluteUrl('/api/qa/frontend-poc/run/stream')} — scenario_filters=${batchBehaveNames.map((x) => `"${x}"`).join(', ')} — SUT ${groupApi}`
                    : `[retry] Story ${groupStoryKey} → POST ${bffAbsoluteUrl('/api/qa/run-tests/stream')} — scenario_filters=${batchBehaveNames.map((x) => `"${x}"`).join(', ')} — SUT ${groupApi}`,
                },
              ]);

              const onRetryLog = (channel: 'stdout' | 'stderr', line: string) => {
                parserRef.current.onLine(lineForScenarioParser(line));
                const st = parserRef.current.state;
                const run = st.active || st.stepPulse ? 1 : 0;
                setParserRunning(run);
                setRunningScenarioLabel(runningLabelFromParserState(st));
                setLiveFlat((prev) =>
                  appendLiveLogRow(
                    prev,
                    {
                      epicKey: 'BEHAVE',
                      epicTitle: webAppRetry ? 'Playwright test run' : 'Behave test run',
                      t: formatLogTime(),
                      kind: inferLogKind(line, channel),
                      msg: channel === 'stderr' ? `[retry stderr] ${line}` : `[retry] ${line}`,
                    },
                    lineForScenarioParser(line),
                    pendingRecordingRef
                  )
                );
              };

              const onRetryVideo = (filename: string, scenario: string, contentBase64?: string) => {
                const url = contentBase64
                  ? `data:video/webm;base64,${contentBase64}`
                  : frontendPocVideoUrl(filename);
                if (!url) return;
                const st = parserRef.current.state;
                const openScenario = openScenarioFromParserState(st);
                const kind = scenario
                  ? scenarioRecordingLogKind(
                      scenario,
                      st.failedScenarioLabels,
                      st.passedScenarioLabels,
                      openScenario
                    )
                  : 'info';
                setLiveFlat((prev) =>
                  appendRecordingRowAtEnd(prev, {
                    epicKey: 'BEHAVE',
                    epicTitle: 'Playwright test run',
                    t: formatLogTime(),
                    kind,
                    msg: scenario ? `[retry] Recording · ${scenario}` : `[retry] Recording · ${filename}`,
                    videoUrl: url,
                  })
                );
              };

              let pocRetryReturncode = 0;
              if (webAppRetry) {
                const pocRetry = await streamFrontendPocRun({
                  frontendBaseUrl: groupApi,
                  generatedFeature: primaryGeneratedFeatureContent(hier, groupStoryKey),
                  scenarioNames: batchBehaveNames,
                  signal,
                  onLog: onRetryLog,
                  onVideo: onRetryVideo,
                });
                pocRetryReturncode = pocRetry.returncode;
              } else {
                const retryRun = await streamRunTests({
                  ...executeRunPersistOpts,
                  sessionId: sid,
                  apiBaseUrl: groupApi,
                  storyIds: [groupStoryKey],
                  storyId: groupStoryKey,
                  issueKey: groupStoryKey,
                  issueKeys: [groupStoryKey],
                  scenarioNames: batchBehaveNames,
                  signal,
                  onLog: onRetryLog,
                });
                if (retryRun.done?.persistence) {
                  const line = formatDbPersistLog(retryRun.done.persistence);
                  setLiveFlat((prev) => [
                    ...prev,
                    {
                      epicKey: 'BEHAVE',
                      epicTitle: 'Behave test run',
                      t: formatLogTime(),
                      kind: line.kind as LiveLogKind,
                      msg: line.msg,
                    },
                  ]);
                }
              }

              parserRef.current.flush();
              const st = parserRef.current.state;
              setParserRunning(0);
              setRunningScenarioLabel(null);

              let merged: unknown;
              if (webAppRetry) {
                try {
                  merged = await persistWebAppRunResults({
                    sessionId: sid,
                    storyIds: [groupStoryKey],
                    bulkHierarchy: useOrchestrationStore.getState().bulkHierarchy,
                    passedScenarioLabels: st.passedScenarioLabels,
                    failedScenarioLabels: st.failedScenarioLabels,
                    returncode: pocRetryReturncode,
                    frontendBaseUrl: groupApi,
                    existingReport:
                      lastMergedReportRef.current ?? useOrchestrationStore.getState().reportData,
                    setBulkHierarchy,
                    setReportData,
                  });
                  lastMergedReportRef.current = merged;
                  setLiveFlat((prev) => [
                    ...prev,
                    {
                      epicKey: 'BEHAVE',
                      epicTitle: 'Playwright test run',
                      t: formatLogTime(),
                      kind: 'info',
                      msg: '[db] Web App retry saved to session report.',
                    },
                  ]);
                } catch (persistErr) {
                  const pmsg = persistErr instanceof Error ? persistErr.message : String(persistErr);
                  setLiveFlat((prev) => [
                    ...prev,
                    {
                      epicKey: 'BEHAVE',
                      epicTitle: 'Playwright test run',
                      t: formatLogTime(),
                      kind: 'fail',
                      msg: `[db] Failed to save Web App retry: ${pmsg}`,
                    },
                  ]);
                  continue;
                }
              } else {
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
                merged = applyBehaveReportScenarioPatch(
                  lastMergedReportRef.current ?? patchReport,
                  patchReport
                );
                lastMergedReportRef.current = merged;
                setReportData(merged);
              }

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
    pendingRecordingRef.current = null;
    setParserRunning(0);
    setPublishPhase('idle');
    setPublishError(null);
    setPublishedBugs([]);
    parserRef.current = createScenarioParser();
    pendingRecordingRef.current = null;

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

      const hydrateFromBehaveSnapshot = (rep: unknown) => {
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
      };

      try {
        let consolidatedReport: unknown | null = null;
        let scenarioOffset = 0;
        const unifiedUrl = testingUrlByStory[storiesGeneratedForRun[0]];
        const webAppRun = isWebAppApplicationType(
          useWizardStore.getState().executionSetup.applicationType
        );

        const attachOnLog = (streamTotal: number) => (channel: 'stdout' | 'stderr', line: string) => {
          parserRef.current.onLine(lineForScenarioParser(line));
          const st = parserRef.current.state;
          const cap = effectiveStreamCap(streamTotal, st);
          const run = st.active || st.stepPulse ? 1 : 0;
          const done = st.completedPass + st.completedFail;
          const queued = cap > 0 ? Math.max(0, cap - done - run) : 0;
          flushSync(() => {
            setQueuedCount(queued);
            setPassedCountDisplay(st.completedPass);
            setFailedCountDisplay(st.completedFail);
            setParserRunning(run);
            setPassedDetailLabels([...st.passedScenarioLabels]);
            setLiveFailedLabels([...st.failedScenarioLabels]);
            if (st.failedScenarioLabels.length > 0) {
              setFailedRows(failedRowsFromParserLabels(st.failedScenarioLabels));
            }
            setRunningScenarioLabel(runningLabelFromParserState(st));
            if (runSequential && totalScenarios > 0) {
              const gDone = scenarioOffset + done + run;
              setProgressPct(Math.min(99, Math.round((gDone / totalScenarios) * 100)));
            } else if (cap > 0) {
              setProgressPct(Math.min(99, Math.round(((done + run) / cap) * 100)));
            } else {
              setProgressPct((p) => Math.min(95, p + 1));
            }
          });
          setLiveFlat((prev) =>
            appendLiveLogRow(
              prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Behave test run',
                t: formatLogTime(),
                kind: inferLogKind(line, channel),
                msg: channel === 'stderr' ? `[stderr] ${line}` : line,
              },
              lineForScenarioParser(line),
              pendingRecordingRef
            )
          );
        };

        const attachOnVideo = (filename: string, scenario: string, contentBase64?: string) => {
          const url = contentBase64
            ? `data:video/webm;base64,${contentBase64}`
            : frontendPocVideoUrl(filename);
          if (!url) return;
          const st = parserRef.current.state;
          const openScenario = openScenarioFromParserState(st);
          const kind = scenario
            ? scenarioRecordingLogKind(
                scenario,
                st.failedScenarioLabels,
                st.passedScenarioLabels,
                openScenario
              )
            : 'info';
          setLiveFlat((prev) =>
            applyRecordingRow(
              prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Playwright test run',
                t: formatLogTime(),
                kind,
                msg: scenario ? `Scenario recording · ${scenario}` : `Scenario recording · ${filename}`,
                videoUrl: url,
              },
              scenario,
              pendingRecordingRef
            )
          );
        };

        if (webAppRun) {
          if (totalScenarios > 0) {
            setQueuedCount(totalScenarios);
          }
          const generatedFeature = primaryGeneratedFeatureContent(
            useOrchestrationStore.getState().bulkHierarchy,
            storiesGeneratedForRun[0] || ''
          );
          if (!generatedFeature?.trim()) {
            setLiveFlat((prev) => [
              ...prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Playwright test run',
                t: formatLogTime(),
                kind: 'fail',
                msg: 'Missing generated Gherkin in session. Run Generate Test Cases again before Execute.',
              },
            ]);
            setPhase('complete');
            return;
          }
          setLiveFlat((prev) => [
            ...prev,
            {
              epicKey: 'BEHAVE',
              epicTitle: 'Playwright test run',
              t: formatLogTime(),
              kind: 'info',
              msg: `Web App mode → POST ${bffAbsoluteUrl('/api/qa/frontend-poc/run/stream')} — ${unifiedUrl}`,
            },
          ]);
          const pocRun = await streamFrontendPocRun({
            frontendBaseUrl: unifiedUrl,
            generatedFeature,
            signal,
            onLog: attachOnLog(totalScenarios),
            onVideo: attachOnVideo,
          });
          parserRef.current.flush();
          const stDone = parserRef.current.state;
          setPassedCountDisplay(stDone.completedPass);
          setFailedCountDisplay(stDone.completedFail);
          setParserRunning(0);
          setQueuedCount(0);
          setPassedDetailLabels([...stDone.passedScenarioLabels]);
          setLiveFailedLabels([...stDone.failedScenarioLabels]);
          if (stDone.failedScenarioLabels.length > 0) {
            setFailedRows(failedRowsFromParserLabels(stDone.failedScenarioLabels));
          }
          setRunningScenarioLabel(null);
          try {
            const merged = await persistWebAppRunResults({
              sessionId,
              storyIds: storiesGeneratedForRun,
              bulkHierarchy: useOrchestrationStore.getState().bulkHierarchy,
              passedScenarioLabels: stDone.passedScenarioLabels,
              failedScenarioLabels: stDone.failedScenarioLabels,
              returncode: pocRun.returncode,
              frontendBaseUrl: unifiedUrl,
              existingReport: useOrchestrationStore.getState().reportData,
              setBulkHierarchy,
              setReportData,
            });
            lastMergedReportRef.current = merged;
            setLiveFlat((prev) => [
              ...prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Playwright test run',
                t: formatLogTime(),
                kind: 'info',
                msg: '[db] Web App run saved to session report for publish.',
              },
            ]);
          } catch (persistErr) {
            const pmsg = persistErr instanceof Error ? persistErr.message : String(persistErr);
            setLiveFlat((prev) => [
              ...prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Playwright test run',
                t: formatLogTime(),
                kind: 'fail',
                msg: `[db] Failed to save Web App run for publish: ${pmsg}`,
              },
            ]);
          }
          if (pocRun.returncode !== 0) {
            setLiveFlat((prev) => [
              ...prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Playwright test run',
                t: formatLogTime(),
                kind: 'fail',
                msg: `Playwright run exited with code ${pocRun.returncode}.`,
              },
            ]);
          }
          setPhase('complete');
          setProgressPct(100);
          return;
        }

        if (!runSequential) {
          const bulkRun = await streamRunTests({
            ...executeRunPersistOpts,
            apiBaseUrl: unifiedUrl,
            storyIds: storiesGeneratedForRun,
            storyId: resolvedRunStoryId || undefined,
            signal,
            onLog: attachOnLog(totalScenarios),
          });
          if (bulkRun.done?.persistence) {
            const line = formatDbPersistLog(bulkRun.done.persistence);
            setLiveFlat((prev) => [
              ...prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Behave test run',
                t: formatLogTime(),
                kind: line.kind as LiveLogKind,
                msg: line.msg,
              },
            ]);
          }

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
            pendingRecordingRef.current = null;

            const seqRun = await streamRunTests({
              ...executeRunPersistOpts,
              apiBaseUrl: url,
              storyIds: [sk],
              storyId: sk,
              issueKey: sk,
              issueKeys: [sk],
              signal,
              onLog: attachOnLog(capStory),
            });
            if (seqRun.done?.persistence) {
              const line = formatDbPersistLog(seqRun.done.persistence);
              setLiveFlat((prev) => [
                ...prev,
                {
                epicKey: 'BEHAVE',
                epicTitle: 'Behave test run',
                t: formatLogTime(),
                kind: line.kind as LiveLogKind,
                msg: line.msg,
              },
              ]);
            }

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
            pendingRecordingRef.current = null;
            const followTotal = queuedScenarioTitlesGap.length;
            setQueuedCount(followTotal);
            setPassedCountDisplay(0);
            setFailedCountDisplay(0);
            setProgressPct(0);

            const gapRun = await streamRunTests({
              ...executeRunPersistOpts,
              apiBaseUrl: unifiedUrl,
              storyIds: storiesGeneratedForRun,
              storyId: resolvedRunStoryId || undefined,
              scenarioNames: queuedScenarioTitlesGap,
              signal,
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
            if (gapRun.done?.persistence) {
              const line = formatDbPersistLog(gapRun.done.persistence);
              setLiveFlat((prev) => [
                ...prev,
                {
                epicKey: 'BEHAVE',
                epicTitle: 'Behave test run',
                t: formatLogTime(),
                kind: line.kind as LiveLogKind,
                msg: line.msg,
              },
              ]);
            }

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
              pendingRecordingRef.current = null;
              const followTotal = titlesThis.length;
              setQueuedCount(followTotal);
              setPassedCountDisplay(0);
              setFailedCountDisplay(0);
              setProgressPct(0);

              const gapSeqRun = await streamRunTests({
                ...executeRunPersistOpts,
                apiBaseUrl: gapUrl,
                storyIds: [sk],
                storyId: sk,
                issueKey: sk,
                issueKeys: [sk],
                scenarioNames: titlesThis,
                signal,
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
              if (gapSeqRun.done?.persistence) {
                const line = formatDbPersistLog(gapSeqRun.done.persistence);
                setLiveFlat((prev) => [
                  ...prev,
                  {
                epicKey: 'BEHAVE',
                epicTitle: 'Behave test run',
                t: formatLogTime(),
                kind: line.kind as LiveLogKind,
                msg: line.msg,
              },
                ]);
              }
            }
          }
        }

        if (!signal.aborted && executeRunPersistOpts.sessionId && storiesGeneratedForRun.length > 0) {
          try {
            const synced = await persistExecutionResults({
              sessionId: executeRunPersistOpts.sessionId,
              storyIds: storiesGeneratedForRun,
              issueKey: executeRunPersistOpts.issueKey,
              accessToken: executeRunPersistOpts.accessToken,
            });
            const line = formatDbPersistLog(synced);
            setLiveFlat((prev) => [
              ...prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Behave test run',
                t: formatLogTime(),
                kind: line.kind as LiveLogKind,
                msg: `[db] Final sync: ${line.msg.replace('[db] ', '')}`,
              },
            ]);
          } catch (persistErr) {
            const pmsg = persistErr instanceof Error ? persistErr.message : String(persistErr);
            setLiveFlat((prev) => [
              ...prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Behave test run',
                t: formatLogTime(),
                kind: 'fail',
                msg: `[db] Final sync failed (run still finished): ${pmsg}`,
              },
            ]);
          }
        }

        setProgressPct(100);
        setPhase('complete');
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
              {phase === 'idle'
                ? 'Starts when you run'
                : retryExecuting
                  ? 'Retry in progress'
                  : executionComplete
                    ? 'Final duration'
                    : 'Live'}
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
                              <div key={`${group.epicKey}-${line.t}-${i}`}>
                                <LiveLogLineView line={line} />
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
              defaultOpen={isRunning}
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
              defaultOpen={isRunning || retryExecuting}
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
              defaultOpen={isRunning || passedCountDisplay > 0}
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
              defaultOpen={isRunning || executionComplete}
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
          <div className="flex justify-center sm:justify-start">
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
