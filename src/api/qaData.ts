import { apiUrl } from '@/apiBase';

/** Preview workspace snapshot (`GET /api/qa/data`). */
export async function fetchQaDataPreview(issueKey?: string | null): Promise<unknown | null> {
  const k = (issueKey || '').trim();
  const path = k ? `/api/qa/data?issue_key=${encodeURIComponent(k)}` : '/api/qa/data';
  try {
    const r = await fetch(apiUrl(path));
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}
