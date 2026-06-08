/** Serializable Execute step (step 5) UI for workflow resume. */

export type PersistedExecutePhase = 'idle' | 'running' | 'complete';

export interface PersistedExecuteLogLine {
  epicKey: string;
  epicTitle: string;
  t: string;
  kind: 'run' | 'pass' | 'fail' | 'info';
  msg: string;
}

export interface PersistedFailedRow {
  id: string;
  title: string;
  behaveScenarioName: string;
  scenarioReportKey: string;
  retryCount: number;
}

export interface PersistedExecuteStepSnapshot {
  phase: PersistedExecutePhase;
  progressPct: number;
  elapsedMs: number;
  queuedCount: number;
  passedCountDisplay: number;
  failedCountDisplay: number;
  passedDetailLabels: string[];
  liveFailedLabels: string[];
  liveFlat: PersistedExecuteLogLine[];
  failedRows: PersistedFailedRow[];
  publishPhase?: 'idle' | 'publishing' | 'success';
  publishedBugs?: { scenario: string; issue_key: string; story_key?: string }[];
}

const MAX_PERSISTED_LOG_LINES = 250;

export function trimExecuteLogLines(
  lines: PersistedExecuteLogLine[]
): PersistedExecuteLogLine[] {
  if (lines.length <= MAX_PERSISTED_LOG_LINES) return lines;
  return lines.slice(lines.length - MAX_PERSISTED_LOG_LINES);
}

export function parseBehaveLogTimestamp(line: string): string {
  const m = line.match(/^\[(\d{2}:\d{2}:\d{2}(?:\.\d+)?)\]/);
  return m ? m[1] : '';
}

export function liveFlatFromStdout(
  stdout: string,
  inferKind: (line: string, channel: 'stdout' | 'stderr') => PersistedExecuteLogLine['kind']
): PersistedExecuteLogLine[] {
  const rows: PersistedExecuteLogLine[] = [];
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const t = parseBehaveLogTimestamp(line) || '—';
    rows.push({
      epicKey: 'BEHAVE',
      epicTitle: 'Behave test run',
      t,
      kind: inferKind(line, 'stdout'),
      msg: line,
    });
  }
  return trimExecuteLogLines(rows);
}

export interface SessionRunMeta {
  duration_ms?: number;
  stdout?: string;
  stderr?: string;
  started_at?: string;
  finished_at?: string;
  returncode?: number;
}

/** Resolve elapsed ms from server run_meta, client timer, or fallback. */
export function durationMsFromRunMeta(
  meta: SessionRunMeta | null | undefined,
  clientElapsedMs: number
): number {
  const fromMeta = Number(meta?.duration_ms) || 0;
  if (fromMeta > 0) return fromMeta;
  if (clientElapsedMs > 0) return clientElapsedMs;
  if (meta?.started_at && meta?.finished_at) {
    const start = Date.parse(meta.started_at);
    const end = Date.parse(meta.finished_at);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      return end - start;
    }
  }
  return 0;
}
