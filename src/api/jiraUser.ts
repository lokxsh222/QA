import { apiUrl } from '@/apiBase';
import { hydrateJiraCloudIdFromUrl, readJiraCloudId } from '@/api/jiraBrowse';

/** Shape from `GET /rest/api/3/myself` (proxied as `GET /api/qa/jira/test/me`). */
export interface JiraMyself {
  accountId?: string;
  displayName?: string;
  emailAddress?: string;
  avatarUrls?: Record<string, string>;
}

export function normalizeJiraMyself(raw: unknown): {
  displayName: string;
  firstName: string;
  lastName: string;
} {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const displayName = typeof o.displayName === 'string' ? o.displayName.trim() : '';
  const parts = displayName.split(/\s+/).filter(Boolean);
  const firstName = parts[0] ?? '';
  const lastName = parts.length > 1 ? parts.slice(1).join(' ') : '';
  return { displayName, firstName, lastName };
}

export async function fetchJiraMyself(accessToken: string): Promise<JiraMyself> {
  const trimmed = accessToken.trim();
  if (!trimmed) throw new Error('Missing Jira access token');

  const headers: Record<string, string> = {
    Authorization: `Bearer ${trimmed}`,
    Accept: 'application/json',
  };
  const cloudId = readJiraCloudId();
  if (cloudId) headers['X-Jira-Cloud-Id'] = cloudId;

  const resp = await fetch(apiUrl('/api/qa/jira/test/me'), { headers });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    const detail = data?.detail;
    const message = typeof detail === 'string' ? detail : 'Failed to load Jira profile';
    throw new Error(message);
  }
  return data as JiraMyself;
}

/**
 * Load avatar bytes via BFF (Jira avatar URLs often require OAuth; plain img src cannot).
 * Caller should revoke the returned blob URL when discarding.
 */
export async function fetchJiraProfileAvatarBlobUrl(accessToken: string): Promise<string | null> {
  const trimmed = accessToken.trim();
  if (!trimmed) return null;

  const resp = await fetch(apiUrl('/api/qa/jira/profile/avatar'), {
    headers: {
      Authorization: `Bearer ${trimmed}`,
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) return null;
  const blob = await resp.blob();
  if (!blob.size) return null;
  return URL.createObjectURL(blob);
}
