import { apiUrl } from '@/apiBase';

export async function fetchHealth(): Promise<{ ok: boolean; status?: unknown }> {
  try {
    const r = await fetch(apiUrl('/health'));
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: (data as { status?: unknown }).status ?? data };
  } catch {
    return { ok: false };
  }
}
