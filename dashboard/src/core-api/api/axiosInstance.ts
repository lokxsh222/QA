/** QA-style Jira OAuth token stored in browser; sent as Authorization: Bearer on API calls. */

export const JIRA_ACCESS_TOKEN_KEY = 'ba_jira_access_token';
export const LAST_JIRA_EMAIL_KEY = 'ba_last_jira_email';
/** Atlassian accountId bound to the stored Bearer token (prevents cross-user token reuse). */
const JIRA_TOKEN_ACCOUNT_KEY = 'ba_jira_token_account_id';
/** Active BA session's Atlassian accountId — must match JIRA_TOKEN_ACCOUNT_KEY. */
const ACTIVE_JIRA_ACCOUNT_KEY = 'ba_active_jira_account_id';

export function getStoredJiraAccessToken(): string | null {
  try {
    const token = sessionStorage.getItem(JIRA_ACCESS_TOKEN_KEY);
    if (!token) return null;

    const tokenAccount = sessionStorage.getItem(JIRA_TOKEN_ACCOUNT_KEY);
    const activeAccount = sessionStorage.getItem(ACTIVE_JIRA_ACCOUNT_KEY);
    if (tokenAccount && activeAccount && tokenAccount !== activeAccount) {
      clearStoredJiraAccessToken();
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export function setStoredJiraAccessToken(token: string, jiraAccountId?: string | null): void {
  try {
    sessionStorage.setItem(JIRA_ACCESS_TOKEN_KEY, token);
    if (jiraAccountId?.trim()) {
      sessionStorage.setItem(JIRA_TOKEN_ACCOUNT_KEY, jiraAccountId.trim());
    } else {
      sessionStorage.removeItem(JIRA_TOKEN_ACCOUNT_KEY);
    }
  } catch {
    /* ignore */
  }
}

export function setActiveJiraAccountId(jiraAccountId: string | null | undefined): void {
  try {
    if (jiraAccountId?.trim()) {
      sessionStorage.setItem(ACTIVE_JIRA_ACCOUNT_KEY, jiraAccountId.trim());
    } else {
      sessionStorage.removeItem(ACTIVE_JIRA_ACCOUNT_KEY);
    }
  } catch {
    /* ignore */
  }
}

export function clearStoredJiraAccessToken(): void {
  try {
    sessionStorage.removeItem(JIRA_ACCESS_TOKEN_KEY);
    sessionStorage.removeItem(JIRA_TOKEN_ACCOUNT_KEY);
    sessionStorage.removeItem(ACTIVE_JIRA_ACCOUNT_KEY);
  } catch {
    /* ignore */
  }
}

export function getLastJiraEmail(): string | null {
  try {
    const fromLocal = localStorage.getItem(LAST_JIRA_EMAIL_KEY);
    if (fromLocal) return fromLocal;
    // Migrate legacy sessionStorage value
    const fromSession = sessionStorage.getItem(LAST_JIRA_EMAIL_KEY);
    if (fromSession) {
      localStorage.setItem(LAST_JIRA_EMAIL_KEY, fromSession);
      sessionStorage.removeItem(LAST_JIRA_EMAIL_KEY);
      return fromSession;
    }
    return null;
  } catch {
    return null;
  }
}

export function setLastJiraEmail(email: string): void {
  try {
    const normalized = email.trim().toLowerCase();
    localStorage.setItem(LAST_JIRA_EMAIL_KEY, normalized);
    sessionStorage.removeItem(LAST_JIRA_EMAIL_KEY);
  } catch {
    /* ignore */
  }
}

export function jiraBearerHeaders(): Record<string, string> {
  const token = getStoredJiraAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Parse JSON API responses; surface a clear error when HTML is returned instead. */
export async function parseApiJson<T = unknown>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') ?? '';
  const text = await res.text();
  if (!text.trim()) {
    throw new Error(res.ok ? 'Empty response from server' : `Request failed (${res.status})`);
  }
  if (!contentType.includes('application/json') && text.trimStart().startsWith('<')) {
    throw new Error(
      res.ok
        ? 'Server returned HTML instead of JSON. Is the UI server running on http://localhost:8080?'
        : `Request failed (${res.status}). Restart the UI server and try again.`,
    );
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(
      res.ok
        ? 'Invalid JSON response from server'
        : `Request failed (${res.status}): ${text.slice(0, 120)}`,
    );
  }
}

/** Fetch opts: cookie session + QA Bearer token when present. */
export function apiFetchInit(init: RequestInit = {}): RequestInit {
  const bearer = jiraBearerHeaders();
  const headers = {
    ...(init.headers as Record<string, string> | undefined),
    ...bearer,
  };
  return {
    credentials: 'include',
    ...init,
    headers: Object.keys(headers).length ? headers : init.headers,
  };
}

function filenameFromContentDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = /filename\*?=(?:UTF-8''|")?([^";]+)/i.exec(header);
  return match?.[1]?.trim().replace(/^"|"$/g, '') || fallback;
}

/** Authenticated GET download (sends Bearer + session cookie; use instead of window.open for /api/*). */
export async function downloadAuthenticatedGet(url: string, fallbackFilename: string): Promise<void> {
  const res = await fetch(url, apiFetchInit());
  if (!res.ok) {
    const text = await res.text();
    let message = `Download failed (${res.status})`;
    try {
      const body = JSON.parse(text) as { message?: string };
      if (body.message) message = body.message;
    } catch {
      /* binary or non-json error body */
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const filename = filenameFromContentDisposition(res.headers.get('Content-Disposition'), fallbackFilename);
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(objectUrl);
}
