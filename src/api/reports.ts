import { bffAbsoluteUrl } from '@/apiBase';
import type { SessionRunMeta } from '@/lib/executeStepSnapshot';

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

export async function fetchSessionRunMeta(sessionId: string): Promise<SessionRunMeta | null> {
  const sid = (sessionId || '').trim();
  if (!sid) return null;
  const r = await fetch(
    bffAbsoluteUrl(`/api/qa/reports/run-meta?session_id=${encodeURIComponent(sid)}`)
  );
  if (!r.ok) return null;
  try {
    const data = await r.json();
    return data && typeof data === 'object' ? (data as SessionRunMeta) : null;
  } catch {
    return null;
  }
}
