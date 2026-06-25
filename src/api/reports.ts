import { bffAbsoluteUrl } from '@/apiBase';

export async function saveSessionBehaveReport(opts: {
  sessionId: string;
  report: unknown;
  runMeta?: Record<string, unknown>;
}): Promise<void> {
  const sessionId = (opts.sessionId || '').trim();
  if (!sessionId) throw new Error('sessionId is required');

  const body: Record<string, unknown> = {
    session_id: sessionId,
    report: opts.report,
  };
  if (opts.runMeta && Object.keys(opts.runMeta).length > 0) {
    body.run_meta = opts.runMeta;
  }

  const resp = await fetch(bffAbsoluteUrl('/api/qa/reports/save'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await resp.json().catch(() => ({}))) as { detail?: string; message?: string };
  if (!resp.ok) {
    throw new Error(data.detail || data.message || `Failed to save Behave report (${resp.status})`);
  }
}

export async function fetchLatestReport(sessionId: string): Promise<unknown | null> {
  const sid = (sessionId || '').trim();
  if (!sid) return null;
  const r = await fetch(
    bffAbsoluteUrl(`/api/qa/reports/latest?session_id=${encodeURIComponent(sid)}`)
  );
  if (!r.ok) return null;
  try {
    return await r.json();
  } catch {
    return null;
  }
}
