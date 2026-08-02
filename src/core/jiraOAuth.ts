import {
  JIRA_BASE_URL,
  JIRA_CLIENT_ID,
  JIRA_CLIENT_SECRET,
  JIRA_OAUTH_FRONTEND_URL,
  JIRA_REDIRECT_URI,
} from "../config";
import { outboundFetch } from "./outboundFetch";
import { decryptSecret, encryptSecret } from "./tokenCrypto";
import { signJiraOAuthState } from "./jiraOAuthState";
import { db } from "./db";
import { jiraAuthSettingsTable, usersTable } from "@shared/schema";
import { and, eq, ne } from "drizzle-orm";

export const JIRA_OAUTH_SCOPES = [
  "read:jira-work",
  "write:jira-work",
  "read:jira-user",
  "offline_access",
].join(" ");

export function isJiraOAuthConfigured(): boolean {
  return !!(JIRA_CLIENT_ID && JIRA_REDIRECT_URI);
}

export function isJiraOAuthCallbackConfigured(): boolean {
  return !!(JIRA_CLIENT_ID && JIRA_CLIENT_SECRET && JIRA_REDIRECT_URI && JIRA_OAUTH_FRONTEND_URL);
}

/** QA agent uses prompt=consent only — no login_hint or account mismatch checks. */
export const JIRA_OAUTH_QA_PROMPT = "consent";

/** Authorize scopes (matches QA routes_qa.py jira_oauth_login). */
export const JIRA_OAUTH_QA_SCOPES = "read:jira-work write:jira-work read:jira-user";

/** Re-auth + account picker — used only for /connect link flow. */
export const JIRA_OAUTH_LOGIN_PROMPT = "login select_account";

export function buildJiraAuthorizeUrl(options?: {
  state?: string;
  /**
   * Atlassian accepts space-separated prompts, e.g. "login select_account consent" to force
   * picking a different account instead of reusing the browser SSO session.
   */
  prompt?: string;
  loginHint?: string;
  /** OAuth max_age=0 requests fresh authentication (when supported). */
  maxAge?: number;
}): string {
  const params = new URLSearchParams({
    audience: "api.atlassian.com",
    client_id: JIRA_CLIENT_ID!,
    scope: JIRA_OAUTH_SCOPES,
    redirect_uri: JIRA_REDIRECT_URI!,
    response_type: "code",
  });
  if (options?.prompt?.trim()) params.set("prompt", options.prompt.trim());
  if (options?.state) params.set("state", options.state);
  if (options?.loginHint?.trim()) params.set("login_hint", options.loginHint.trim());
  if (options?.maxAge !== undefined) params.set("max_age", String(options.maxAge));
  return `https://auth.atlassian.com/authorize?${params.toString()}`;
}

/** Log out of Atlassian SSO in the browser, then continue to the given absolute URL. */
export function buildAtlassianLogoutUrl(continueUrl: string): string {
  return `https://id.atlassian.com/logout?continue=${encodeURIComponent(continueUrl)}`;
}

/**
 * QA dynamic login (routes_qa.py jira_oauth_login):
 * GET /api/auth/jira/login → auth.atlassian.com/authorize?prompt=consent
 * Identity = whoever Atlassian authenticates (no login_hint, no email mismatch guard).
 */
export function buildQaStyleAuthorizeUrl(): string {
  const params = new URLSearchParams({
    audience: "api.atlassian.com",
    client_id: JIRA_CLIENT_ID!,
    scope: JIRA_OAUTH_QA_SCOPES,
    redirect_uri: JIRA_REDIRECT_URI!,
    response_type: "code",
    prompt: JIRA_OAUTH_QA_PROMPT,
  });
  return `https://auth.atlassian.com/authorize?${params.toString()}`;
}

/**
 * BA login: direct Atlassian authorize with login_hint + account picker.
 * Account switching uses GET /api/auth/jira/login/switch (short logout continue URL).
 */
export function buildOAuthLoginStartUrl(loginHint?: string, signedState?: string): string {
  const hint = loginHint?.trim().toLowerCase();
  const state = signedState ?? signJiraOAuthState({ mode: "login", loginHint: hint });
  return buildJiraAuthorizeUrl({
    state,
    prompt: `${JIRA_OAUTH_LOGIN_PROMPT} consent`,
    loginHint: hint,
    maxAge: 0,
  });
}

export type AtlassianTokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
};

export type AtlassianResource = {
  id: string;
  url: string;
  name: string;
  scopes: string[];
};

export type JiraMyself = {
  accountId: string;
  emailAddress?: string;
  displayName?: string;
};

export async function exchangeAuthorizationCode(code: string): Promise<AtlassianTokenResponse> {
  const res = await outboundFetch("https://auth.atlassian.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: JIRA_CLIENT_ID,
      client_secret: JIRA_CLIENT_SECRET,
      code,
      redirect_uri: JIRA_REDIRECT_URI,
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Token exchange failed (${res.status}): ${text}`);
  }
  return (await res.json()) as AtlassianTokenResponse;
}

export async function refreshAccessToken(refreshToken: string): Promise<AtlassianTokenResponse> {
  const res = await outboundFetch("https://auth.atlassian.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      grant_type: "refresh_token",
      client_id: JIRA_CLIENT_ID,
      client_secret: JIRA_CLIENT_SECRET,
      refresh_token: refreshToken,
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Token refresh failed (${res.status}): ${text}`);
  }
  return (await res.json()) as AtlassianTokenResponse;
}

const ACCESSIBLE_RESOURCES_CACHE_TTL_MS = 60_000;
const accessibleResourcesCache = new Map<string, { at: number; data: AtlassianResource[] }>();
const accessibleResourcesInflight = new Map<string, Promise<AtlassianResource[]>>();

export async function fetchAccessibleResources(accessToken: string): Promise<AtlassianResource[]> {
  const cacheKey = accessToken.slice(0, 48);
  const cached = accessibleResourcesCache.get(cacheKey);
  if (cached && Date.now() - cached.at < ACCESSIBLE_RESOURCES_CACHE_TTL_MS) {
    return cached.data;
  }

  let inflight = accessibleResourcesInflight.get(cacheKey);
  if (!inflight) {
    inflight = (async () => {
      const res = await outboundFetch("https://api.atlassian.com/oauth/token/accessible-resources", {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
        },
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`accessible-resources failed (${res.status}): ${text}`);
      }
      return (await res.json()) as AtlassianResource[];
    })();
    accessibleResourcesInflight.set(cacheKey, inflight);
  }

  try {
    const data = await inflight;
    accessibleResourcesCache.set(cacheKey, { at: Date.now(), data });
    return data;
  } finally {
    accessibleResourcesInflight.delete(cacheKey);
  }
}

/** Pick Jira Cloud site: explicit cloudId/site wins, then optional JIRA_BASE_URL hint, then first resource. */
export function pickJiraCloudResource(
  resources: AtlassianResource[],
  options?: { preferredCloudId?: string; preferredSiteUrl?: string },
): AtlassianResource | null {
  if (!resources.length) return null;

  if (options?.preferredCloudId?.trim()) {
    const byId = resources.find((r) => r.id === options.preferredCloudId!.trim());
    if (byId) return byId;
  }

  if (options?.preferredSiteUrl?.trim()) {
    const wanted = options.preferredSiteUrl.trim().replace(/\/$/, "").toLowerCase();
    const exact = resources.find((r) => r.url?.replace(/\/$/, "").toLowerCase() === wanted);
    if (exact) return exact;
    try {
      const wantedHost = new URL(wanted).hostname.toLowerCase();
      const byHost = resources.find((r) => {
        try {
          return new URL(r.url).hostname.toLowerCase() === wantedHost;
        } catch {
          return false;
        }
      });
      if (byHost) return byHost;
    } catch {
      /* ignore */
    }
  }

  const configured = JIRA_BASE_URL?.trim().replace(/\/$/, "").toLowerCase();
  if (configured) {
    const exact = resources.find((r) => r.url?.replace(/\/$/, "").toLowerCase() === configured);
    if (exact) return exact;
    try {
      const configuredHost = new URL(configured).hostname.toLowerCase();
      const byHost = resources.find((r) => {
        try {
          return new URL(r.url).hostname.toLowerCase() === configuredHost;
        } catch {
          return false;
        }
      });
      if (byHost) return byHost;
    } catch {
      /* ignore invalid JIRA_BASE_URL */
    }
  }

  return resources[0];
}

export type JiraSiteOption = { url: string; label: string };

/** Sites offered at login / in UI (JIRA_SITES env, else JIRA_BASE_URL, else Photon defaults). */
export function parseJiraSitesFromEnv(): JiraSiteOption[] {
  const raw = process.env.JIRA_SITES?.trim();
  if (raw) {
    return raw
      .split(",")
      .map((s) => s.trim().replace(/\/$/, ""))
      .filter(Boolean)
      .map((url) => {
        let label = url;
        try {
          label = new URL(url.startsWith("http") ? url : `https://${url}`).hostname;
        } catch {
          /* keep url */
        }
        return { url: url.startsWith("http") ? url : `https://${url}`, label };
      });
  }
  if (JIRA_BASE_URL?.trim()) {
    const url = JIRA_BASE_URL.trim().replace(/\/$/, "");
    let label = url;
    try {
      label = new URL(url).hostname;
    } catch {
      /* keep */
    }
    return [{ url, label }];
  }
  return [
    { url: "https://photon.atlassian.net", label: "photon.atlassian.net" },
    { url: "https://photontest.atlassian.net", label: "photontest.atlassian.net" },
  ];
}

export async function updateUserJiraSite(
  userId: string,
  cloudId: string,
  siteUrl: string,
): Promise<void> {
  if (!db) throw new Error("Database not configured");
  const base = siteUrl.trim().replace(/\/$/, "");
  const existing = await db
    .select({ jiraSettingId: jiraAuthSettingsTable.jiraSettingId })
    .from(jiraAuthSettingsTable)
    .where(eq(jiraAuthSettingsTable.userId, userId))
    .limit(1);
  if (existing.length === 0) {
    throw new Error("Jira is not connected for this user.");
  }
  await db
    .update(jiraAuthSettingsTable)
    .set({
      jiraCloudId: cloudId,
      jiraBaseUrl: base,
      updatedAt: new Date(),
    })
    .where(eq(jiraAuthSettingsTable.userId, userId));
}

export async function fetchJiraMyself(accessToken: string, cloudId: string): Promise<JiraMyself> {
  const res = await outboundFetch(`https://api.atlassian.com/ex/jira/${cloudId}/rest/api/3/myself`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Jira /myself failed (${res.status}): ${text}`);
  }
  return (await res.json()) as JiraMyself;
}

export async function storeOAuthTokensForUser(
  userId: string,
  tokens: AtlassianTokenResponse,
  cloudId: string,
  jiraBaseUrl: string,
  jiraEmail: string,
): Promise<void> {
  if (!db) throw new Error("Database not configured");
  const accessEnc = await encryptSecret(tokens.access_token);
  const refreshEnc = tokens.refresh_token ? await encryptSecret(tokens.refresh_token) : null;
  const expiresAt =
    tokens.expires_in != null
      ? new Date(Date.now() + tokens.expires_in * 1000)
      : new Date(Date.now() + 3600 * 1000);

  const existing = await db
    .select({ jiraSettingId: jiraAuthSettingsTable.jiraSettingId })
    .from(jiraAuthSettingsTable)
    .where(eq(jiraAuthSettingsTable.userId, userId))
    .limit(1);

  const patch = {
    authType: "oauth" as const,
    jiraBaseUrl,
    jiraEmail,
    jiraCloudId: cloudId,
    oauthAccessTokenEnc: accessEnc,
    oauthRefreshTokenEnc: refreshEnc,
    oauthExpiresAt: expiresAt,
    connectionStatus: "connected",
    connectedAt: new Date(),
    updatedAt: new Date(),
  };

  if (existing.length > 0) {
    await db
      .update(jiraAuthSettingsTable)
      .set(patch)
      .where(eq(jiraAuthSettingsTable.userId, userId));
  } else {
    await db.insert(jiraAuthSettingsTable).values({ userId, ...patch });
  }
}

/** Returns an error message if this Atlassian account is already linked to another BA user. */
export async function assertJiraAccountAvailable(
  accountId: string,
  forBaUserId: string,
): Promise<string | null> {
  if (!db) return "Database not configured";
  const rows = await db
    .select({ userId: usersTable.userId })
    .from(usersTable)
    .where(
      and(eq(usersTable.jiraAccountId, accountId), ne(usersTable.userId, forBaUserId)),
    )
    .limit(1);
  if (rows.length > 0) {
    return "This Atlassian account is already linked to another BA user.";
  }
  return null;
}

/** Attach Atlassian OAuth tokens to an existing BA user without switching accounts. */
export async function linkJiraOAuthToBaUser(
  baUserId: string,
  profile: JiraMyself,
  tokens: AtlassianTokenResponse,
  cloudId: string,
  siteUrl: string,
): Promise<void> {
  if (!db) throw new Error("Database not configured");
  const conflict = await assertJiraAccountAvailable(profile.accountId, baUserId);
  if (conflict) throw new Error(conflict);

  const jiraEmail = (profile.emailAddress || `${profile.accountId}@atlassian.local`).trim().toLowerCase();
  const displayName = profile.displayName?.trim() || jiraEmail.split("@")[0] || "User";

  await db
    .update(usersTable)
    .set({
      jiraAccountId: profile.accountId,
      email: jiraEmail,
      displayName,
      authProvider: "jira",
      updatedAt: new Date(),
    })
    .where(eq(usersTable.userId, baUserId));

  await storeOAuthTokensForUser(
    baUserId,
    tokens,
    cloudId,
    siteUrl.replace(/\/$/, ""),
    jiraEmail,
  );
}

export async function getValidOAuthAccessToken(userId: string): Promise<{
  accessToken: string;
  cloudId: string;
  jiraBaseUrl: string | null;
} | null> {
  if (!db) return null;
  const rows = await db
    .select()
    .from(jiraAuthSettingsTable)
    .where(eq(jiraAuthSettingsTable.userId, userId))
    .limit(1);
  const row = rows[0];
  if (!row?.oauthAccessTokenEnc || !row.jiraCloudId || row.authType !== "oauth") return null;

  let accessToken = await decryptSecret(row.oauthAccessTokenEnc);
  if (!accessToken) return null;

  const expiresAt = row.oauthExpiresAt ? new Date(row.oauthExpiresAt).getTime() : 0;
  const needsRefresh = expiresAt > 0 && Date.now() > expiresAt - 60_000;

  if (needsRefresh && row.oauthRefreshTokenEnc) {
    const refreshToken = await decryptSecret(row.oauthRefreshTokenEnc);
    if (refreshToken) {
      try {
        const refreshed = await refreshAccessToken(refreshToken);
        await storeOAuthTokensForUser(
          userId,
          refreshed,
          row.jiraCloudId,
          row.jiraBaseUrl || "",
          row.jiraEmail || "",
        );
        accessToken = refreshed.access_token;
      } catch (e) {
        console.error("[jiraOAuth] refresh failed:", e);
        return null;
      }
    }
  }

  return {
    accessToken,
    cloudId: row.jiraCloudId,
    jiraBaseUrl: row.jiraBaseUrl,
  };
}
