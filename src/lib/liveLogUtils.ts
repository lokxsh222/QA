/** Live Execution Log — timestamp, Behave line classification, scenario recording labels. */

export type LiveLogKind = 'run' | 'pass' | 'fail' | 'info';

export function formatLogTime(): string {
  const d = new Date();
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${Math.floor(d.getMilliseconds() / 10)
    .toString()
    .padStart(2, '0')}`;
}

function failedCountFromSummary(line: string, re: RegExp): number {
  const m = line.match(re);
  if (!m?.[2]) return 0;
  const n = parseInt(m[2], 10);
  return Number.isFinite(n) ? n : 0;
}

function isBehaveSummaryWithFailures(line: string): boolean {
  if (failedCountFromSummary(line, /(\d+)\s+features?\s+passed,\s*(\d+)\s+failed/i) > 0) return true;
  if (failedCountFromSummary(line, /(\d+)\s+scenarios?\s+passed,\s*(\d+)\s+failed/i) > 0) return true;
  if (failedCountFromSummary(line, /(\d+)\s+steps?\s+passed,\s*(\d+)\s+failed/i) > 0) return true;
  const errScenario = line.match(/(\d+)\s+scenarios?\s+passed,\s*\d+\s+failed,\s*(\d+)\s+error/i);
  if (errScenario && parseInt(errScenario[2], 10) > 0) return true;
  const errStep = line.match(/(\d+)\s+steps?\s+passed,\s*\d+\s+failed,\s*(\d+)\s+error/i);
  if (errStep && parseInt(errStep[2], 10) > 0) return true;
  return false;
}

function isFailureDetailLine(trimmed: string): boolean {
  return (
    /^assert failed:/i.test(trimmed) ||
    /^actual value:/i.test(trimmed) ||
    /^call log:/i.test(trimmed) ||
    /^error:/i.test(trimmed) ||
    /^traceback\b/i.test(trimmed) ||
    /^file "/i.test(trimmed) ||
    /^\s*- (text|paragraph|heading|button|textbox|link|alert|list|listitem|img|checkbox|url):/i.test(trimmed) ||
    /playwright\._impl\._errors\./i.test(trimmed)
  );
}

/** Classify one Behave stdout/stderr line for Live Execution Log coloring. */
export function inferLogKind(line: string, channel: 'stdout' | 'stderr'): LiveLogKind {
  const trimmed = line.trim();
  const l = trimmed.toLowerCase();

  if (channel === 'stderr') {
    if (/error|traceback|assert failed|timeouterror|assertionerror/i.test(l)) return 'fail';
    return 'info';
  }

  if (/\.\.\.\s+failed|\.\.\.\s+error\b/i.test(trimmed)) return 'fail';
  if (/\bassertionerror\b|\bassert\s+failed\b|\bassert\s+false\b/i.test(l)) return 'fail';
  if (/\b(?:failing|errored)\s+scenarios?\b/i.test(l)) return 'fail';
  if (isBehaveSummaryWithFailures(trimmed)) return 'fail';
  if (isFailureDetailLine(trimmed)) return 'fail';

  if (/\.\.\.\s+passed\b/i.test(trimmed)) return 'pass';

  if (/\bpassed\b/i.test(l) && /scenario|feature|step/i.test(l)) {
    if (/\d+\s+failed/i.test(l) && !/,\s*0\s+failed/i.test(l)) return 'fail';
    if (/\d+\s+error/i.test(l) && !/,\s*0\s+error/i.test(l)) return 'fail';
    return 'pass';
  }

  if (/^\s*(?:feature|scenario(?: outline)?)\s*:/i.test(trimmed)) return 'run';
  if (/\bgiven\b|\bwhen\b|\bthen\b/i.test(l)) return 'run';
  if (
    /scenario|feature|\brunning\b/i.test(l) &&
    !/\d+\s+passed/i.test(l) &&
    !/\b(?:failing|errored)\s+scenarios?\b/i.test(l)
  ) {
    return 'run';
  }

  return 'info';
}

/** Use inner text when log lines wrap Behave output in JSON so the scenario parser can match headers. */
export function lineForScenarioParser(raw: string): string {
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

function normalizeScenarioTitle(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function labelMatchesScenario(label: string, scenarioName: string): boolean {
  const norm = normalizeScenarioTitle(scenarioName);
  if (!norm) return false;
  const title = (label.split(' — ').pop() ?? label).trim();
  return normalizeScenarioTitle(title) === norm || label.toLowerCase().includes(norm);
}

/** Scenario still open in the live parser (video often arrives before the next Scenario: line). */
export type OpenScenarioSnapshot = {
  title: string;
  failed: boolean;
  active: boolean;
};

export function openScenarioFromParserState(st: {
  active: boolean;
  scenarioFailed: boolean;
  currentScenarioTitle: string;
}): OpenScenarioSnapshot | null {
  const title = st.currentScenarioTitle.trim();
  if (!title) return null;
  return { title, failed: st.scenarioFailed, active: st.active };
}

/** PASS/FAIL/info for scenario recording rows based on parser outcome labels. */
export function scenarioRecordingLogKind(
  scenarioName: string,
  failedLabels: string[],
  passedLabels: string[],
  openScenario?: OpenScenarioSnapshot | null
): LiveLogKind {
  if (failedLabels.some((label) => labelMatchesScenario(label, scenarioName))) return 'fail';
  if (passedLabels.some((label) => labelMatchesScenario(label, scenarioName))) return 'pass';
  if (
    openScenario?.active &&
    openScenario.title &&
    labelMatchesScenario(openScenario.title, scenarioName)
  ) {
    return openScenario.failed ? 'fail' : 'pass';
  }
  return 'info';
}

export type LiveLogRow = {
  t: string;
  kind: LiveLogKind;
  msg: string;
  videoUrl?: string;
};

function isBehaveRunSummaryLine(msg: string): boolean {
  const t = msg.trim();
  return (
    /^\d+\s+features?\s+passed/i.test(t) ||
    /^\d+\s+scenarios?\s+passed/i.test(t) ||
    /^\d+\s+steps?\s+passed/i.test(t) ||
    /^took\s+\d/i.test(t) ||
    /^failing scenarios?:/i.test(t) ||
    /^errored scenarios?:/i.test(t)
  );
}

function isRecordingMsg(msg: string): boolean {
  return /recording\s·/i.test(msg);
}

function insertRecordingAt<T extends LiveLogRow>(prev: T[], row: T, insertAt: number, scenarioName: string): T[] {
  const norm = normalizeScenarioTitle(scenarioName);
  const dupIdx = prev.findIndex((r) => isRecordingMsg(r.msg) && norm && r.msg.toLowerCase().includes(norm));
  if (dupIdx >= 0) {
    const next = [...prev];
    next[dupIdx] = row;
    return next;
  }
  return [...prev.slice(0, insertAt), row, ...prev.slice(insertAt)];
}

/** Last step line (… passed / … failed) belonging to scenarioName, or -1 if none yet. */
export function findLastCompletedStepIndexForScenario<T extends LiveLogRow>(
  prev: T[],
  scenarioName: string
): number {
  const norm = normalizeScenarioTitle(scenarioName);
  if (!norm) return -1;

  let runningIdx = -1;
  for (let i = 0; i < prev.length; i++) {
    const msg = prev[i].msg;
    if (msg.toLowerCase().includes(norm) && /scenario\s*:/i.test(msg)) runningIdx = i;
  }
  if (runningIdx < 0) return -1;

  let lastStep = -1;
  for (let i = runningIdx + 1; i < prev.length; i++) {
    const msg = prev[i].msg;
    if (/scenario\s*:/i.test(msg) && !msg.toLowerCase().includes(norm)) break;
    if (isBehaveRunSummaryLine(msg)) break;
    if (/\.\.\.\s+(passed|failed)\b/i.test(msg)) lastStep = i;
  }
  return lastStep;
}

export type PendingScenarioRecording<T extends LiveLogRow = LiveLogRow> = {
  scenario: string;
  row: T;
};

/** Insert recording after scenario steps, or hold until steps / next boundary arrive. */
export function applyScenarioRecordingRow<T extends LiveLogRow>(
  prev: T[],
  row: T,
  scenarioName: string,
  pending: PendingScenarioRecording<T> | null
): { rows: T[]; pending: PendingScenarioRecording<T> | null } {
  const insertNow = (p: T[], name: string, r: T) => {
    const stepIdx = findLastCompletedStepIndexForScenario(p, name);
    if (stepIdx < 0) return null;
    return insertRecordingAt(p, r, stepIdx + 1, name);
  };

  let rows = prev;
  let nextPending = pending;

  if (pending) {
    const flushed = insertNow(rows, pending.scenario, pending.row);
    if (flushed) {
      rows = flushed;
      nextPending = null;
    }
  }

  if (!scenarioName.trim()) return { rows: [...rows, row], pending: nextPending };

  const inserted = insertNow(rows, scenarioName, row);
  if (inserted) return { rows: inserted, pending: nextPending };
  return { rows, pending: { scenario: scenarioName, row } };
}

/** Flush a deferred recording when the next scenario or Behave summary line arrives. */
export function flushPendingRecordingOnBoundary<T extends LiveLogRow>(
  prev: T[],
  pending: PendingScenarioRecording<T> | null,
  boundaryLine: string
): { rows: T[]; pending: PendingScenarioRecording<T> | null } {
  if (!pending) return { rows: prev, pending: null };

  const trimmed = boundaryLine.trim();
  const nextScenario =
    /^\s*scenario\s*:/i.test(trimmed) && !labelMatchesScenario(trimmed, pending.scenario);
  if (!nextScenario && !isBehaveRunSummaryLine(trimmed)) {
    return { rows: prev, pending };
  }

  const stepIdx = findLastCompletedStepIndexForScenario(prev, pending.scenario);
  if (stepIdx < 0) return { rows: prev, pending: null };

  return {
    rows: insertRecordingAt(prev, pending.row, stepIdx + 1, pending.scenario),
    pending: null,
  };
}

export function appendLiveLogWithBoundary<T extends LiveLogRow>(
  prev: T[],
  row: T,
  boundaryLine: string,
  pending: PendingScenarioRecording<T> | null
): { rows: T[]; pending: PendingScenarioRecording<T> | null } {
  let rows = [...prev, row];
  if (!pending) return { rows, pending: null };
  const flushed = flushPendingRecordingOnBoundary(rows, pending, boundaryLine);
  return flushed;
}

export function applyRecordingToLiveFlat<T extends LiveLogRow>(
  prev: T[],
  row: T,
  scenario: string,
  pending: PendingScenarioRecording<T> | null
): { rows: T[]; pending: PendingScenarioRecording<T> | null } {
  return applyScenarioRecordingRow(prev, row, scenario, pending);
}

/** Append a scenario recording at the end of the log (retry reruns — do not insert into earlier run history). */
export function appendRecordingRowAtEnd<T extends LiveLogRow>(prev: T[], row: T): T[] {
  return [...prev, row];
}

/** @deprecated Use applyScenarioRecordingRow — kept as thin wrapper for tests. */
export function insertRecordingLogRow<T extends LiveLogRow>(prev: T[], row: T, scenarioName: string): T[] {
  const stepIdx = findLastCompletedStepIndexForScenario(prev, scenarioName);
  if (stepIdx < 0) return [...prev, row];
  return insertRecordingAt(prev, row, stepIdx + 1, scenarioName);
}
