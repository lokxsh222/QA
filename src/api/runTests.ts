import { bffAbsoluteUrl, newId } from '@/apiBase';

export interface StreamRunTestsOptions {
  sessionId: string;
  apiBaseUrl: string;
  /** Legacy single-story hint for run metadata when `storyIds` is omitted. */
  storyId?: string;
  /** When set and non-empty, Behave runs only these session story folders (scoped execution). */
  storyIds?: string[];
  /** When set and non-empty, Behave gets `-n` for each (scenario name substring). */
  scenarioNames?: string[];
  accessToken?: string | null;
  runnerAccountId?: string | null;
  runnerDisplayName?: string | null;
  onLog?: (channel: 'stdout' | 'stderr', line: string) => void;
  signal?: AbortSignal;
}

/** Lets React commit batched state updates between streamed log lines. */
function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** NDJSON stream from `POST /api/qa/run-tests/stream` (parity with QA-Agent-Frontend App.jsx). */
export async function streamRunTests(opts: StreamRunTestsOptions): Promise<{ returncode: number; stdout: string; stderr: string }> {
  const { sessionId, apiBaseUrl, storyId, storyIds, scenarioNames, accessToken, runnerAccountId, runnerDisplayName, onLog, signal } = opts;
  const body: Record<string, unknown> = {
    task_id: newId(),
    api_base_url: apiBaseUrl,
    session_id: sessionId,
    persist_to_db: true,
  };
  if (storyIds && storyIds.length > 0) {
    body.story_ids = storyIds;
  }
  if (scenarioNames && scenarioNames.length > 0) {
    body.scenario_names = scenarioNames;
  }
  if ((storyId || '').trim()) {
    body.story_id = storyId!.trim();
  }
  const ra = (runnerAccountId || '').trim();
  const rd = (runnerDisplayName || '').trim();
  if (ra) body.runner_account_id = ra;
  if (rd) body.runner_display_name = rd;
  const runUrl = bffAbsoluteUrl('/api/qa/run-tests/stream');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (accessToken?.trim()) headers.Authorization = `Bearer ${accessToken.trim()}`;
  const res = await fetch(runUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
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

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n');
    buffer = parts.pop() ?? '';
    for (const line of parts) {
      const t = line.trim();
      if (!t) continue;
      let ev: { type?: string; line?: string; channel?: string; returncode?: number; message?: string };
      try {
        ev = JSON.parse(t) as typeof ev;
      } catch {
        continue;
      }
      if (ev.type === 'log' && typeof ev.line === 'string') {
        if (ev.channel === 'stderr') {
          accStderr += `${ev.line}\n`;
          onLog?.('stderr', ev.line);
        } else {
          accStdout += `${ev.line}\n`;
          onLog?.('stdout', ev.line);
        }
        if (onLog) {
          await yieldMacrotask();
        }
      } else if (ev.type === 'done') {
        returncode = typeof ev.returncode === 'number' ? ev.returncode : -1;
        sawDone = true;
      } else if (ev.type === 'error') {
        throw new Error(ev.message || 'Stream error');
      }
    }
  }

  const tail = buffer.trim();
  if (tail) {
    try {
      const ev = JSON.parse(tail) as {
        type?: string;
        line?: string;
        channel?: string;
        returncode?: number;
        message?: string;
      };
      if (ev.type === 'log' && typeof ev.line === 'string') {
        if (ev.channel === 'stderr') {
          accStderr += `${ev.line}\n`;
          onLog?.('stderr', ev.line);
        } else {
          accStdout += `${ev.line}\n`;
          onLog?.('stdout', ev.line);
        }
        if (onLog) {
          await yieldMacrotask();
        }
      }
      if (ev.type === 'done') {
        returncode = typeof ev.returncode === 'number' ? ev.returncode : -1;
        sawDone = true;
      }
      if (ev.type === 'error') {
        throw new Error(ev.message || 'Stream error');
      }
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
    }
  }

  if (!sawDone) {
    throw new Error('Run stream ended without completion');
  }

  return { returncode, stdout: accStdout, stderr: accStderr };
}
