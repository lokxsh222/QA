import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CirclePlay,
  CloudUpload,
  Download,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import { useLocation } from 'wouter';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { bffAbsoluteUrl } from '@/apiBase';
import { fetchLatestReport } from '@/api/reports';
import { persistExecutionResults, streamFrontendPocRun, streamRunTests } from '@/api/runTests';
import { frontendPocVideoUrl } from '@/lib/frontendPocVideo';
import { LiveLogLineView } from '@/workflow/LiveLogLineView';
import { isWebAppApplicationType } from '@/lib/applicationType';
import { persistWebAppRunResults, ensureSessionReportHydrated } from '@/lib/webAppRunPersistence';
import { buildExecutePersistFields, formatDbPersistLog } from '@/lib/executeDbPersist';
import { fetchJiraLinkedBugs, postJiraIssueComment, type JiraLinkedBugRow } from '@/api/jiraBrowse';
import { uploadQaDataToDatabase, uploadXrayReport } from '@/api/publish';
import { fetchJiraMyself } from '@/api/jiraUser';
import {
  aggregateScenarioStats,
  applyBehaveReportScenarioPatch,
  basenameFromBehaveLocation,
  behaveScenarioReportKey,
  filterBehaveFeaturesForStory,
  getBehaveFeatureList,
  listScenarioLabelsFromBehaveReport,
  mergeBehaveReportsConcatFeatures,
  mergeTestExecutionIntoHierarchy,
} from '@/lib/behaveReport';
import { createScenarioParser, buildScenarioLabel } from '@/lib/behaveStreamScenarioParser';
import {
  aggregateScenarioCountForStory,
  listPlannedScenarioLabelsForStory,
  listSanityRegressionItemsForStories,
  primaryGeneratedFeatureContent,
  scenarioNamesFromSanitySelection,
  scenarioNamesFromSanitySelectionForStory,
  storyKeyForFeatureBasename,
} from '@/lib/qaPipeline';
import { resolveStoryTestingUrl } from '@/lib/testingUrl';
import { completedStoryIdsForRun, storyKeysEligibleForDbSave } from '@/lib/storyKeysEligible';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { useWizardStore } from '@/store/wizardStore';

const ACCENT_BTN =
  'bg-[#d4a574] text-[#1a1a1a] hover:bg-[#c49a6c] dark:bg-[#d4a574] dark:text-[#1a1a1a] font-semibold';

type Phase = 'configure' | 'running' | 'summary';

type ExecSubphase = 'idle' | 'running' | 'complete';

type StoryPublishPhase = 'idle' | 'publishing' | 'success';

type BulkPublishModalState =
  | { phase: 'closed' }
  | { phase: 'working'; finished: number; total: number; activeKey: string }
  | {
      phase: 'done';
      published: number;
      totalAttempted: number;
      failed: { storyKey: string; error: string }[];
      commentFailed: { storyKey: string; error: string }[];
    };

type LogKind = 'run' | 'pass' | 'fail' | 'info';

interface EpicLogLine {
  t: string;
  kind: LogKind;
  msg: string;
  videoUrl?: string;
}

interface FailedRow {
  id: string;
  title: string;
  behaveScenarioName: string;
  scenarioReportKey: string;
  retryCount: number;
}

type RetryQueuedJob = { behaveScenarioName: string; scenarioReportKey: string; displayId: string };

function formatElapsed(ms: number): string {
  if (ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  const cs = Math.floor((ms % 1000) / 100);
  return `${m}:${s.toString().padStart(2, '0')}.${cs}`;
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
        id: `SC-${n}`,
        title: `${f.name || 'Feature'} — ${el.name}`,
        behaveScenarioName: el.name,
        scenarioReportKey,
        retryCount: Math.min(2, ledgerRetries),
      });
    }
  }
  return rows;
}

function computeRetestStreamScope(
  sel: { bugIds: string[]; sanityIds: string[] } | null,
  bugRows: JiraLinkedBugRow[],
  sanityItems: { id: string }[],
  hierarchy: unknown[],
  primaryKey: string
): { storyIdsForApi?: string[]; storyId?: string } {
  const storyKeysForRun = storyKeysFromRetestSelection(bugRows, sanityItems, sel);
  const storyId =
    storyKeysForRun[0] ||
    completedStoryIdsForRun(hierarchy)[0] ||
    (primaryKey || '').trim() ||
    undefined;
  const storyIdsForApi = storyKeysForRun.length > 0 ? storyKeysForRun : storyId ? [storyId] : undefined;
  return { storyIdsForApi, storyId };
}

function effectiveRetestScopeStoryIds(scope: { storyIdsForApi?: string[]; storyId?: string }): string[] {
  if (scope.storyIdsForApi && scope.storyIdsForApi.length > 0) return scope.storyIdsForApi;
  if (scope.storyId) return [scope.storyId];
  return [];
}

type FlatLogRow = { epicKey: string; epicTitle: string; t: string; kind: LogKind; msg: string; videoUrl?: string };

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

function storyKeysFromRetestSelection(
  bugRows: JiraLinkedBugRow[],
  sanityItems: { id: string }[],
  sel: { bugIds: string[]; sanityIds: string[] } | null
): string[] {
  if (!sel) return [];
  const bugPick = new Set(sel.bugIds);
  const sanityPick = new Set(sel.sanityIds);
  const keys = new Set<string>();
  for (const row of bugRows) {
    if (!bugPick.has(row.id)) continue;
    const sk = (row.story_key || '').trim();
    if (sk) keys.add(sk);
  }
  for (const item of sanityItems) {
    if (!sanityPick.has(item.id)) continue;
    const m = /^sanity:([^:]+):/.exec(item.id);
    const sid = (m?.[1] || '').trim();
    if (sid) keys.add(sid);
  }
  return [...keys].filter(Boolean).sort();
}

function storyKeysForSignoffCards(
  sel: { bugIds: string[]; sanityIds: string[] } | null,
  bugRows: JiraLinkedBugRow[],
  sanityItems: { id: string }[],
  hierarchy: unknown[],
  primaryKey: string
): string[] {
  const fromSel = storyKeysFromRetestSelection(bugRows, sanityItems, sel);
  if (fromSel.length > 0) return fromSel;
  const done = completedStoryIdsForRun(hierarchy);
  if (done.length > 0) return done;
  const p = (primaryKey || '').trim();
  return p ? [p] : [];
}

function countNewlyStableLinkedBugs(
  sel: { bugIds: string[]; sanityIds: string[] } | null,
  bugRows: JiraLinkedBugRow[],
  passedScenarioLabels: string[]
): number {
  if (!sel || sel.bugIds.length === 0) return 0;
  let n = 0;
  for (const bid of sel.bugIds) {
    const row = bugRows.find((b) => b.id === bid);
    const tc = (row?.test_case || '').trim().toLowerCase();
    if (tc.length < 6) continue;
    const hit = passedScenarioLabels.some((pl) => {
      const p = pl.toLowerCase();
      if (p.includes(tc)) return true;
      const head = tc.slice(0, Math.min(48, tc.length));
      return head.length >= 12 && p.includes(head);
    });
    if (hit) n += 1;
  }
  return n;
}

function downloadJsonFile(filename: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function formatDurationShort(ms: number): string {
  if (ms <= 0) return '0s';
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const rs = s % 60;
  if (m > 0) return `${m}m ${rs.toString().padStart(2, '0')}s`;
  return `${rs}s`;
}

type StoryBoardStatus = 'passed' | 'issues' | 'failed' | 'unknown';

function storyBoardStatus(r: { total: number; passed: number; failed: number }): StoryBoardStatus {
  if (r.total <= 0) return 'unknown';
  if (r.failed === 0) return 'passed';
  if (r.passed > 0) return 'issues';
  return 'failed';
}

function buildRetestAutoComment(
  agg: { total: number; passed: number; failed: number },
  storyCardCount: number,
  newlyStable: number
): string {
  if (agg.total <= 0) {
    return 'No Behave scenarios were found in the latest report. Re-run retest execution with a valid workspace session and feature files.';
  }
  const bits: string[] = [
    `Retest completed: ${agg.passed} of ${agg.total} scenario(s) passed across ${storyCardCount} user stor${
      storyCardCount === 1 ? 'y' : 'ies'
    }.`,
  ];
  if (agg.failed > 0) {
    bits.push(`${agg.failed} scenario(s) still failing — review each story sign-off below before release.`);
  } else {
    bits.push('All reported scenarios passed on this run.');
  }
  if (newlyStable > 0) {
    bits.push(
      `${newlyStable} selected linked bug area(s) align with passing scenarios in the Behave output (heuristic match on test case text).`
    );
  }
  return bits.join(' ');
}

interface RetestStorySignoffRow {
  storyKey: string;
  title: string;
  total: number;
  passed: number;
  failed: number;
  successRate: number;
  failedScenarioTitles: string[];
}

interface RetestSessionSummarySnapshot {
  elapsedMs: number;
  total: number;
  passed: number;
  failed: number;
  newlyStable: number;
  autoComment: string;
  storyRows: RetestStorySignoffRow[];
}

/** Default narrative for story-level QA comment (editable before publish). */
function buildPerStoryAutoComment(row: RetestStorySignoffRow): string {
  const parts: string[] = [];
  parts.push(`${row.passed} of ${row.total} scenario(s) passed for ${row.storyKey} on this retest.`);
  if (row.failed > 0) {
    parts.push(`${row.failed} scenario(s) still failing — review failures before publishing to Jira.`);
  }
  if (row.failedScenarioTitles.length > 0) {
    parts.push(
      `Failures: ${row.failedScenarioTitles.slice(0, 4).join(' · ')}${row.failedScenarioTitles.length > 4 ? ' …' : ''}`
    );
  }
  return parts.join(' ');
}

function storyConfidenceBlurb(sb: StoryBoardStatus): string {
  if (sb === 'passed')
    return 'All mapped scenarios passed for this story — suitable for sign-off if scenario scope matches delivery intent.';
  if (sb === 'issues')
    return 'Some scenarios failed while others passed — document disposition in final comments below before publishing.';
  if (sb === 'failed')
    return 'No passing scenarios reported for this story in Behave — resolve or formally waive risks before publishing as pass.';
  return 'No Behave rows matched this story’s feature filenames in workspace — verify generation paths and session.';
}

function storyQaSealClass(sb: StoryBoardStatus): string {
  if (sb === 'passed') return 'border-emerald-500/45 bg-emerald-950/50 text-emerald-200 dark:bg-emerald-950/40 font-semibold normal-case';
  if (sb === 'issues')
    return 'border-orange-500/45 bg-orange-950/50 text-orange-200 dark:bg-orange-950/40 font-semibold normal-case';
  if (sb === 'failed') return 'border-red-500/45 bg-red-950/50 text-red-200 dark:bg-red-950/40 font-semibold normal-case';
  return 'border-muted-foreground/35 bg-muted/40 text-muted-foreground font-semibold normal-case';
}

function qaJiraBadgeLabel(sb: StoryBoardStatus): string {
  if (sb === 'passed') return 'QA PASSED';
  if (sb === 'issues') return 'QA PASSED WITH ISSUES';
  if (sb === 'failed') return 'QA FAILED';
  return 'QA — NO DATA';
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

function severityForBadge(s: string): 'Medium' | 'High' | 'Critical' {
  if (s === 'High' || s === 'Critical' || s === 'Medium') return s;
  return 'Medium';
}

function SeverityBadge({ severity }: { severity: 'Medium' | 'High' | 'Critical' }) {
  const styles = {
    Medium:
      'border-amber-500/45 bg-amber-950/40 text-amber-200 hover:bg-amber-950/40 border-transparent font-semibold',
    High: 'border-orange-500/45 bg-orange-950/45 text-orange-200 hover:bg-orange-950/45 border-transparent font-semibold',
    Critical:
      'border-red-500/45 bg-red-950/50 text-red-200 hover:bg-red-950/50 border-transparent font-semibold',
  } as const;
  return (
    <Badge variant="outline" className={cn('normal-case', styles[severity])}>
      {severity}
    </Badge>
  );
}

export function RetestSignoffStep({
  screen,
  onBack,
  onStartRetest,
}: {
  screen: 'configure' | 'execution';
  onBack: () => void;
  onStartRetest?: () => void;
}) {
  const [, navigate] = useLocation();
  const sessionId = useOrchestrationStore((s) => s.sessionId);
  const apiBaseUrl = useOrchestrationStore((s) => s.apiBaseUrl);
  const storyTestUrls = useOrchestrationStore((s) => s.storyTestUrls);
  const stats = useOrchestrationStore((s) => s.stats);
  const setReportData = useOrchestrationStore((s) => s.setReportData);
  const setBulkHierarchy = useOrchestrationStore((s) => s.setBulkHierarchy);
  const retestSelection = useOrchestrationStore((s) => s.retestSelection);
  const setRetestSelection = useOrchestrationStore((s) => s.setRetestSelection);
  const jiraAccessToken = useOrchestrationStore((s) => s.jiraAccessToken);
  const primaryJiraIssueKey = useOrchestrationStore((s) => s.primaryJiraIssueKey);
  const bulkHierarchy = useOrchestrationStore((s) => s.bulkHierarchy);
  const jiraStories = useOrchestrationStore((s) => s.jiraStories);

  const storyKeysForRetest = useMemo(() => {
    const fromH = completedStoryIdsForRun(bulkHierarchy);
    if (fromH.length > 0) return fromH;
    const p = (primaryJiraIssueKey || '').trim();
    if (p) return [p];
    return (jiraStories || []).map((s) => s.key).filter(Boolean);
  }, [bulkHierarchy, primaryJiraIssueKey, jiraStories]);

  const retestScopeKey = useMemo(() => storyKeysForRetest.slice().sort().join('|'), [storyKeysForRetest]);

  const sanityItems = useMemo(
    () => listSanityRegressionItemsForStories(bulkHierarchy, storyKeysForRetest),
    [bulkHierarchy, storyKeysForRetest]
  );

  const [phase, setPhase] = useState<Phase>(() => (screen === 'execution' ? 'running' : 'configure'));
  const [selectedBugs, setSelectedBugs] = useState(() => new Set<string>());
  const [selectedSanity, setSelectedSanity] = useState(() => new Set<string>());
  const [jiraBugRows, setJiraBugRows] = useState<JiraLinkedBugRow[]>([]);
  const [bugsLoading, setBugsLoading] = useState(false);
  const [bugsError, setBugsError] = useState<string | null>(null);

  const [progressPct, setProgressPct] = useState(0);
  const [queuedCount, setQueuedCount] = useState(0);
  const [passedCountDisplay, setPassedCountDisplay] = useState(0);
  const [failedCountDisplay, setFailedCountDisplay] = useState(0);
  const [failedRows, setFailedRows] = useState<FailedRow[]>([]);
  const [passedDetailLabels, setPassedDetailLabels] = useState<string[]>([]);
  const [liveFailedLabels, setLiveFailedLabels] = useState<string[]>([]);
  const [runningScenarioLabel, setRunningScenarioLabel] = useState<string | null>(null);
  const [parserRunning, setParserRunning] = useState(0);
  const [liveFlat, setLiveFlat] = useState<FlatLogRow[]>([]);
  const [retryLogLines, setRetryLogLines] = useState<{ epicKey: string; msg: string }[]>([]);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [execSubphase, setExecSubphase] = useState<ExecSubphase>('idle');
  const [qaFeedbackNotes, setQaFeedbackNotes] = useState('');
  const [qaFeedbackSaved, setQaFeedbackSaved] = useState(false);
  const [storyFinalCommentsByKey, setStoryFinalCommentsByKey] = useState<Record<string, string>>({});
  const [storyPublishPhaseByKey, setStoryPublishPhaseByKey] = useState<Record<string, StoryPublishPhase>>({});
  const [storyActionErrByKey, setStoryActionErrByKey] = useState<Record<string, string>>({});
  const [signoffSelectedStoryKeys, setSignoffSelectedStoryKeys] = useState<Set<string>>(() => new Set());
  const [bulkPublishModal, setBulkPublishModal] = useState<BulkPublishModalState>({ phase: 'closed' });
  const [retestSessionSummary, setRetestSessionSummary] = useState<RetestSessionSummarySnapshot | null>(null);
  const [retryExecuting, setRetryExecuting] = useState(false);

  const anyStoryPublishSuccess = useMemo(
    () => Object.values(storyPublishPhaseByKey).some((p) => p === 'success'),
    [storyPublishPhaseByKey]
  );

  const signoffStoryKeysSignature = useMemo(
    () =>
      retestSessionSummary?.storyRows?.length
        ? retestSessionSummary.storyRows.map((r) => r.storyKey).join('|')
        : '',
    [retestSessionSummary]
  );

  useEffect(() => {
    if (phase !== 'summary' || !signoffStoryKeysSignature || !retestSessionSummary?.storyRows?.length) return;
    setSignoffSelectedStoryKeys(new Set(retestSessionSummary.storyRows.map((r) => r.storyKey)));
  }, [phase, signoffStoryKeysSignature, retestSessionSummary]);

  useEffect(() => {
    if (screen !== 'configure') return;
    setSelectedSanity(new Set(sanityItems.map((s) => s.id)));
  }, [screen, sanityItems]);

  useEffect(() => {
    const keys = storyKeysForRetest.filter((k) => typeof k === 'string' && k.includes('-'));
    if (keys.length === 0) {
      setJiraBugRows([]);
      if (screen === 'configure') {
        setSelectedBugs(new Set());
      }
      setBugsError(null);
      setBugsLoading(false);
      return;
    }
    let cancelled = false;
    setBugsLoading(true);
    setBugsError(null);
    void (async () => {
      try {
        const { bugs } = await fetchJiraLinkedBugs(keys, jiraAccessToken);
        if (!cancelled) {
          setJiraBugRows(bugs);
          if (screen === 'configure') {
            setSelectedBugs(new Set(bugs.map((b) => b.id)));
          }
        }
      } catch (e) {
        if (!cancelled) {
          setBugsError(e instanceof Error ? e.message : String(e));
          setJiraBugRows([]);
          if (screen === 'configure') {
            setSelectedBugs(new Set());
          }
        }
      } finally {
        if (!cancelled) setBugsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [screen, retestScopeKey, jiraAccessToken]);

  const runStartedAtRef = useRef<number | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const timersRef = useRef<number[]>([]);
  const parserRef = useRef(createScenarioParser());
  const runAbortRef = useRef<AbortController | null>(null);
  const lastMergedReportRef = useRef<unknown>(null);
  const retryLedgerRef = useRef<Map<string, number>>(new Map());
  const retryAbortRef = useRef<AbortController | null>(null);
  const retryQueueRef = useRef<RetryQueuedJob[]>([]);
  const retryDrainLockedRef = useRef(false);
  const retryPendingScenarioKeysRef = useRef<Set<string>>(new Set());
  const [retryPendingBump, setRetryPendingBump] = useState(0);
  /** Blocks stray click/pointer completing on step 7 right after navigating from step 6 (same button region). */
  const retestPointerGuardRef = useRef(false);
  const retestGuardTimerRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (retestGuardTimerRef.current) {
      clearTimeout(retestGuardTimerRef.current);
      retestGuardTimerRef.current = null;
    }
    if (screen !== 'execution') {
      retestPointerGuardRef.current = false;
      return;
    }
    retestPointerGuardRef.current = true;
    requestAnimationFrame(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    const clearGuardFromNewPointer = () => {
      retestPointerGuardRef.current = false;
      if (retestGuardTimerRef.current) {
        clearTimeout(retestGuardTimerRef.current);
        retestGuardTimerRef.current = null;
      }
    };
    const clearGuardFromActivationKeys = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      clearGuardFromNewPointer();
    };
    window.addEventListener('pointerdown', clearGuardFromNewPointer, true);
    window.addEventListener('keydown', clearGuardFromActivationKeys, true);
    retestGuardTimerRef.current = window.setTimeout(() => {
      retestPointerGuardRef.current = false;
      retestGuardTimerRef.current = null;
    }, 450);
    return () => {
      window.removeEventListener('pointerdown', clearGuardFromNewPointer, true);
      window.removeEventListener('keydown', clearGuardFromActivationKeys, true);
      if (retestGuardTimerRef.current) {
        clearTimeout(retestGuardTimerRef.current);
        retestGuardTimerRef.current = null;
      }
    };
  }, [screen]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => clearTimeout(id));
      if (tickRef.current) clearInterval(tickRef.current);
      runAbortRef.current?.abort();
      retryAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (phase !== 'running') {
      setElapsedMs(0);
      runStartedAtRef.current = null;
      if (tickRef.current) {
        clearInterval(tickRef.current);
        tickRef.current = null;
      }
      return;
    }

    if (execSubphase === 'idle') {
      setElapsedMs(0);
      runStartedAtRef.current = null;
      if (tickRef.current) {
        clearInterval(tickRef.current);
        tickRef.current = null;
      }
      return;
    }

    if (execSubphase === 'running') {
      runStartedAtRef.current = Date.now();
      if (tickRef.current) clearInterval(tickRef.current);
      tickRef.current = setInterval(() => {
        if (runStartedAtRef.current) {
          setElapsedMs(Date.now() - runStartedAtRef.current);
        }
      }, 100);
      return () => {
        if (tickRef.current) {
          clearInterval(tickRef.current);
          tickRef.current = null;
        }
      };
    }

    if (execSubphase === 'complete') {
      if (tickRef.current) {
        clearInterval(tickRef.current);
        tickRef.current = null;
      }
      if (runStartedAtRef.current) {
        const final = Date.now() - runStartedAtRef.current;
        setElapsedMs(final);
      }
    }
  }, [phase, execSubphase]);

  const resolvedRetestStoryKeys = useMemo(
    () => storyKeysFromRetestSelection(jiraBugRows, sanityItems, retestSelection),
    [jiraBugRows, sanityItems, retestSelection]
  );

  const runStoryId = useMemo(() => {
    if (resolvedRetestStoryKeys.length > 0) return resolvedRetestStoryKeys[0];
    const ids = completedStoryIdsForRun(bulkHierarchy);
    return ids[0] || (primaryJiraIssueKey || '').trim();
  }, [resolvedRetestStoryKeys, bulkHierarchy, primaryJiraIssueKey]);

  const retestStreamScope = useMemo(
    () =>
      computeRetestStreamScope(
        retestSelection,
        jiraBugRows,
        sanityItems,
        bulkHierarchy,
        primaryJiraIssueKey || ''
      ),
    [retestSelection, jiraBugRows, sanityItems, bulkHierarchy, primaryJiraIssueKey]
  );

  const scopeStoryKeysForSut = useMemo(
    () => effectiveRetestScopeStoryIds(retestStreamScope),
    [retestStreamScope]
  );

  const retestPersistOpts = useMemo(
    () =>
      buildExecutePersistFields({
        sessionId: sessionId || '',
        storyIds: scopeStoryKeysForSut,
        primaryJiraIssueKey: primaryJiraIssueKey || '',
        jiraAccessToken,
      }),
    [sessionId, scopeStoryKeysForSut, primaryJiraIssueKey, jiraAccessToken]
  );

  const jiraSummaryByKey = useMemo(
    () => new Map(jiraStories.map((r) => [r.key, r.summary || ''])),
    [jiraStories]
  );

  const testingUrlByScopeStory = useMemo(() => {
    const m: Record<string, string> = {};
    for (const sk of scopeStoryKeysForSut) {
      m[sk] = resolveStoryTestingUrl(sk, storyTestUrls, apiBaseUrl);
    }
    return m;
  }, [scopeStoryKeysForSut, storyTestUrls, apiBaseUrl]);

  const allScopeStoriesHaveTestingUrl = useMemo(
    () =>
      scopeStoryKeysForSut.length > 0 &&
      scopeStoryKeysForSut.every((sk) => Boolean(testingUrlByScopeStory[sk])),
    [scopeStoryKeysForSut, testingUrlByScopeStory]
  );

  const statsScenarioTotal = useMemo(() => {
    const n = parseInt(String(stats.scenarios).replace(/\D/g, ''), 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [stats.scenarios]);

  const hierarchyScenarioTotal = useMemo(
    () => (runStoryId ? aggregateScenarioCountForStory(bulkHierarchy, runStoryId) : 0),
    [bulkHierarchy, runStoryId]
  );

  const executionTotal = useMemo(() => {
    if (hierarchyScenarioTotal > 0) return Math.max(hierarchyScenarioTotal, statsScenarioTotal);
    return statsScenarioTotal;
  }, [hierarchyScenarioTotal, statsScenarioTotal]);

  const plannedScenarioLabels = useMemo(
    () => (runStoryId ? listPlannedScenarioLabelsForStory(bulkHierarchy, runStoryId) : []),
    [bulkHierarchy, runStoryId]
  );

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

  const groupedLogs = useMemo(() => {
    if (liveFlat.length > 0) return groupLinesForDisplay(liveFlat);
    return [];
  }, [liveFlat]);

  const handleStartRetestExecution = useCallback(() => {
    if (retestPointerGuardRef.current) return;
    runAbortRef.current?.abort();
    runAbortRef.current = new AbortController();
    const signal = runAbortRef.current.signal;

    timersRef.current.forEach((id) => clearTimeout(id));
    timersRef.current = [];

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
    parserRef.current = createScenarioParser();
    setRetestSessionSummary(null);

    retryAbortRef.current?.abort();
    retryAbortRef.current = null;
    retryQueueRef.current.length = 0;
    retryLedgerRef.current.clear();
    lastMergedReportRef.current = null;
    retryDrainLockedRef.current = false;
    setRetryExecuting(false);
    retryPendingScenarioKeysRef.current.clear();
    setRetryPendingBump((x) => x + 1);

    const sel = useOrchestrationStore.getState().retestSelection;
    const oStore = useOrchestrationStore.getState();
    const storyTestUrlsLocal = oStore.storyTestUrls;
    const apiBaseStr = oStore.apiBaseUrl || '';
    const sid = (sessionId || '').trim();

    const scenarioNamesForBehave =
      sel?.sanityIds?.length && sanityItems.length
        ? scenarioNamesFromSanitySelection(sanityItems, sel.sanityIds)
        : undefined;

    const { storyIdsForApi, storyId } = computeRetestStreamScope(
      sel,
      jiraBugRows,
      sanityItems,
      bulkHierarchy,
      primaryJiraIssueKey || ''
    );

    const scopeKeys = effectiveRetestScopeStoryIds({ storyIdsForApi, storyId });

    const appendScopeLine = () => {
      const bugN = sel?.bugIds.length ?? 0;
      const sanityN = sel?.sanityIds.length ?? 0;
      const scopeStories = scopeKeys.length;
      const parts: string[] = [];
      parts.push(`Retest scope: ${bugN} linked bug(s), ${sanityN} sanity/regression scenario(s).`);
      if (scenarioNamesForBehave?.length) {
        parts.push(
          `Behave runs ${scenarioNamesForBehave.length} selected scenario(s) under ${scopeStories} story folder(s) (Behave -n name filters).`
        );
      } else if (scopeStories > 0) {
        parts.push(`Behave runs all scenarios under ${scopeStories} story folder(s) in this session.`);
      } else {
        parts.push('Behave runs all features in this workspace session (no story folder scope).');
      }
      parts.push(`Primary story for reporting: ${storyId ?? '(unset)'}.`);
      setLiveFlat((prev) => [
        ...prev,
        {
          epicKey: 'BEHAVE',
          epicTitle: 'Behave test run',
          t: formatLogTime(),
          kind: 'info' as LogKind,
          msg: parts.join(' '),
        },
      ]);
    };

    if (!storyId) {
      appendScopeLine();
      setLiveFlat((prev) => [
        ...prev,
        {
          epicKey: 'BEHAVE',
          epicTitle: 'Behave test run',
          t: formatLogTime(),
          kind: 'fail',
          msg: 'No story key resolved for retest. Select bugs or sanity scenarios tied to a story, connect Jira, or finish generation.',
        },
      ]);
      setExecSubphase('complete');
      setProgressPct(100);
      return;
    }

    if (!sid) {
      appendScopeLine();
      setLiveFlat((prev) => [
        ...prev,
        {
          epicKey: 'BEHAVE',
          epicTitle: 'Behave test run',
          t: formatLogTime(),
          kind: 'fail',
          msg: 'Session ID is missing.',
        },
      ]);
      setExecSubphase('complete');
      setProgressPct(100);
      return;
    }

    const urlsResolved = scopeKeys.map((sk) => resolveStoryTestingUrl(sk, storyTestUrlsLocal, apiBaseStr));
    const runSequential = new Set(urlsResolved.filter(Boolean)).size > 1;

    for (let i = 0; i < scopeKeys.length; i++) {
      const sk = scopeKeys[i];
      const u = urlsResolved[i];
      if (!u) {
        appendScopeLine();
        setLiveFlat((prev) => [
          ...prev,
          {
            epicKey: 'BEHAVE',
            epicTitle: 'Behave test run',
            t: formatLogTime(),
            kind: 'fail',
            msg: `SUT endpoint URL is required for story ${sk}. Set it in step 3 (Generate Test Cases), or configure a default API base URL in orchestration settings.`,
          },
        ]);
        setExecSubphase('complete');
        setProgressPct(100);
        return;
      }
    }

    if (sel?.sanityIds?.length && (!scenarioNamesForBehave || scenarioNamesForBehave.length === 0)) {
      appendScopeLine();
      setLiveFlat((prev) => [
        ...prev,
        {
          epicKey: 'BEHAVE',
          epicTitle: 'Behave test run',
          t: formatLogTime(),
          kind: 'fail',
          msg: 'Could not resolve selected sanity scenarios. Go back and re-select tests, or regenerate Gherkin for this session.',
        },
      ]);
      setExecSubphase('complete');
      setProgressPct(100);
      return;
    }

    const capForStoryKey = (sk: string) => {
      if (sel?.sanityIds?.length && sanityItems.length) {
        const sub = scenarioNamesFromSanitySelectionForStory(sanityItems, sel.sanityIds, sk);
        if (sub.length > 0) return sub.length;
      }
      return Math.max(1, aggregateScenarioCountForStory(bulkHierarchy, sk));
    };

    const totalScenarios = runSequential
      ? scopeKeys.reduce((n, sk) => n + capForStoryKey(sk), 0)
      : scenarioNamesForBehave && scenarioNamesForBehave.length > 0
        ? scenarioNamesForBehave.length
        : storyIdsForApi && storyIdsForApi.length > 0
          ? storyIdsForApi.reduce((n, k) => n + aggregateScenarioCountForStory(bulkHierarchy, k), 0)
          : executionTotal;

    setExecSubphase('running');
    appendScopeLine();

    if (totalScenarios > 0) {
      setQueuedCount(totalScenarios);
      setPassedCountDisplay(0);
      setFailedCountDisplay(0);
      setParserRunning(0);
      setProgressPct(0);
    }

    void (async () => {
      const hydrateFromBehaveSnapshot = (rep: unknown) => {
        lastMergedReportRef.current = rep;
        setReportData(rep);
        const features = getBehaveFeatureList(rep);
        const cur = useOrchestrationStore.getState().bulkHierarchy;
        if (Array.isArray(cur) && cur.length > 0 && features.length > 0) {
          setBulkHierarchy(mergeTestExecutionIntoHierarchy(cur, features));
        }
        const agg = aggregateScenarioStats(features);
        setFailedRows(failedRowsFromReport(rep, retryLedgerRef.current));
        setPassedDetailLabels(listScenarioLabelsFromBehaveReport(rep, 'passed'));
        setLiveFailedLabels([]);
        setPassedCountDisplay(agg.passed);
        setFailedCountDisplay(agg.failed);
      };

      try {
        let consolidatedReport: unknown | null = null;
        let scenarioOffset = 0;

        const attachOnLog =
          (streamTotal: number) => (channel: 'stdout' | 'stderr', line: string) => {
            parserRef.current.onLine(lineForScenarioParser(line));
            const st = parserRef.current.state;
            const cap =
              streamTotal > 0 && st.summaryScenarioCap > 0
                ? Math.min(streamTotal, st.summaryScenarioCap)
                : streamTotal;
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

        const attachOnVideo = (filename: string, scenario: string, contentBase64?: string) => {
          const url = contentBase64
            ? `data:video/webm;base64,${contentBase64}`
            : frontendPocVideoUrl(filename);
          if (!url) return;
          setLiveFlat((prev) => [
            ...prev,
            {
              epicKey: 'BEHAVE',
              epicTitle: 'Playwright test run',
              t: formatLogTime(),
              kind: 'pass',
              msg: scenario ? `Scenario recording · ${scenario}` : `Scenario recording · ${filename}`,
              videoUrl: url,
            },
          ]);
        };

        const webAppRun = isWebAppApplicationType(
          useWizardStore.getState().executionSetup.applicationType
        );

        if (webAppRun) {
          let lastReturnCode = 0;
          let lastFrontendUrl = resolveStoryTestingUrl(scopeKeys[0], storyTestUrlsLocal, apiBaseStr);

          const finishWebAppRetest = async () => {
            parserRef.current.flush();
            const stDone = parserRef.current.state;
            setPassedCountDisplay(stDone.completedPass);
            setFailedCountDisplay(stDone.completedFail);
            setParserRunning(0);
            setQueuedCount(0);
            setPassedDetailLabels([...stDone.passedScenarioLabels]);
            setLiveFailedLabels([...stDone.failedScenarioLabels]);
            setRunningScenarioLabel(null);
            try {
              await persistWebAppRunResults({
                sessionId: sid,
                storyIds: scopeKeys,
                bulkHierarchy: useOrchestrationStore.getState().bulkHierarchy,
                passedScenarioLabels: stDone.passedScenarioLabels,
                failedScenarioLabels: stDone.failedScenarioLabels,
                returncode: lastReturnCode,
                frontendBaseUrl: lastFrontendUrl,
                existingReport: useOrchestrationStore.getState().reportData,
                setBulkHierarchy,
                setReportData,
              });
              setLiveFlat((prev) => [
                ...prev,
                {
                  epicKey: 'BEHAVE',
                  epicTitle: 'Playwright test run',
                  t: formatLogTime(),
                  kind: 'info',
                  msg: '[db] Web App retest saved to session report for publish.',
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
                  msg: `[db] Failed to save Web App retest for publish: ${pmsg}`,
                },
              ]);
            }
            if (lastReturnCode !== 0) {
              setLiveFlat((prev) => [
                ...prev,
                {
                  epicKey: 'BEHAVE',
                  epicTitle: 'Playwright test run',
                  t: formatLogTime(),
                  kind: 'fail',
                  msg: `Playwright retest exited with code ${lastReturnCode}.`,
                },
              ]);
            }
            setProgressPct(100);
            setExecSubphase('complete');
          };

          if (!runSequential) {
            const unifiedUrl = resolveStoryTestingUrl(scopeKeys[0], storyTestUrlsLocal, apiBaseStr);
            lastFrontendUrl = unifiedUrl;
            const filterNote =
              scenarioNamesForBehave && scenarioNamesForBehave.length > 0
                ? ` — ${scenarioNamesForBehave.length} scenario filter(s)`
                : '';
            setLiveFlat((prev) => [
              ...prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Playwright test run',
                t: formatLogTime(),
                kind: 'info',
                msg: `Web App retest → POST ${bffAbsoluteUrl('/api/qa/frontend-poc/run/stream')} — ${unifiedUrl}${filterNote}`,
              },
            ]);
            const pocRun = await streamFrontendPocRun({
              frontendBaseUrl: unifiedUrl,
              generatedFeature: primaryGeneratedFeatureContent(
                useOrchestrationStore.getState().bulkHierarchy,
                scopeKeys[0] || ''
              ),
              scenarioNames: scenarioNamesForBehave,
              signal,
              onLog: attachOnLog(totalScenarios),
              onVideo: attachOnVideo,
            });
            lastReturnCode = pocRun.returncode;
            await finishWebAppRetest();
            return;
          }

          for (const sk of scopeKeys) {
            if (signal.aborted) break;
            const url = resolveStoryTestingUrl(sk, storyTestUrlsLocal, apiBaseStr);
            lastFrontendUrl = url;
            let scenarioNamesSub: string[] | undefined;
            if (sel?.sanityIds?.length && sanityItems.length) {
              const sub = scenarioNamesFromSanitySelectionForStory(sanityItems, sel.sanityIds, sk);
              scenarioNamesSub = sub.length > 0 ? sub : undefined;
            } else {
              scenarioNamesSub = scenarioNamesForBehave;
            }
            const capStory = capForStoryKey(sk);
            parserRef.current = createScenarioParser();
            setLiveFlat((prev) => [
              ...prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Playwright test run',
                t: formatLogTime(),
                kind: 'info',
                msg: `[retest] Story ${sk} → POST ${bffAbsoluteUrl('/api/qa/frontend-poc/run/stream')} — ${url}`,
              },
            ]);
            const pocRun = await streamFrontendPocRun({
              frontendBaseUrl: url,
              generatedFeature: primaryGeneratedFeatureContent(
                useOrchestrationStore.getState().bulkHierarchy,
                sk
              ),
              scenarioNames: scenarioNamesSub,
              signal,
              onLog: attachOnLog(capStory),
              onVideo: attachOnVideo,
            });
            lastReturnCode = pocRun.returncode;
            parserRef.current.flush();
            const stEnd = parserRef.current.state;
            scenarioOffset += stEnd.completedPass + stEnd.completedFail;
          }
          await finishWebAppRetest();
          return;
        }

        if (!runSequential) {
          const unifiedUrl = resolveStoryTestingUrl(scopeKeys[0], storyTestUrlsLocal, apiBaseStr);

          const bulkRetest = await streamRunTests({
            ...retestPersistOpts,
            sessionId: sid,
            apiBaseUrl: unifiedUrl,
            storyId,
            storyIds: storyIdsForApi,
            scenarioNames: scenarioNamesForBehave,
            signal,
            onLog: attachOnLog(totalScenarios),
          });
          if (bulkRetest.done?.persistence) {
            const line = formatDbPersistLog(bulkRetest.done.persistence);
            setLiveFlat((prev) => [
              ...prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Behave test run',
                t: formatLogTime(),
                kind: line.kind,
                msg: line.msg,
              },
            ]);
          }

          parserRef.current.flush();
          const st = parserRef.current.state;
          setPassedCountDisplay(st.completedPass);
          setFailedCountDisplay(st.completedFail);
          setParserRunning(0);
          setQueuedCount(0);
          setPassedDetailLabels([...st.passedScenarioLabels]);
          setLiveFailedLabels([...st.failedScenarioLabels]);
          setRunningScenarioLabel(null);

          const report = await fetchLatestReport(sid);
          if (report) {
            consolidatedReport = report;
            hydrateFromBehaveSnapshot(report);
          }
        } else {
          for (const sk of scopeKeys) {
            if (signal.aborted) break;
            const url = resolveStoryTestingUrl(sk, storyTestUrlsLocal, apiBaseStr);

            let scenarioNamesSub: string[] | undefined;
            if (sel?.sanityIds?.length && sanityItems.length) {
              const sub = scenarioNamesFromSanitySelectionForStory(sanityItems, sel.sanityIds, sk);
              scenarioNamesSub = sub.length > 0 ? sub : undefined;
            }

            const capStory = capForStoryKey(sk);

            setLiveFlat((prev) => [
              ...prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Behave test run',
                t: formatLogTime(),
                kind: 'info',
                msg: `[retest] Story ${sk} → SUT ${url} (sequential run; Behave uses one API_BASE_URL per process).`,
              },
            ]);

            parserRef.current = createScenarioParser();

            const seqRetest = await streamRunTests({
              ...retestPersistOpts,
              sessionId: sid,
              apiBaseUrl: url,
              storyIds: [sk],
              storyId: sk,
              issueKey: sk,
              issueKeys: [sk],
              scenarioNames: scenarioNamesSub,
              signal,
              onLog: attachOnLog(capStory),
            });
            if (seqRetest.done?.persistence) {
              const line = formatDbPersistLog(seqRetest.done.persistence);
              setLiveFlat((prev) => [
                ...prev,
                {
                  epicKey: 'BEHAVE',
                  epicTitle: 'Behave test run',
                  t: formatLogTime(),
                  kind: line.kind,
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

            const latest = await fetchLatestReport(sid);
            if (latest) {
              consolidatedReport =
                consolidatedReport == null
                  ? latest
                  : mergeBehaveReportsConcatFeatures(consolidatedReport, latest);
              hydrateFromBehaveSnapshot(consolidatedReport);
            }
          }
        }

        if (!signal.aborted && retestPersistOpts.sessionId && scopeStoryKeysForSut.length > 0) {
          try {
            const synced = await persistExecutionResults({
              sessionId: retestPersistOpts.sessionId,
              storyIds: scopeStoryKeysForSut,
              issueKey: retestPersistOpts.issueKey,
              accessToken: retestPersistOpts.accessToken,
            });
            const line = formatDbPersistLog(synced);
            setLiveFlat((prev) => [
              ...prev,
              {
                epicKey: 'BEHAVE',
                epicTitle: 'Behave test run',
                t: formatLogTime(),
                kind: line.kind,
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
                msg: `[db] Final sync failed: ${pmsg}`,
              },
            ]);
          }
        }

        setProgressPct(100);
        setExecSubphase('complete');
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
        setExecSubphase('complete');
      }
    })();
  }, [
    sessionId,
    jiraBugRows,
    sanityItems,
    primaryJiraIssueKey,
    bulkHierarchy,
    executionTotal,
    retestPersistOpts,
    scopeStoryKeysForSut,
    setReportData,
    setBulkHierarchy,
  ]);

  /** Serial Behave rerun queue (Retest execution step). Per-story SUT URL and story folder scope, aligned with Execute. */
  const startRetryDrainIfIdle = () => {
    if (retryDrainLockedRef.current) return;
    const sid = (sessionId || '').trim();
    if (!sid) return;
    const { storyTestUrls: stUrls, apiBaseUrl: storeApi } = useOrchestrationStore.getState();
    const hier = useOrchestrationStore.getState().bulkHierarchy as unknown[];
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

          const stScope = useOrchestrationStore.getState();
          const scope = computeRetestStreamScope(
            stScope.retestSelection,
            jiraBugRows,
            sanityItems,
            hier,
            primaryJiraIssueKey || ''
          );
          const scopeOrderKeys = effectiveRetestScopeStoryIds(scope);
          const storyOrder = new Map(scopeOrderKeys.map((k, i) => [k, i]));
          const resolvedFallback = (scopeOrderKeys[0] || (primaryJiraIssueKey || '').trim()).trim();

          const jobsByStory = new Map<string, RetryQueuedJob[]>();
          for (const job of batch) {
            const base = job.scenarioReportKey.split('\u0000')[0] || '';
            const fromBase = (storyKeyForFeatureBasename(hier, base) || '').trim();
            const sk = fromBase || resolvedFallback;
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
                  msg: `[retry] No SUT URL for story ${groupStoryKey}. Set it in step 3 (Generate Test Cases), or configure a default API base URL.`,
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
                    epicTitle: webAppRetry ? 'Playwright test run' : 'Behave test run',
                    t: formatLogTime(),
                    kind: inferLogKind(line, channel),
                    msg: channel === 'stderr' ? `[retry stderr] ${line}` : `[retry] ${line}`,
                  },
                ]);
              };

              const onRetryVideo = (filename: string, scenario: string, contentBase64?: string) => {
                const url = contentBase64
                  ? `data:video/webm;base64,${contentBase64}`
                  : frontendPocVideoUrl(filename);
                if (!url) return;
                setLiveFlat((prev) => [
                  ...prev,
                  {
                    epicKey: 'BEHAVE',
                    epicTitle: 'Playwright test run',
                    t: formatLogTime(),
                    kind: 'pass',
                    msg: scenario ? `[retry] Recording · ${scenario}` : `[retry] Recording · ${filename}`,
                    videoUrl: url,
                  },
                ]);
              };

              if (webAppRetry) {
                await streamFrontendPocRun({
                  frontendBaseUrl: groupApi,
                  generatedFeature: primaryGeneratedFeatureContent(
                    useOrchestrationStore.getState().bulkHierarchy,
                    groupStoryKey
                  ),
                  scenarioNames: batchBehaveNames,
                  signal,
                  onLog: onRetryLog,
                  onVideo: onRetryVideo,
                });
              } else {
                const retryRun = await streamRunTests({
                  ...retestPersistOpts,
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
                      kind: line.kind,
                      msg: line.msg,
                    },
                  ]);
                }
              }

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

  const handleRetestProceedToSummary = useCallback(() => {
    void (async () => {
      setQaFeedbackNotes('');
      setQaFeedbackSaved(false);
      setStoryPublishPhaseByKey({});
      setStoryActionErrByKey({});
      setBulkPublishModal({ phase: 'closed' });

      const report = await ensureSessionReportHydrated(sessionId || '');
      const hierarchy = useOrchestrationStore.getState().bulkHierarchy;
      const sel = useOrchestrationStore.getState().retestSelection;

      const features = getBehaveFeatureList(report);
      const agg = aggregateScenarioStats(features);
      const passedLabels = listScenarioLabelsFromBehaveReport(report, 'passed');
      const newlyStable = countNewlyStableLinkedBugs(sel, jiraBugRows, passedLabels);

      const storyKeys = storyKeysForSignoffCards(sel, jiraBugRows, sanityItems, hierarchy, primaryJiraIssueKey);

      const storyRows: RetestStorySignoffRow[] = storyKeys.map((sk) => {
        const scoped = filterBehaveFeaturesForStory(hierarchy, sk, features);
        const a = aggregateScenarioStats(scoped);
        const failedTitles = listScenarioLabelsFromBehaveReport({ features: scoped as unknown[] }, 'failed');
        const meta = jiraStories.find((x) => x.key === sk);
        return {
          storyKey: sk,
          title: (meta?.summary || '').trim() || 'User story',
          total: a.total,
          passed: a.passed,
          failed: a.failed,
          successRate: a.success_rate,
          failedScenarioTitles: failedTitles.slice(0, 12),
        };
      });

      const autoComment = buildRetestAutoComment(agg, storyRows.length, newlyStable);

      const comments: Record<string, string> = {};
      for (const r of storyRows) {
        comments[r.storyKey] = buildPerStoryAutoComment(r);
      }
      setStoryFinalCommentsByKey(comments);

      setRetestSessionSummary({
        elapsedMs,
        total: agg.total,
        passed: agg.passed,
        failed: agg.failed,
        newlyStable,
        autoComment,
        storyRows,
      });
      setPhase('summary');
    })();
  }, [elapsedMs, jiraBugRows, sanityItems, primaryJiraIssueKey, jiraStories, sessionId]);

  const publishStoryReportsCore = useCallback(
    async (storyKey: string) => {
      if (!sessionId?.trim()) {
        throw new Error('No session id — finish a workspace run before publishing.');
      }
      const eligible = storyKeysEligibleForDbSave(useOrchestrationStore.getState().bulkHierarchy);
      if (!eligible.includes(storyKey)) {
        throw new Error(
          'This story has no completed test execution in hierarchy to publish. Run tests in step 5 so Behave totals exist on the story.'
        );
      }
      let runnerAccountId: string | undefined;
      let runnerDisplayName: string | undefined;
      if (jiraAccessToken?.trim()) {
        try {
          const me = await fetchJiraMyself(jiraAccessToken);
          if (typeof me.accountId === 'string' && me.accountId.trim()) runnerAccountId = me.accountId.trim();
          if (typeof me.displayName === 'string' && me.displayName.trim()) runnerDisplayName = me.displayName.trim();
        } catch {
          /* runner attribution is best-effort */
        }
      }
      await uploadQaDataToDatabase({
        sessionId,
        accessToken: jiraAccessToken,
        issueKeys: [storyKey],
        runnerAccountId,
        runnerDisplayName,
      });
      await uploadXrayReport({
        sessionId,
        accessToken: jiraAccessToken,
        issueId: storyKey,
        issueIds: [storyKey],
      });
    },
    [sessionId, jiraAccessToken]
  );

  const postFinalSignoffCommentToJira = useCallback(
    async (storyKey: string, commentRaw: string) => {
      const trimmed = commentRaw.trim();
      if (!trimmed) return;
      await postJiraIssueComment(
        storyKey,
        ['**QA Agent — Final sign-off**', '', trimmed].join('\n'),
        jiraAccessToken
      );
    },
    [jiraAccessToken]
  );

  const handleBulkDownloadSelected = useCallback(() => {
    void (async () => {
      const rsLocal = retestSessionSummary;
      if (!rsLocal) return;
      const report = await ensureSessionReportHydrated(sessionId || '');
      const hierarchy = useOrchestrationStore.getState().bulkHierarchy;
      const features = getBehaveFeatureList(report);
      const keys = rsLocal.storyRows.map((r) => r.storyKey).filter((k) => signoffSelectedStoryKeys.has(k));
      if (keys.length === 0) return;

      const stories = keys.map((storyKey) => {
        const scoped = filterBehaveFeaturesForStory(hierarchy, storyKey, features);
        const row = rsLocal.storyRows.find((r) => r.storyKey === storyKey);
        const comment = storyFinalCommentsByKey[storyKey] ?? '';
        return {
          story_key: storyKey,
          story_title: row?.title,
          summary: row
            ? {
                total: row.total,
                passed: row.passed,
                failed: row.failed,
                success_rate: row.successRate,
              }
            : null,
          final_comments: comment,
          behave: { features: scoped },
        };
      });

      const safeSession = (sessionId || 'session').replace(/[^\w-]+/g, '_');
      downloadJsonFile(`behave-report-selected-${keys.length}-stories-${safeSession}.json`, {
        kind: 'qa-retest-multi-story-report',
        session_id: sessionId,
        generated_at: new Date().toISOString(),
        story_count: stories.length,
        stories,
      });
    })();
  }, [sessionId, retestSessionSummary, storyFinalCommentsByKey, signoffSelectedStoryKeys]);

  const handleBulkPublishSelected = useCallback(async () => {
    const rsLocal = retestSessionSummary;
    if (!rsLocal) return;
    const keys = rsLocal.storyRows.map((r) => r.storyKey).filter((k) => signoffSelectedStoryKeys.has(k));
    if (keys.length === 0) return;

    const failed: { storyKey: string; error: string }[] = [];
    const commentFailed: { storyKey: string; error: string }[] = [];
    let published = 0;

    const firstKey = keys[0]!;
    setBulkPublishModal({
      phase: 'working',
      finished: 0,
      total: keys.length,
      activeKey: firstKey,
    });

    for (let i = 0; i < keys.length; i++) {
      const sk = keys[i]!;
      setBulkPublishModal({
        phase: 'working',
        finished: i,
        total: keys.length,
        activeKey: sk,
      });

      setStoryActionErrByKey((m) => {
        const next = { ...m };
        delete next[sk];
        return next;
      });

      try {
        await publishStoryReportsCore(sk);
        published += 1;
        setStoryPublishPhaseByKey((m) => ({ ...m, [sk]: 'success' }));
        try {
          await postFinalSignoffCommentToJira(sk, storyFinalCommentsByKey[sk] ?? '');
        } catch (ce) {
          commentFailed.push({ storyKey: sk, error: ce instanceof Error ? ce.message : String(ce) });
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        failed.push({ storyKey: sk, error: msg });
        setStoryPublishPhaseByKey((m) => ({ ...m, [sk]: 'idle' }));
        setStoryActionErrByKey((m) => ({ ...m, [sk]: msg }));
      }
    }

    setBulkPublishModal({
      phase: 'done',
      published,
      totalAttempted: keys.length,
      failed,
      commentFailed,
    });
  }, [
    retestSessionSummary,
    signoffSelectedStoryKeys,
    publishStoryReportsCore,
    postFinalSignoffCommentToJira,
    storyFinalCommentsByKey,
  ]);

  const resetSummaryPublish = useCallback(() => {
    setStoryPublishPhaseByKey({});
    setStoryActionErrByKey({});
    setQaFeedbackNotes('');
    setQaFeedbackSaved(false);
    setBulkPublishModal({ phase: 'closed' });
  }, []);

  const handleSaveQaFeedback = useCallback(() => {
    setQaFeedbackSaved(true);
  }, []);

  const toggleBug = (id: string) => {
    setSelectedBugs((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  const toggleSanity = (id: string) => {
    setSelectedSanity((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  const bugSelectedCount = selectedBugs.size;
  const sanitySelectedCount = selectedSanity.size;
  const canRunRetest = bugSelectedCount > 0 || sanitySelectedCount > 0;

  const abortRetestRun = useCallback(() => {
    runAbortRef.current?.abort();
    retryAbortRef.current?.abort();
    retryAbortRef.current = null;
    retryQueueRef.current.length = 0;
    retryLedgerRef.current.clear();
    lastMergedReportRef.current = null;
    retryDrainLockedRef.current = false;
    setRetryExecuting(false);
    retryPendingScenarioKeysRef.current.clear();
    setRetryPendingBump((x) => x + 1);

    setRetestSelection(null);
    timersRef.current.forEach((id) => clearTimeout(id));
    timersRef.current = [];
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
    runStartedAtRef.current = null;
    onBack();
  }, [onBack, setRetestSelection]);

  const handleBackToConfig = () => {
    runAbortRef.current?.abort();
    retryAbortRef.current?.abort();
    retryAbortRef.current = null;
    retryQueueRef.current.length = 0;
    retryLedgerRef.current.clear();
    lastMergedReportRef.current = null;
    retryDrainLockedRef.current = false;
    setRetryExecuting(false);
    retryPendingScenarioKeysRef.current.clear();
    setRetryPendingBump((x) => x + 1);

    setRetestSelection(null);
    timersRef.current.forEach((id) => clearTimeout(id));
    timersRef.current = [];
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
    runStartedAtRef.current = null;
    setStoryFinalCommentsByKey({});
    setStoryPublishPhaseByKey({});
    setStoryActionErrByKey({});
    setSignoffSelectedStoryKeys(new Set());
    setBulkPublishModal({ phase: 'closed' });
    setRetestSessionSummary(null);
    onBack();
  };

  const runningCount = (execSubphase === 'running' || retryExecuting) ? parserRunning : 0;
  const executionComplete = execSubphase === 'complete';
  const isRunningExec = execSubphase === 'running';

  const enqueueFailedScenarioRetry = (row: FailedRow) => {
    if (execSubphase !== 'complete' || row.retryCount >= 2) return;
    const sid = (sessionId || '').trim();
    const base = row.scenarioReportKey.split('\u0000')[0] || '';
    const scopeSnap = computeRetestStreamScope(
      useOrchestrationStore.getState().retestSelection,
      jiraBugRows,
      sanityItems,
      useOrchestrationStore.getState().bulkHierarchy as unknown[],
      primaryJiraIssueKey || ''
    );
    const fallback = effectiveRetestScopeStoryIds(scopeSnap)[0] || (primaryJiraIssueKey || '').trim();
    const storyKey = (storyKeyForFeatureBasename(bulkHierarchy, base) || fallback || '').trim();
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

  const retestRunIdle = execSubphase === 'idle';
  const retestRunRunning = execSubphase === 'running';
  const retestRunComplete = execSubphase === 'complete';

  const startRetestRun = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    setRetestSelection({
      bugIds: [...selectedBugs],
      sanityIds: [...selectedSanity],
    });
    onStartRetest?.();
  };

  if (screen === 'configure') {
    return (
      <div className="flex flex-col gap-8 min-w-0 pb-4">
        <div className="space-y-1">
          <h3 className="text-xl font-semibold text-foreground tracking-tight">Retest &amp; Final Sign-off</h3>
          <p className="text-sm text-muted-foreground leading-relaxed max-w-3xl">
            Developers have resolved the failed tickets. Re-run the impacted test cases and sanity suites to confirm
            fixes.
          </p>
        </div>

        <Card className={cn('border-border/60 shadow-sm overflow-hidden', 'dark:border-border')}>
          <CardContent className="p-0">
            <div className="flex flex-col gap-3 border-b border-border/50 px-5 py-4 dark:border-border sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1 min-w-0">
                <h4 className="text-sm font-semibold text-foreground">Failed Test Cases &amp; Linked Bugs</h4>
                <p className="text-xs text-muted-foreground leading-relaxed max-w-2xl">
                  Bug-type Jira issues linked to your user stories
                  {storyKeysForRetest.length === 0
                    ? ' (no story keys in scope yet).'
                    : storyKeysForRetest.length > 5
                      ? ` (${storyKeysForRetest.length} in scope: ${storyKeysForRetest.slice(0, 5).join(', ')}… +${
                          storyKeysForRetest.length - 5
                        } more).`
                      : ` (${storyKeysForRetest.join(', ')}).`}
                </p>
                {bugsLoading ? (
                  <p className="text-xs text-muted-foreground flex items-center gap-1.5 pt-1">
                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden />
                    Loading from Jira…
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm">
                <Badge variant="secondary" className="font-medium tabular-nums">
                  {bugSelectedCount} selected
                </Badge>
                <button
                  type="button"
                  className="text-[#d4a574] hover:text-[#e8c088] font-medium underline-offset-4 hover:underline disabled:opacity-50"
                  disabled={jiraBugRows.length === 0 || bugsLoading}
                  onClick={() => setSelectedBugs(new Set(jiraBugRows.map((r) => r.id)))}
                >
                  Select all
                </button>
                <span className="text-muted-foreground">·</span>
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground font-medium underline-offset-4 hover:underline"
                  onClick={() => setSelectedBugs(new Set())}
                >
                  Select none
                </button>
              </div>
            </div>
            {bugsError ? (
              <p className="px-5 py-3 text-sm text-destructive border-b border-border/50 dark:border-border" role="alert">
                {bugsError}
              </p>
            ) : null}
            <Table>
              <TableHeader>
                <TableRow className="border-border/50 hover:bg-transparent dark:border-border">
                  <TableHead className="w-12 pl-5" />
                  <TableHead>Bug ID</TableHead>
                  <TableHead className="whitespace-normal min-w-[100px]">Story</TableHead>
                  <TableHead className="whitespace-normal min-w-[160px]">Test Case</TableHead>
                  <TableHead>Severity</TableHead>
                  <TableHead className="whitespace-normal min-w-[200px]">Last Failure Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bugsLoading ? (
                  <TableRow className="dark:border-border">
                    <TableCell colSpan={6} className="py-10 text-center text-muted-foreground text-sm">
                      Loading linked bugs from Jira…
                    </TableCell>
                  </TableRow>
                ) : jiraBugRows.length === 0 ? (
                  <TableRow className="dark:border-border">
                    <TableCell colSpan={6} className="py-10 text-center text-muted-foreground text-sm leading-relaxed px-6">
                      {storyKeysForRetest.length === 0
                        ? 'No user story keys in scope. Complete earlier steps or fetch Jira stories in setup.'
                        : 'No Bug-type issues linked to these stories in Jira (for example via a “Relates” link). Publish failures from Execute, or link existing bugs to the story in Jira.'}
                    </TableCell>
                  </TableRow>
                ) : (
                  jiraBugRows.map((row) => (
                    <TableRow key={row.id} className="dark:border-border">
                      <TableCell className="pl-5 align-middle">
                        <Checkbox
                          checked={selectedBugs.has(row.id)}
                          onCheckedChange={() => toggleBug(row.id)}
                          aria-label={`Select ${row.bug_key}`}
                        />
                      </TableCell>
                      <TableCell className="font-medium tabular-nums text-[#d4a574]">{row.bug_key}</TableCell>
                      <TableCell className="whitespace-normal text-muted-foreground text-xs sm:text-sm">
                        {row.story_key || '—'}
                      </TableCell>
                      <TableCell className="whitespace-normal text-foreground">{row.test_case}</TableCell>
                      <TableCell>
                        <SeverityBadge severity={severityForBadge(row.severity)} />
                      </TableCell>
                      <TableCell className="whitespace-normal text-red-400/95">{row.reason}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card className={cn('border-border/60 shadow-sm', 'dark:border-border')}>
          <CardContent className="p-5 sm:p-6 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1 min-w-0">
                <h4 className="text-sm font-semibold text-foreground">Suggested sanity &amp; regression tests</h4>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Scenarios from generated Gherkin for the same user stories as above (deduplicated).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm shrink-0">
                <Badge variant="secondary" className="font-medium tabular-nums">
                  {sanitySelectedCount} selected
                </Badge>
                <button
                  type="button"
                  className="text-[#d4a574] hover:text-[#e8c088] font-medium underline-offset-4 hover:underline disabled:opacity-50"
                  disabled={sanityItems.length === 0}
                  onClick={() => setSelectedSanity(new Set(sanityItems.map((s) => s.id)))}
                >
                  Select all
                </button>
                <span className="text-muted-foreground">·</span>
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground font-medium underline-offset-4 hover:underline"
                  onClick={() => setSelectedSanity(new Set())}
                >
                  Select none
                </button>
              </div>
            </div>
            {sanityItems.length === 0 ? (
              <p className="text-sm text-muted-foreground leading-relaxed">
                No generated scenarios found. Complete <span className="text-foreground font-medium">Generate Test Cases</span>{' '}
                (step 3) so feature files exist for these stories.
              </p>
            ) : (
              <ul className="space-y-3">
                {sanityItems.map((item) => (
                  <li key={item.id} className="flex items-start gap-3">
                    <Checkbox
                      id={item.id}
                      checked={selectedSanity.has(item.id)}
                      onCheckedChange={() => toggleSanity(item.id)}
                      className="mt-0.5"
                      aria-labelledby={`${item.id}-label`}
                    />
                    <label
                      id={`${item.id}-label`}
                      htmlFor={item.id}
                      className="text-sm text-foreground cursor-pointer leading-snug"
                    >
                      {item.label}
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <footer className="flex flex-col-reverse gap-3 border-t border-border/60 pt-6 dark:border-border sm:flex-row sm:items-center sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground justify-start px-0 sm:px-4"
            onClick={onBack}
          >
            Back
          </Button>
          <Button
            type="button"
            className={cn('gap-2 px-6', ACCENT_BTN)}
            disabled={!canRunRetest}
            title={!canRunRetest ? 'Select at least one test or bug to retest' : undefined}
            onClick={startRetestRun}
          >
            <CirclePlay className="h-5 w-5 shrink-0" aria-hidden />
            Run Retest
          </Button>
        </footer>
      </div>
    );
  }

  if (phase === 'running') {
    return (
      <div className="flex flex-col gap-8 min-w-0 pb-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-3 min-w-0 flex-1">
            <div className="space-y-1">
              <h3 className="text-xl font-semibold text-foreground tracking-tight">Retest execution</h3>
              <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
                Start when ready—Behave streams the same way as Execute Test Suite. Checked sanity scenarios run via Behave{' '}
                <code className="text-xs">-n</code> name filters under the story folders for your selection; linked-bug-only
                runs execute all scenarios in those story folders.
              </p>
            </div>
            {scopeStoryKeysForSut.length > 0 ? (
              <div className="rounded-lg border border-border/60 bg-muted/15 dark:bg-black/25 px-3 py-2.5 text-xs">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-2">
                  SUT endpoints (from step 3)
                </p>
                <ul className="space-y-1.5">
                  {scopeStoryKeysForSut.map((sk) => {
                    const summary = (jiraSummaryByKey.get(sk) || '').trim();
                    const url = testingUrlByScopeStory[sk] || '';
                    return (
                      <li key={sk} className="flex flex-col gap-0.5 sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-2">
                        <span className="font-mono font-semibold text-[#d4a574] shrink-0">{sk}</span>
                        <span className={cn('break-all', url ? 'text-foreground' : 'text-destructive')}>
                          {url || 'Missing URL — set in Generate (step 3) or default API base URL'}
                        </span>
                        {summary ? <span className="text-muted-foreground line-clamp-2 sm:ml-1">— {summary}</span> : null}
                      </li>
                    );
                  })}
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
                {retestRunIdle ? 'Starts when you run' : retestRunComplete ? 'Final duration' : 'Live'}
              </p>
            </div>
            <Button
              type="button"
              variant={retestRunIdle ? 'default' : 'outline'}
              disabled={
                retestRunRunning || retryExecuting || (retestRunIdle && !allScopeStoriesHaveTestingUrl)
              }
              title={
                retestRunComplete
                  ? retryExecuting
                    ? 'Retry rerun still in progress'
                    : 'Continue to retest summary'
                  : retestRunRunning
                    ? 'Execution in progress'
                    : retestRunIdle && !allScopeStoriesHaveTestingUrl
                      ? 'Each story in this retest scope needs a SUT URL. Set per-story URLs in step 3 (Generate Test Cases), or a default API base URL in orchestration settings.'
                      : undefined
              }
              onClick={retestRunComplete ? handleRetestProceedToSummary : handleStartRetestExecution}
              className={cn(
                'gap-2 sm:self-center',
                (retestRunIdle || retestRunComplete) && ACCENT_BTN,
                retestRunRunning && 'border-border/70 bg-background dark:bg-black/25 opacity-90'
              )}
            >
              {retestRunRunning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Running…
                </>
              ) : retestRunComplete ? (
                <>
                  {retryExecuting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      Retrying…
                    </>
                  ) : (
                    <>
                      Next
                      <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
                    </>
                  )}
                </>
              ) : (
                'Start Execution'
              )}
            </Button>
          </div>
        </div>

        {(isRunningExec || executionComplete || retryExecuting) && (
          <div
            className="rounded-xl border border-border/70 bg-muted/15 dark:bg-black/30 px-3 py-3 sm:px-4"
            aria-live="polite"
          >
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-2.5">
              Live scenario run
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
              <div className="rounded-lg border border-border/50 bg-background/60 dark:bg-black/35 px-3 py-2 min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">In queue</p>
                <p className="mt-0.5 text-xl font-bold tabular-nums text-foreground">{queuedCount}</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">Yet to execute</p>
              </div>
              <div className="rounded-lg border border-border/50 bg-background/60 dark:bg-black/35 px-3 py-2 min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Running</p>
                <p className="mt-0.5 text-xl font-bold tabular-nums text-[#d4a574]">{runningCount}</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">Active scenario</p>
              </div>
              <div className="rounded-lg border border-border/50 bg-background/60 dark:bg-black/35 px-3 py-2 min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Passed</p>
                <p className="mt-0.5 text-xl font-bold tabular-nums text-emerald-500 dark:text-emerald-400">
                  {passedCountDisplay}
                </p>
                <p className="text-[10px] text-muted-foreground mt-0.5">Completed OK</p>
              </div>
              <div className="rounded-lg border border-border/50 bg-background/60 dark:bg-black/35 px-3 py-2 min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Failed</p>
                <p className="mt-0.5 text-xl font-bold tabular-nums text-red-500 dark:text-red-400">
                  {failedCountDisplay}
                </p>
                <p className="text-[10px] text-muted-foreground mt-0.5">So far</p>
              </div>
            </div>
          </div>
        )}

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
                Logs stream from Behave—expand each group to read full output (same layout as Execute Test Suite).
              </p>
              <div
                className={cn(
                  'rounded-lg border border-white/15 bg-[#050505] shadow-inner',
                  'overflow-auto max-h-[min(420px,52vh)] min-h-[140px]'
                )}
              >
                <div className="p-3 sm:p-4 space-y-3">
                  {retestRunIdle ? (
                    <p className="font-mono text-[11px] sm:text-xs text-zinc-500 italic px-1">
                      Click &quot;Start Execution&quot; to run the retest suite.
                    </p>
                  ) : groupedLogs.length === 0 ? (
                    <p className="font-mono text-[11px] sm:text-xs text-zinc-500 italic px-1">
                      {retestRunRunning ? 'Waiting for Behave output…' : 'No log lines captured for this run.'}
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
                        <ChevronRight
                          className="log-chevron h-3.5 w-3.5 shrink-0 opacity-80 transition-transform duration-200"
                          aria-hidden
                        />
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
                    Scenario names appear when they exist in generated Gherkin for story{' '}
                    <span className="font-mono text-zinc-300">{runStoryId || '—'}</span>. The queue count still reflects
                    parser progress.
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
                    Pass counts update from Behave; titles fill in as scenarios finish or when the JSON report loads.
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
                        disabled={
                          f.retryCount >= 2 || !executionComplete || retryQueued || retryExecuting
                        }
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

        <footer className="flex flex-col-reverse gap-3 border-t border-border/60 pt-6 dark:border-border sm:flex-row sm:items-center sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground px-0 sm:px-4 justify-start"
            onClick={abortRetestRun}
          >
            Back
          </Button>
          {retestRunComplete ? (
            <Button
              type="button"
              className={cn('gap-2 px-6', ACCENT_BTN)}
              disabled={retryExecuting}
              title={retryExecuting ? 'Retry rerun still in progress' : undefined}
              onClick={handleRetestProceedToSummary}
            >
              Next — view summary
              {retryExecuting ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
              )}
            </Button>
          ) : (
            <div className="h-10 sm:h-9" aria-hidden />
          )}
        </footer>
      </div>
    );
  }

  if (phase === 'summary') {
    const rs = retestSessionSummary;
    const storyTotalCount = rs?.storyRows.length ?? 0;
    const signoffSelectedCount =
      rs?.storyRows.reduce((n, r) => n + (signoffSelectedStoryKeys.has(r.storyKey) ? 1 : 0), 0) ?? 0;
    const allSignoffSelected = storyTotalCount > 0 && signoffSelectedCount === storyTotalCount;
    const someSignoffSelected = signoffSelectedCount > 0 && !allSignoffSelected;
    const publishBusy = bulkPublishModal.phase === 'working';

    return (
      <div className="flex flex-col gap-8 min-w-0 pb-4">
        <div className="space-y-1">
          <h3 className="text-xl font-semibold text-foreground tracking-tight">
            Retest Summary &amp; Final Sign-off
          </h3>
          <p className="text-sm text-muted-foreground leading-relaxed max-w-3xl">
            Run KPIs summarize the Behave report; select user stories below, edit per-story QA comments, then download JSON or
            publish to Jira in one batch.
          </p>
        </div>

        {rs ? (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <Card className={cn('border-border/60 shadow-sm', 'dark:border-border')}>
                <CardContent className="p-4 sm:p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Re-executed</p>
                  <p className="mt-2 text-xl sm:text-2xl font-bold tabular-nums text-foreground">{rs.total}</p>
                </CardContent>
              </Card>
              <Card className={cn('border-border/60 shadow-sm', 'dark:border-border')}>
                <CardContent className="p-4 sm:p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Passed</p>
                  <p className="mt-2 text-xl sm:text-2xl font-bold tabular-nums text-emerald-400">{rs.passed}</p>
                </CardContent>
              </Card>
              <Card className={cn('border-border/60 shadow-sm', 'dark:border-border')}>
                <CardContent className="p-4 sm:p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Still failing</p>
                  <p className="mt-2 text-xl sm:text-2xl font-bold tabular-nums text-orange-400">{rs.failed}</p>
                </CardContent>
              </Card>
              <Card className={cn('border-border/60 shadow-sm', 'dark:border-border')}>
                <CardContent className="p-4 sm:p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Newly stable</p>
                  <p className="mt-2 text-xl sm:text-2xl font-bold tabular-nums text-foreground">{rs.newlyStable}</p>
                  <p className="text-[10px] text-muted-foreground mt-1 leading-snug">Linked bugs matching passing scenarios</p>
                </CardContent>
              </Card>
              <Card className={cn('border-border/60 shadow-sm col-span-2 sm:col-span-1', 'dark:border-border')}>
                <CardContent className="p-4 sm:p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Time</p>
                  <p className="mt-2 text-xl sm:text-2xl font-bold tabular-nums text-foreground">
                    {formatDurationShort(rs.elapsedMs)}
                  </p>
                </CardContent>
              </Card>
            </div>

            <p className="text-xs text-muted-foreground/95 leading-relaxed max-w-4xl border-l-2 border-[#d4a574]/55 pl-3 py-0.5">
              <span className="font-semibold uppercase tracking-wide text-muted-foreground">Run note · </span>
              <span className="italic">{rs.autoComment}</span>
            </p>

            <div className="space-y-4">
              <div>
                <h4 className="text-base font-semibold text-foreground">Final QA sign-off · user stories</h4>
                <p className="text-xs text-muted-foreground leading-relaxed mt-1 max-w-3xl">
                  Use checkboxes to choose which stories to include. Comments are posted to each Jira issue when you publish (if OAuth
                  is connected).
                </p>
              </div>

              <div className="rounded-xl border border-border/60 bg-card/90 px-4 py-4 dark:border-border dark:bg-black/35 space-y-3">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <label className="flex items-center gap-3 cursor-pointer min-w-0">
                    <Checkbox
                      checked={allSignoffSelected ? true : someSignoffSelected ? 'indeterminate' : false}
                      onCheckedChange={(v) => {
                        if (!rs) return;
                        if (v === true) {
                          setSignoffSelectedStoryKeys(new Set(rs.storyRows.map((r) => r.storyKey)));
                        } else {
                          setSignoffSelectedStoryKeys(new Set());
                        }
                      }}
                      className="shrink-0"
                      aria-label="Select all stories for download and publish"
                    />
                    <span className="text-sm text-foreground leading-snug">
                      Select stories for download / publish{' '}
                      <span className="text-muted-foreground tabular-nums">
                        ({signoffSelectedCount}/{storyTotalCount})
                      </span>
                    </span>
                  </label>
                  <div className="flex flex-wrap gap-2 lg:justify-end">
                    <Button
                      type="button"
                      variant="outline"
                      className="gap-2 border-border/70 bg-background/80 hover:bg-muted/40"
                      disabled={signoffSelectedCount === 0}
                      onClick={handleBulkDownloadSelected}
                    >
                      <Download className="h-4 w-4 shrink-0" aria-hidden />
                      Download Report
                    </Button>
                    <Button
                      type="button"
                      className={cn('gap-2', ACCENT_BTN)}
                      disabled={signoffSelectedCount === 0 || publishBusy}
                      onClick={() => void handleBulkPublishSelected()}
                    >
                      {publishBusy ? (
                        'Publishing…'
                      ) : (
                        <>
                          <CloudUpload className="h-4 w-4 shrink-0" aria-hidden />
                          Publish Final Report to Jira
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-6">
                {rs.storyRows.map((row) => {
                  const sb = storyBoardStatus(row);
                  const storyPhase = storyPublishPhaseByKey[row.storyKey] ?? 'idle';
                  const storyErr = storyActionErrByKey[row.storyKey];
                  const cid = `final-comments-${row.storyKey.replace(/[^\w-]/g, '_')}`;
                  const rowSelected = signoffSelectedStoryKeys.has(row.storyKey);
                  return (
                    <div
                      key={row.storyKey}
                      className="min-w-0 overflow-hidden rounded-xl bg-gradient-to-br from-zinc-900/95 via-zinc-950 to-black px-5 py-5 sm:p-6 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] ring-1 ring-white/10"
                    >
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <Checkbox
                            checked={rowSelected}
                            onCheckedChange={(v) => {
                              setSignoffSelectedStoryKeys((prev) => {
                                const next = new Set(prev);
                                if (v === true) next.add(row.storyKey);
                                else next.delete(row.storyKey);
                                return next;
                              });
                            }}
                            className="mt-1 shrink-0"
                            aria-label={`Include ${row.storyKey} in download and publish`}
                          />
                          <div className="min-w-0 space-y-1">
                            <h5 className="text-base font-semibold text-foreground tracking-tight">Final QA Sign-off</h5>
                            <p className="text-sm text-muted-foreground leading-snug">
                              <span className="font-mono text-[#e8c088] font-semibold">{row.storyKey}</span>
                              <span className="text-muted-foreground"> · </span>
                              <span>{row.title}</span>
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 sm:justify-end">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="text-[#d4a574] hover:text-[#e8c088] text-xs h-auto py-1 px-0"
                            onClick={() => window.location.assign(bffAbsoluteUrl('/api/qa/jira/login'))}
                          >
                            Connect Jira (OAuth)
                          </Button>
                          <Badge variant="outline" className={cn('h-fit shrink-0 px-3 py-1', storyQaSealClass(sb))}>
                            {qaJiraBadgeLabel(sb)}
                          </Badge>
                        </div>
                      </div>

                      <div className="mt-6">
                        <p className="text-foreground">
                          <span className="text-3xl sm:text-4xl font-bold tabular-nums">
                            {Math.round(Math.min(100, Math.max(0, row.successRate)))}
                          </span>
                          <span className="text-lg sm:text-xl font-semibold text-zinc-400"> /100</span>
                        </p>
                        <p className="text-sm text-muted-foreground mt-1">Story confidence</p>
                        <p className="text-sm text-zinc-300/95 leading-relaxed mt-2">{storyConfidenceBlurb(sb)}</p>
                      </div>

                      <div className="mt-6 space-y-2">
                        <label htmlFor={cid} className="text-sm font-medium text-foreground">
                          QA comment · final comments
                        </label>
                        <Textarea
                          id={cid}
                          value={storyFinalCommentsByKey[row.storyKey] ?? ''}
                          onChange={(e) =>
                            setStoryFinalCommentsByKey((m) => ({ ...m, [row.storyKey]: e.target.value }))
                          }
                          placeholder="Add or refine the QA comment before publishing..."
                          className="min-h-[120px] resize-y border-white/15 bg-black/35 text-sm text-zinc-100 placeholder:text-muted-foreground"
                        />
                        <p className="text-[11px] text-muted-foreground">
                          Included in downloaded JSON as <span className="font-mono text-zinc-400">final_comments</span> and posted to
                          this Jira story when you run <span className="font-medium text-foreground/90">Publish Final Report</span> (if
                          the field has text).
                        </p>
                      </div>

                      {row.failedScenarioTitles.length > 0 ? (
                        <div className="mt-4 rounded-lg border border-red-500/25 bg-red-950/20 px-3 py-3">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-red-400/95">Failures in Behave</p>
                          <ul className="mt-2 space-y-1.5">
                            {row.failedScenarioTitles.map((t, i) => (
                              <li
                                key={`${row.storyKey}-f-${i}`}
                                className="flex gap-2 text-[11px] leading-snug text-red-100/90"
                              >
                                <span className="font-mono text-[9px] text-red-400/85 shrink-0 select-none">{i + 1}.</span>
                                <span className="break-words">{t}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}

                      {storyErr ? (
                        <p className="mt-3 text-sm text-red-400 border border-red-500/30 rounded-md px-3 py-2" role="alert">
                          {storyErr}
                        </p>
                      ) : null}

                      {storyPhase === 'success' ? (
                        <p className="mt-3 text-sm text-emerald-300 font-medium">
                          QA report published to Jira for {row.storyKey}.
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>

            <Dialog
              open={bulkPublishModal.phase !== 'closed'}
              onOpenChange={(open) => {
                if (!open && bulkPublishModal.phase === 'done') {
                  setBulkPublishModal({ phase: 'closed' });
                }
              }}
            >
              <DialogContent
                className={cn(
                  'dark:bg-[#1e1e1e] dark:border-border max-w-md',
                  publishBusy && '[&>button]:pointer-events-none [&>button]:invisible'
                )}
                onPointerDownOutside={(e) => publishBusy && e.preventDefault()}
                onEscapeKeyDown={(e) => publishBusy && e.preventDefault()}
              >
                {bulkPublishModal.phase === 'working' ? (
                  <>
                    <DialogHeader className="text-center sm:text-center items-center pr-8">
                      <DialogTitle className="text-center">Publishing to Jira</DialogTitle>
                      <DialogDescription className="space-y-4 pt-1 text-center text-balance mx-auto max-w-[min(100%,20rem)]">
                        <p>
                          Completed{' '}
                          <span className="font-semibold tabular-nums text-foreground">
                            {bulkPublishModal.finished}
                          </span>{' '}
                          of <span className="tabular-nums text-foreground">{bulkPublishModal.total}</span>{' '}
                          {bulkPublishModal.total === 1 ? 'story' : 'stories'}.
                        </p>
                        <p
                          className="font-mono text-xs text-[#e8c088] truncate text-center mx-auto max-w-full"
                          title={bulkPublishModal.activeKey}
                        >
                          Current: {bulkPublishModal.activeKey}
                        </p>
                        <div className="flex justify-center py-3">
                          <Loader2 className="h-8 w-8 animate-spin text-[#d4a574]" aria-hidden />
                        </div>
                      </DialogDescription>
                    </DialogHeader>
                  </>
                ) : bulkPublishModal.phase === 'done' ? (
                  <>
                    <DialogHeader className="text-center sm:text-center items-center pr-8">
                      <DialogTitle className="text-center">Publish complete</DialogTitle>
                      <DialogDescription asChild>
                        <div className="space-y-3 text-sm text-muted-foreground pt-1 text-center">
                          <p className="text-balance mx-auto max-w-[min(100%,22rem)]">
                            Successfully published{' '}
                            <span className="font-semibold tabular-nums text-foreground">
                              {bulkPublishModal.published}
                            </span>{' '}
                            of <span className="tabular-nums text-foreground">{bulkPublishModal.totalAttempted}</span>{' '}
                            {bulkPublishModal.totalAttempted === 1 ? 'story' : 'stories'}.
                          </p>
                          {bulkPublishModal.failed.length > 0 ? (
                            <div className="rounded-md border border-red-500/35 bg-red-950/25 px-3 py-2 space-y-1 text-left w-full">
                              <p className="text-xs font-semibold text-red-200">Publishing errors</p>
                              <ul className="text-xs space-y-1 list-disc pl-4 text-red-100/95">
                                {bulkPublishModal.failed.map((f) => (
                                  <li key={f.storyKey}>
                                    <span className="font-mono">{f.storyKey}</span>: {f.error}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                          {bulkPublishModal.commentFailed.length > 0 ? (
                            <div className="rounded-md border border-amber-500/35 bg-amber-950/20 px-3 py-2 space-y-1 text-left w-full">
                              <p className="text-xs font-semibold text-amber-100">Report uploaded, but Jira comment failed</p>
                              <ul className="text-xs space-y-1 list-disc pl-4 text-amber-50/90">
                                {bulkPublishModal.commentFailed.map((c) => (
                                  <li key={`${c.storyKey}-c`}>
                                    <span className="font-mono">{c.storyKey}</span>: {c.error}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                        </div>
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter className="sm:justify-center">
                      <Button type="button" className={ACCENT_BTN} onClick={() => setBulkPublishModal({ phase: 'closed' })}>
                        Close
                      </Button>
                    </DialogFooter>
                  </>
                ) : null}
              </DialogContent>
            </Dialog>

            {anyStoryPublishSuccess ? (
              <div className="mx-auto flex w-full max-w-lg flex-col gap-6 pt-4">
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 px-6 py-8 text-center space-y-5">
                  <p className="text-emerald-100 font-semibold text-lg">At least one story report was published to Jira.</p>
                  <p className="text-sm text-emerald-200/75 leading-relaxed">
                    Use the toolbar above to publish more selected stories or download JSON for your records.
                  </p>
                  <div className="flex flex-wrap justify-center gap-3 pt-1">
                    <Button type="button" className={cn('px-8 rounded-xl', ACCENT_BTN)} onClick={() => navigate('/')}>
                      Complete &amp; Go Home
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="rounded-xl border-border/80 px-8 dark:bg-black/20"
                      onClick={resetSummaryPublish}
                    >
                      Reset publish state
                    </Button>
                  </div>
                </div>

                <div className="rounded-xl border border-border/60 bg-card/50 px-5 py-5 space-y-3 dark:bg-black/25 dark:border-border">
                  <label htmlFor="qa-workflow-feedback" className="text-sm font-medium text-foreground">
                    Comments (optional)
                  </label>
                  <Textarea
                    id="qa-workflow-feedback"
                    value={qaFeedbackNotes}
                    onChange={(e) => {
                      setQaFeedbackNotes(e.target.value);
                      setQaFeedbackSaved(false);
                    }}
                    placeholder="What worked well? What could be better?"
                    className="min-h-[140px] resize-y border-border/70 bg-background dark:bg-black/40 dark:border-border/70 dark:text-zinc-100"
                  />
                  <Button type="button" className={cn('w-fit', ACCENT_BTN)} onClick={handleSaveQaFeedback}>
                    Save feedback
                  </Button>
                  {qaFeedbackSaved ? (
                    <p className="text-xs text-muted-foreground">Feedback saved (demo).</p>
                  ) : null}
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <Card className={cn('border-border/60 shadow-sm', 'dark:border-border')}>
            <CardContent className="p-6 space-y-2">
              <p className="text-sm text-muted-foreground leading-relaxed">
                Summary metrics were not captured. Go back to retest execution, complete a run, then choose{' '}
                <span className="text-foreground font-medium">Next — view summary</span>.
              </p>
            </CardContent>
          </Card>
        )}

        <footer className="flex flex-col-reverse gap-3 border-t border-border/60 pt-6 dark:border-border sm:flex-row sm:items-center sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground justify-start px-0 sm:px-4"
            onClick={handleBackToConfig}
          >
            Back to Retest Config
          </Button>
          {anyStoryPublishSuccess ? (
            <Button type="button" className={cn('sm:min-w-[200px]', ACCENT_BTN)} onClick={() => navigate('/')}>
              Complete &amp; Go Home
            </Button>
          ) : (
            <span className="hidden sm:block sm:w-40" aria-hidden />
          )}
        </footer>
      </div>
    );
  }

  return null;
}
