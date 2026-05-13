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
import { Textarea } from '@/components/ui/textarea';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { apiUrl, bffAbsoluteUrl } from '@/apiBase';
import { fetchJiraLinkedBugs, type JiraLinkedBugRow } from '@/api/jiraBrowse';
import { uploadQaDataToDatabase, uploadXrayReport } from '@/api/publish';
import { listSanityRegressionItemsForStories } from '@/lib/qaPipeline';
import { completedStoryIdsForRun, storyKeysEligibleForDbSave } from '@/lib/storyKeysEligible';
import { useOrchestrationStore } from '@/store/orchestrationStore';

const ACCENT_BTN =
  'bg-[#d4a574] text-[#1a1a1a] hover:bg-[#c49a6c] dark:bg-[#d4a574] dark:text-[#1a1a1a] font-semibold';

type Phase = 'configure' | 'running' | 'summary';

type RetestRunDemoPhase = 'idle' | 'running' | 'complete';

type SummaryPublishPhase = 'idle' | 'publishing' | 'success';

type LogKind = 'run' | 'pass' | 'fail' | 'info';

interface EpicLogLine {
  t: string;
  kind: LogKind;
  msg: string;
}

interface EpicExecutionBlock {
  epicKey: string;
  epicTitle: string;
  lines: EpicLogLine[];
}

/** Retest monitor — same epic-grouped log shape as Execute Test Suite. */
const RETEST_EPICS: EpicExecutionBlock[] = [
  {
    epicKey: 'BUG-RET',
    epicTitle: 'Failed bug retests',
    lines: [
      { t: '16:02:01.102', kind: 'info', msg: 'Playwright 1.48 · chromium · QA env · retest worker' },
      { t: '16:02:01.880', kind: 'run', msg: 'Re-running TC-4: Password Confirmation Match' },
      { t: '16:02:02.410', kind: 'pass', msg: 'TC-4 PASSED on retry attempt 1' },
      { t: '16:02:02.900', kind: 'run', msg: 'Re-running TC-12: API Rate Limiting' },
      { t: '16:02:03.760', kind: 'pass', msg: 'TC-12 PASSED on retry attempt 1' },
      { t: '16:02:04.120', kind: 'run', msg: 'Re-running TC-8: Selfie Camera Access' },
      { t: '16:02:05.330', kind: 'fail', msg: 'TC-8 · camera mock timeout (retry eligible)' },
    ],
  },
  {
    epicKey: 'SANITY',
    epicTitle: 'Sanity & regression',
    lines: [
      { t: '16:02:06.010', kind: 'info', msg: 'Queued downstream sanity slice…' },
      { t: '16:02:06.400', kind: 'run', msg: 'Running: TC-1 Valid user registration' },
      { t: '16:02:07.050', kind: 'pass', msg: 'TC-1 Valid user registration' },
      { t: '16:02:07.200', kind: 'run', msg: 'Running: TC-5 User login success' },
      { t: '16:02:07.880', kind: 'pass', msg: 'TC-5 User login success' },
      { t: '16:02:08.020', kind: 'run', msg: 'Running: TC-10 View user profile' },
      { t: '16:02:08.640', kind: 'pass', msg: 'TC-10 View user profile' },
      { t: '16:02:08.800', kind: 'run', msg: 'Running: TC-11 Password reset flow' },
      { t: '16:02:09.420', kind: 'pass', msg: 'TC-11 Password reset flow' },
    ],
  },
];

const FLAT_RETEST_LINES = RETEST_EPICS.flatMap((e) =>
  e.lines.map((line) => ({
    ...line,
    epicKey: e.epicKey,
    epicTitle: e.epicTitle,
  }))
);

/** Demo milestones — applied on the same timer cadence as Execute Test Suite. */
const RETEST_RUN_MILESTONES = [
  { progress: 14, logs: 3, queued: 5, passed: 1, failed: 0 },
  { progress: 32, logs: 6, queued: 4, passed: 2, failed: 0 },
  { progress: 54, logs: 9, queued: 3, passed: 4, failed: 1 },
  { progress: 76, logs: 12, queued: 2, passed: 5, failed: 1 },
  { progress: 94, logs: 14, queued: 1, passed: 5, failed: 1 },
  { progress: 100, logs: FLAT_RETEST_LINES.length, queued: 0, passed: 6, failed: 1 },
] as const;

/** Timed cadence matches Execute Test Suite demo (~1.4s to completion). */
const RETEST_MILESTONE_MS = [0, 180, 420, 720, 1000, 1250] as const;

const MOCK_RETEST_QUEUED_LABELS = [
  'TC-8 · Selfie Camera Access (retry pending)',
  'TC-REG-040 · Guest checkout smoke',
  'TC-KYC-022 · Document re-upload',
  'TC-PAY-019 · Partial capture',
  'TC-NOTIF-003 · Email bounce handling',
  'TC-ADM-011 · Role permission matrix',
];

const MOCK_RETEST_PASSED_LABELS = [
  'TC-4 PASSED on retry attempt 1',
  'TC-12 PASSED on retry attempt 1',
  'TC-1 Valid user registration',
  'TC-5 User login success',
  'TC-10 View user profile',
  'TC-11 Password reset flow',
];

interface FailedRow {
  id: string;
  title: string;
  retryCount: number;
}

const INITIAL_RETEST_FAILED: FailedRow[] = [
  { id: 'TC-8', title: 'Selfie Camera Access · camera mock timeout', retryCount: 0 },
];

function formatElapsed(ms: number): string {
  if (ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  const cs = Math.floor((ms % 1000) / 100);
  return `${m}:${s.toString().padStart(2, '0')}.${cs}`;
}

function groupRetestLinesForDisplay(
  visibleCount: number
): { epicKey: string; epicTitle: string; lines: EpicLogLine[] }[] {
  const slice = FLAT_RETEST_LINES.slice(0, visibleCount);
  const order: string[] = [];
  const bucket = new Map<string, { epicTitle: string; lines: EpicLogLine[] }>();

  for (const row of slice) {
    const { epicKey, epicTitle, ...line } = row;
    if (!bucket.has(epicKey)) {
      order.push(epicKey);
      bucket.set(epicKey, { epicTitle, lines: [] });
    }
    bucket.get(epicKey)!.lines.push(line);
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

const SUMMARY_METRICS = [
  { label: 'Re-executed', value: '7', valueClass: 'text-foreground' },
  { label: 'Passed', value: '6', valueClass: 'text-emerald-400' },
  { label: 'Still failing', value: '1', valueClass: 'text-orange-400' },
  { label: 'Newly stable', value: '2', valueClass: 'text-foreground' },
  { label: 'Time', value: '1m 24s', valueClass: 'text-foreground' },
] as const;

const QA_COMMENT =
  'All P0/P1 defects resolved on retest. Identified 1 minor edge-case regression in TC-118 logged as PHTN-241 — non-blocking for release. Recommend Go for production deployment with monitoring on the affected payment flow.';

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
  const [visibleLogCount, setVisibleLogCount] = useState(0);
  const [queuedCount, setQueuedCount] = useState(0);
  const [passedCountDisplay, setPassedCountDisplay] = useState(0);
  const [failedCountDisplay, setFailedCountDisplay] = useState(0);
  const [failedRows, setFailedRows] = useState<FailedRow[]>(() =>
    INITIAL_RETEST_FAILED.map((r) => ({ ...r }))
  );
  const [retryLogLines, setRetryLogLines] = useState<{ epicKey: string; msg: string }[]>([]);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [retestRunDemoPhase, setRetestRunDemoPhase] = useState<RetestRunDemoPhase>('idle');
  const [summaryPublishPhase, setSummaryPublishPhase] = useState<SummaryPublishPhase>('idle');
  const [qaFeedbackNotes, setQaFeedbackNotes] = useState('');
  const [qaFeedbackSaved, setQaFeedbackSaved] = useState(false);
  const [publishErr, setPublishErr] = useState<string | null>(null);

  const summaryPublishTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (summaryPublishTimerRef.current) {
        clearTimeout(summaryPublishTimerRef.current);
        summaryPublishTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setSelectedSanity(new Set(sanityItems.map((s) => s.id)));
  }, [sanityItems]);

  useEffect(() => {
    if (screen !== 'configure') return;
    const keys = storyKeysForRetest.filter((k) => typeof k === 'string' && k.includes('-'));
    if (keys.length === 0) {
      setJiraBugRows([]);
      setSelectedBugs(new Set());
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
          setSelectedBugs(new Set(bugs.map((b) => b.id)));
        }
      } catch (e) {
        if (!cancelled) {
          setBugsError(e instanceof Error ? e.message : String(e));
          setJiraBugRows([]);
          setSelectedBugs(new Set());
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

    if (retestRunDemoPhase === 'idle') {
      setElapsedMs(0);
      runStartedAtRef.current = null;
      if (tickRef.current) {
        clearInterval(tickRef.current);
        tickRef.current = null;
      }
      return;
    }

    if (retestRunDemoPhase === 'running') {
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

    if (retestRunDemoPhase === 'complete') {
      if (tickRef.current) {
        clearInterval(tickRef.current);
        tickRef.current = null;
      }
      if (runStartedAtRef.current) {
        const final = Date.now() - runStartedAtRef.current;
        setElapsedMs(final);
      }
    }
  }, [phase, retestRunDemoPhase]);

  useEffect(() => {
    if (retestRunDemoPhase !== 'running') return;

    timersRef.current.forEach((id) => clearTimeout(id));
    timersRef.current = [];

    const schedule = (ms: number, fn: () => void) => {
      const id = window.setTimeout(fn, ms);
      timersRef.current.push(id);
    };

    RETEST_RUN_MILESTONES.forEach((m, i) => {
      schedule(RETEST_MILESTONE_MS[i], () => {
        setProgressPct(m.progress);
        setVisibleLogCount(m.logs);
        setQueuedCount(m.queued);
        setPassedCountDisplay(m.passed);
        setFailedCountDisplay(m.failed);
      });
    });

    schedule(1380, () => {
      setRetestRunDemoPhase('complete');
    });

    return () => {
      timersRef.current.forEach((id) => clearTimeout(id));
      timersRef.current = [];
    };
  }, [retestRunDemoPhase]);

  const handleStartRetestExecution = useCallback(() => {
    if (retestPointerGuardRef.current) return;
    timersRef.current.forEach((id) => clearTimeout(id));
    timersRef.current = [];
    setProgressPct(0);
    setVisibleLogCount(0);
    setQueuedCount(0);
    setPassedCountDisplay(0);
    setFailedCountDisplay(0);
    setFailedRows(INITIAL_RETEST_FAILED.map((r) => ({ ...r })));
    setRetryLogLines([]);
    setRetestRunDemoPhase('running');
  }, []);

  const handleRetestProceedToSummary = useCallback(() => {
    setSummaryPublishPhase('idle');
    setQaFeedbackNotes('');
    setQaFeedbackSaved(false);
    setPublishErr(null);
    setPhase('summary');
  }, []);

  const handlePublishFinalReport = useCallback(async () => {
    if (summaryPublishTimerRef.current) {
      clearTimeout(summaryPublishTimerRef.current);
      summaryPublishTimerRef.current = null;
    }
    setPublishErr(null);
    const testedStoryKeys = storyKeysEligibleForDbSave(useOrchestrationStore.getState().bulkHierarchy);
    if (testedStoryKeys.length === 0) {
      setPublishErr(
        'No stories with Behave results to publish. Run tests in step 5 so the workspace has a report, then try again.'
      );
      return;
    }
    setSummaryPublishPhase('publishing');
    try {
      await uploadQaDataToDatabase({
        sessionId,
        accessToken: jiraAccessToken,
        issueKeys: testedStoryKeys,
      });
      const fallback = (primaryJiraIssueKey || '').trim() || testedStoryKeys[0];
      await uploadXrayReport({
        sessionId,
        accessToken: jiraAccessToken,
        issueId: fallback,
        issueIds: testedStoryKeys,
      });
      setSummaryPublishPhase('success');
    } catch (e) {
      setSummaryPublishPhase('idle');
      setPublishErr(e instanceof Error ? e.message : String(e));
    }
  }, [sessionId, jiraAccessToken, primaryJiraIssueKey]);

  const resetSummaryPublish = useCallback(() => {
    if (summaryPublishTimerRef.current) {
      clearTimeout(summaryPublishTimerRef.current);
      summaryPublishTimerRef.current = null;
    }
    setSummaryPublishPhase('idle');
    setQaFeedbackNotes('');
    setQaFeedbackSaved(false);
    setPublishErr(null);
  }, []);

  const handleSaveQaFeedback = useCallback(() => {
    setQaFeedbackSaved(true);
  }, []);

  const groupedLogs = useMemo(() => groupRetestLinesForDisplay(visibleLogCount), [visibleLogCount]);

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
    timersRef.current.forEach((id) => clearTimeout(id));
    timersRef.current = [];
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
    runStartedAtRef.current = null;
    onBack();
  }, [onBack]);

  const handleBackToConfig = () => {
    timersRef.current.forEach((id) => clearTimeout(id));
    timersRef.current = [];
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
    runStartedAtRef.current = null;
    if (summaryPublishTimerRef.current) {
      clearTimeout(summaryPublishTimerRef.current);
      summaryPublishTimerRef.current = null;
    }
    setSummaryPublishPhase('idle');
    setQaFeedbackNotes('');
    setQaFeedbackSaved(false);
    onBack();
  };

  const retryFailedStable = useCallback((id: string, nextAttempt: number) => {
    setFailedRows((prev) =>
      prev.map((row) => (row.id === id && row.retryCount < 2 ? { ...row, retryCount: row.retryCount + 1 } : row))
    );
    const epic =
      RETEST_EPICS.find((e) => e.lines.some((l) => l.msg.includes(id) || id.includes(l.msg.slice(0, 6))))?.epicKey ??
      'BUG-RET';
    setRetryLogLines((prev) => [
      ...prev,
      {
        epicKey: epic,
        msg: `[retry] ${id} — re-run scheduled (attempt ${nextAttempt}/2)`,
      },
    ]);
  }, []);

  const runningCount = retestRunDemoPhase === 'running' ? 1 : 0;
  const executionComplete = retestRunDemoPhase === 'complete';
  const retestRunIdle = retestRunDemoPhase === 'idle';
  const retestRunRunning = retestRunDemoPhase === 'running';
  const retestRunComplete = retestRunDemoPhase === 'complete';

  const startRetestRun = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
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
            <div className="flex flex-wrap items-center gap-3">
              <h4 className="text-sm font-semibold text-foreground">Suggested sanity &amp; regression tests</h4>
              <Badge variant="secondary" className="font-medium tabular-nums">
                {sanitySelectedCount} selected
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Scenarios from generated Gherkin for the same user stories as above (deduplicated).
            </p>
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
          <div className="space-y-1 min-w-0 flex-1">
            <h3 className="text-xl font-semibold text-foreground tracking-tight">Retest execution</h3>
            <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
              Re-running failed bugs and sanity suites—same live monitor as Execute Test Suite.
            </p>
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
              disabled={retestRunRunning}
              title={
                retestRunComplete
                  ? 'Continue to retest summary'
                  : retestRunRunning
                    ? 'Execution in progress'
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
                  Next
                  <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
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
                Logs stream automatically after Start—expand each epic for detail (same behavior as Execute Test Suite).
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
                  ) : (
                    <>
                      {groupedLogs.map((group) => (
                    <Collapsible
                      key={group.epicKey}
                      defaultOpen={group.epicKey === 'BUG-RET'}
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
                label="Queued"
                value={queuedCount}
                defaultOpen={false}
                className="bg-zinc-800/80 text-zinc-100 dark:bg-zinc-900/90"
              >
                {MOCK_RETEST_QUEUED_LABELS.slice(0, queuedCount).map((s, i) => (
                  <div key={i} className="text-zinc-300 py-0.5 border-b border-white/5 last:border-0 truncate" title={s}>
                    · {s}
                  </div>
                ))}
                {queuedCount === 0 && <p className="text-zinc-500 py-1">Nothing queued.</p>}
              </ExpandableStatusCard>

              <div className="rounded-lg px-4 py-3 border border-white/5 bg-blue-950/70 text-blue-200 border-blue-800/30">
                <p className="text-[11px] font-semibold uppercase tracking-wide opacity-90">Running</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">{runningCount}</p>
                <p className="text-[10px] text-blue-300/80 mt-1">Active worker slot (demo)</p>
              </div>

              <ExpandableStatusCard
                label="Passed"
                value={passedCountDisplay}
                defaultOpen={false}
                className="bg-emerald-950/55 text-emerald-300 border-emerald-800/25"
              >
                {MOCK_RETEST_PASSED_LABELS.slice(0, Math.min(passedCountDisplay, MOCK_RETEST_PASSED_LABELS.length)).map(
                  (s, i) => (
                    <div key={i} className="text-emerald-200/90 py-0.5 border-b border-emerald-900/30 last:border-0">
                      ✓ {s}
                    </div>
                  )
                )}
                {passedCountDisplay === 0 && <p className="text-emerald-500/80 py-1">No passes yet.</p>}
              </ExpandableStatusCard>

              <ExpandableStatusCard
                label="Failed"
                value={executionComplete ? failedRows.length : failedCountDisplay}
                defaultOpen={executionComplete}
                className="bg-red-950/55 text-red-300 border-red-900/30"
              >
                {failedRows.map((f) => (
                  <div
                    key={f.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-red-900/25 last:border-0"
                  >
                    <span className="text-red-100/95 min-w-0">
                      <span className="font-mono text-[10px] text-red-400">{f.id}</span> · {f.title}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={f.retryCount >= 2 || !executionComplete}
                      className="h-7 text-[10px] gap-1 border-red-500/40 text-red-100 hover:bg-red-950/80 shrink-0"
                      onClick={() => retryFailedStable(f.id, f.retryCount + 1)}
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden />
                      Retry ({Math.max(0, 2 - f.retryCount)} left)
                    </Button>
                  </div>
                ))}
                {(executionComplete ? failedRows.length : failedCountDisplay) === 0 && (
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
              onClick={handleRetestProceedToSummary}
            >
              Next — view summary
              <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
            </Button>
          ) : (
            <div className="h-10 sm:h-9" aria-hidden />
          )}
        </footer>
      </div>
    );
  }

  if (phase === 'summary') {
    return (
      <div className="flex flex-col gap-8 min-w-0 pb-4">
        <div className="space-y-1">
          <h3 className="text-xl font-semibold text-foreground tracking-tight">
            Retest Summary &amp; Final Sign-off
          </h3>
          <p className="text-sm text-muted-foreground leading-relaxed max-w-3xl">
            Review the retest results and provide final QA sign-off.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {SUMMARY_METRICS.map((m) => (
            <Card
              key={m.label}
              className={cn('border-border/60 shadow-sm', 'dark:border-border')}
            >
              <CardContent className="p-4 sm:p-5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{m.label}</p>
                <p className={cn('mt-2 text-xl sm:text-2xl font-bold tabular-nums', m.valueClass)}>{m.value}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card className={cn('border-border/60 shadow-sm', 'dark:border-border')}>
          <CardContent className="p-5 sm:p-6 space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <h4 className="text-base font-semibold text-foreground">Final QA Sign-off</h4>
              <div className="flex flex-wrap items-center gap-2 justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-[#d4a574] hover:text-[#e8c088] text-xs h-8"
                  onClick={() => window.location.assign(bffAbsoluteUrl('/api/qa/jira/login'))}
                >
                  Connect Jira (OAuth)
                </Button>
                <Badge
                  variant="outline"
                  className={cn(
                    'shrink-0 border-orange-500/45 bg-orange-950/50 text-orange-200 font-semibold normal-case',
                    'dark:bg-orange-950/40'
                  )}
                >
                  QA PASSED WITH ISSUES
                </Badge>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-baseline gap-2 tabular-nums">
                <span className="text-4xl font-bold tracking-tight text-foreground sm:text-5xl">94</span>
                <span className="text-xl font-semibold text-muted-foreground">/100</span>
                <span className="text-sm font-medium text-muted-foreground ml-1">Confidence Score</span>
              </div>
              <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
                High confidence. 1 minor issue remains but does not block core user flows.
              </p>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium text-foreground">QA Comment</p>
              <div
                className={cn(
                  'rounded-lg border border-border/50 bg-muted/25 px-4 py-3 text-sm leading-relaxed text-muted-foreground',
                  'dark:border-border dark:bg-black/25 dark:text-zinc-300'
                )}
              >
                {QA_COMMENT}
              </div>
            </div>

            {publishErr ? (
              <p className="text-sm text-red-400 border border-red-500/30 rounded-md px-3 py-2" role="alert">
                {publishErr}
              </p>
            ) : null}

            {summaryPublishPhase !== 'success' && (
              <div className="flex flex-col-reverse gap-3 border-t border-border/50 pt-6 dark:border-border sm:flex-row sm:justify-end">
                {sessionId ? (
                  <Button type="button" variant="outline" className="gap-2 border-border/70 bg-background dark:bg-black/20 sm:min-w-[160px]" asChild>
                    <a
                      href={apiUrl(`/api/qa/reports/latest?session_id=${encodeURIComponent(sessionId)}`)}
                      target="_blank"
                      rel="noopener noreferrer"
                      download
                      className="inline-flex items-center justify-center gap-2"
                    >
                      <Download className="h-4 w-4 shrink-0" aria-hidden />
                      Download Report
                    </a>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    className="gap-2 border-border/70 bg-background dark:bg-black/20 sm:min-w-[160px]"
                    disabled
                  >
                    <Download className="h-4 w-4 shrink-0" aria-hidden />
                    Download Report
                  </Button>
                )}
                <Button
                  type="button"
                  className={cn('gap-2 sm:min-w-[240px]', ACCENT_BTN)}
                  disabled={summaryPublishPhase === 'publishing'}
                  onClick={() => void handlePublishFinalReport()}
                >
                  {summaryPublishPhase === 'publishing' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      Publishing…
                    </>
                  ) : (
                    <>
                      <CloudUpload className="h-4 w-4 shrink-0" aria-hidden />
                      Publish Final Report to Jira
                    </>
                  )}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {summaryPublishPhase === 'success' && (
          <div className="mx-auto flex w-full max-w-lg flex-col gap-6">
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 px-6 py-8 text-center space-y-5">
              <p className="text-emerald-100 font-semibold text-lg">Final QA report published to Jira successfully.</p>
              <p className="text-sm text-emerald-200/75 leading-relaxed">
                QA comment synced with linked stories. Stakeholders notified (demo).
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
                  Reset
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
          {summaryPublishPhase !== 'success' ? (
            <span className="hidden sm:block sm:w-40" aria-hidden />
          ) : null}
        </footer>
      </div>
    );
  }

  return null;
}
