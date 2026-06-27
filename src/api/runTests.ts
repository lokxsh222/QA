import { bffAbsoluteUrl, newId } from '@/apiBase';

export interface RunTestsSummary {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
}

export interface RunTestsPersistencePayload {
  persisted?: boolean;
  execution_uid?: string;
  summary?: RunTestsSummary;
  reason?: string;
  error?: string;
}

export interface StreamRunTestsOptions {
  sessionId: string;
  apiBaseUrl: string;
  /** Legacy single-story hint for run metadata when `storyIds` is omitted. */
  storyId?: string;
  /** When set and non-empty, Behave runs only these session story folders (scoped execution). */
  storyIds?: string[];
  /** When set and non-empty, Behave gets `-n` for each (scenario name substring). */
  scenarioNames?: string[];
  /** Jira key for DB `jira_details` linkage when persisting execute results. */
  issueKey?: string;
  issueKeys?: string[];
  /** Default true — upsert to Postgres after Behave completes (backend). */
  persistResults?: boolean;
  accessToken?: string | null;
  onLog?: (channel: 'stdout' | 'stderr', line: string) => void;
  signal?: AbortSignal;
}

export interface RunTestsDoneEvent {
  type?: 'done';
  returncode: number;
  run_id?: string;
  execution_uid?: string;
  summary?: RunTestsSummary;
  persistence?: RunTestsPersistencePayload;
}

export interface PersistExecutionResultsOptions {
  sessionId: string;
  storyIds?: string[];
  issueKey?: string;
  issueKeys?: string[];
  accessToken?: string | null;
}

export interface PersistExecutionResultsResponse extends RunTestsPersistencePayload {
  stories?: { story_id?: string; persisted?: boolean; reason?: string }[];
}

export type { RunTestsPersistencePayload as ExecutePersistenceResult };

/** Lets React commit batched state updates between streamed log lines. */
function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function runTestsHeaders(accessToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  return headers;
}

export function buildRunTestsRequestBody(opts: StreamRunTestsOptions): Record<string, unknown> {
  const body: Record<string, unknown> = {
    task_id: newId(),
    api_base_url: opts.apiBaseUrl,
    session_id: opts.sessionId,
    persist_results: opts.persistResults !== false,
  };
  if (opts.storyIds && opts.storyIds.length > 0) {
    body.story_ids = opts.storyIds;
  }
  if (opts.scenarioNames && opts.scenarioNames.length > 0) {
    body.scenario_names = opts.scenarioNames;
  }
  if ((opts.storyId || '').trim()) {
    body.story_id = opts.storyId!.trim();
  }
  const issueKey = (opts.issueKey || '').trim();
  if (issueKey) body.issue_key = issueKey;
  if (opts.issueKeys && opts.issueKeys.length > 0) {
    body.issue_keys = opts.issueKeys;
  }
  return body;
}

/**
 * Re-sync session Behave report → Postgres (`POST /api/qa/persist-execution-results`).
 * Use after multi-stream execute when the last stream may not include all stories.
 */
export async function persistExecutionResults(
  opts: PersistExecutionResultsOptions
): Promise<PersistExecutionResultsResponse> {
  const sessionId = (opts.sessionId || '').trim();
  if (!sessionId) throw new Error('sessionId is required');

  const body: Record<string, unknown> = { session_id: sessionId };
  if (opts.storyIds?.length) body.story_ids = opts.storyIds;
  const issueKey = (opts.issueKey || '').trim();
  if (issueKey) body.issue_key = issueKey;
  if (opts.issueKeys?.length) body.issue_keys = opts.issueKeys;

  const resp = await fetch(bffAbsoluteUrl('/api/qa/persist-execution-results'), {
    method: 'POST',
    headers: runTestsHeaders(opts.accessToken),
    body: JSON.stringify(body),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data as { detail?: string })?.detail || 'Failed to persist execution results');
  }
  return data as PersistExecutionResultsResponse;
}

function parseStreamEvent(line: string): (RunTestsDoneEvent & { type?: string; line?: string; channel?: string; message?: string }) | null {
  const t = line.trim();
  if (!t) return null;
  try {
    return JSON.parse(t) as RunTestsDoneEvent & { type?: string; line?: string; channel?: string; message?: string };
  } catch {
    return null;
  }
}

/** NDJSON stream from `POST /api/qa/run-tests/stream`. */
export async function streamRunTests(
  opts: StreamRunTestsOptions
): Promise<{ returncode: number; stdout: string; stderr: string; done?: RunTestsDoneEvent }> {
  const { onLog, signal, accessToken } = opts;
  const res = await fetch(bffAbsoluteUrl('/api/qa/run-tests/stream'), {
    method: 'POST',
    headers: runTestsHeaders(accessToken),
    body: JSON.stringify(buildRunTestsRequestBody(opts)),
    signal,
  });

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errBody = (await res.json()) as { detail?: unknown };
      const d = errBody?.detail;
      if (typeof d === 'string') msg = d;
      else if (d) msg = JSON.stringify(d);
    } catch {
      try {
        const t = await res.text();
        if (t) msg = t.slice(0, 500);
      } catch {
        /* ignore */
      }
    }
    throw new Error(msg);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error('No response body');

  const decoder = new TextDecoder();
  let buffer = '';
  let accStdout = '';
  let accStderr = '';
  let returncode = -1;
  let sawDone = false;
  let doneEvent: RunTestsDoneEvent | undefined;

  const handleEvent = async (ev: {
    type?: string;
    line?: string;
    channel?: string;
    message?: string;
    returncode?: number;
    run_id?: string;
    execution_uid?: string;
    summary?: RunTestsSummary;
    persistence?: RunTestsPersistencePayload;
  }) => {
    if (ev.type === 'heartbeat') {
      return;
    }
    if (ev.type === 'log' && typeof ev.line === 'string') {
      if (ev.channel === 'stderr') {
        accStderr += `${ev.line}\n`;
        onLog?.('stderr', ev.line);
      } else {
        accStdout += `${ev.line}\n`;
        onLog?.('stdout', ev.line);
      }
      if (onLog) await yieldMacrotask();
      return;
    }
    if (ev.type === 'done') {
      returncode = typeof ev.returncode === 'number' ? ev.returncode : -1;
      doneEvent = {
        type: 'done',
        returncode,
        run_id: ev.run_id,
        execution_uid: ev.execution_uid ?? ev.persistence?.execution_uid,
        summary: ev.summary ?? ev.persistence?.summary,
        persistence: ev.persistence,
      };
      sawDone = true;
      return;
    }
    if (ev.type === 'error') {
      throw new Error(ev.message || 'Stream error');
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n');
    buffer = parts.pop() ?? '';
    for (const line of parts) {
      const ev = parseStreamEvent(line);
      if (ev) await handleEvent(ev);
    }
  }

  const tailEv = parseStreamEvent(buffer);
  if (tailEv) await handleEvent(tailEv);

  if (!sawDone) {
    throw new Error('Run stream ended without completion');
  }

  return { returncode, stdout: accStdout, stderr: accStderr, done: doneEvent };
}

export interface StreamFrontendPocRunOptions {
  frontendBaseUrl: string;
  headless?: boolean;
  /** Gherkin from POST /generate — required on AKS (stateless pods). */
  generatedFeature?: string;
  /** When set, Behave gets `-n` for each (scenario name substring). */
  scenarioNames?: string[];
  onLog?: (channel: 'stdout' | 'stderr', line: string) => void;
  onVideo?: (filename: string, scenario: string, contentBase64?: string) => void;
  signal?: AbortSignal;
}

/** Runs Behave + Playwright via BFF → QA-Agent-Frontend-Testing POST /run/stream (live NDJSON). */
export async function streamFrontendPocRun(
  opts: StreamFrontendPocRunOptions
): Promise<{ returncode: number; stdout: string; stderr: string }> {
  const { onLog, onVideo, signal, frontendBaseUrl } = opts;
  const base = frontendBaseUrl.trim().replace(/\/$/, '');
  const params = new URLSearchParams();
  if (opts.headless === true) params.set('headless', 'true');
  if (opts.headless === false) params.set('headless', 'false');
  const qs = params.toString();
  const path = bffAbsoluteUrl('/api/qa/frontend-poc/run/stream') + (qs ? `?${qs}` : '');

  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      frontend_base_url: base,
      ...(opts.generatedFeature?.trim()
        ? { generated_feature: opts.generatedFeature.trim() }
        : {}),
      ...(opts.scenarioNames && opts.scenarioNames.length > 0
        ? { scenario_names: opts.scenarioNames }
        : {}),
    }),
    signal,
  });

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errBody = (await res.json()) as { detail?: unknown };
      const d = errBody?.detail;
      if (typeof d === 'string') msg = d;
      else if (d) msg = JSON.stringify(d);
    } catch {
      try {
        const t = await res.text();
        if (t) msg = t.slice(0, 500);
      } catch {
        /* ignore */
      }
    }
    throw new Error(msg);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error('No response body');

  const decoder = new TextDecoder();
  let buffer = '';
  let accStdout = '';
  let accStderr = '';
  let returncode = -1;
  let sawDone = false;

  const handleEvent = async (ev: {
    type?: string;
    line?: string;
    channel?: string;
    message?: string;
    returncode?: number;
    filename?: string;
    scenario?: string;
    content_base64?: string;
  }) => {
    if (ev.type === 'heartbeat') {
      return;
    }
    if (ev.type === 'log' && typeof ev.line === 'string') {
      if (ev.channel === 'stderr') {
        accStderr += `${ev.line}\n`;
        onLog?.('stderr', ev.line);
      } else {
        accStdout += `${ev.line}\n`;
        onLog?.('stdout', ev.line);
      }
      if (onLog) await yieldMacrotask();
      return;
    }
    if (ev.type === 'video' && typeof ev.filename === 'string') {
      const b64 = typeof ev.content_base64 === 'string' ? ev.content_base64 : undefined;
      onVideo?.(ev.filename, typeof ev.scenario === 'string' ? ev.scenario : '', b64);
      if (onVideo) await yieldMacrotask();
      return;
    }
    if (ev.type === 'done') {
      returncode = typeof ev.returncode === 'number' ? ev.returncode : -1;
      sawDone = true;
      return;
    }
    if (ev.type === 'error') {
      throw new Error(ev.message || 'Stream error');
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n');
    buffer = parts.pop() ?? '';
    for (const line of parts) {
      const ev = parseStreamEvent(line);
      if (ev) await handleEvent(ev);
    }
  }

  const tailEv = parseStreamEvent(buffer);
  if (tailEv) await handleEvent(tailEv);

  if (!sawDone) {
    throw new Error('Playwright run stream ended without completion');
  }

  return { returncode, stdout: accStdout, stderr: accStderr };
}
