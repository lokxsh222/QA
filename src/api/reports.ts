import { bffAbsoluteUrl } from '@/apiBase';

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
