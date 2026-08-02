import { eq } from "drizzle-orm";
import { JIRA_BASE_URL } from "../config";
import { db } from "./db";
import { decryptSecret, encryptSecret } from "./tokenCrypto";
import { jiraAuthSettingsTable } from "@shared/schema";

export type JiraRemoteAuth =
  | { kind: "oauth"; accessToken: string; cloudId: string; jiraBaseUrl: string | null }
  | { kind: "basic"; email: string; apiToken: string; jiraBaseUrl: string };

function normalizeJiraBaseUrl(raw: string): string {
  return raw.trim().replace(/\/$/, "");
}

export async function storeApiTokenForUser(
  userId: string,
  jiraBaseUrl: string,
  jiraEmail: string,
  apiToken: string,
): Promise<void> {
  if (!db) throw new Error("Database not configured");
  const tokenEnc = await encryptSecret(apiToken);
  const base = normalizeJiraBaseUrl(jiraBaseUrl);

  const existing = await db
    .select({ jiraSettingId: jiraAuthSettingsTable.jiraSettingId })
    .from(jiraAuthSettingsTable)
    .where(eq(jiraAuthSettingsTable.userId, userId))
    .limit(1);

  const patch = {
    authType: "api_token" as const,
    jiraBaseUrl: base,
    jiraEmail: jiraEmail.trim().toLowerCase(),
    oauthAccessTokenEnc: tokenEnc,
    oauthRefreshTokenEnc: null,
    oauthExpiresAt: null,
    jiraCloudId: null,
    connectionStatus: "connected",
    connectedAt: new Date(),
    updatedAt: new Date(),
  };

  if (existing.length > 0) {
    await db.update(jiraAuthSettingsTable).set(patch).where(eq(jiraAuthSettingsTable.userId, userId));
  } else {
    await db.insert(jiraAuthSettingsTable).values({ userId, ...patch });
  }
}

export function resolveJiraSiteUrl(): string {
  const base = JIRA_BASE_URL?.trim();
  if (!base) {
    throw new Error("JIRA_BASE_URL is not configured in .env");
  }
  return normalizeJiraBaseUrl(base);
}

/** Load OAuth or API-token Jira credentials for server-side Jira API calls. */
export async function getJiraRemoteAuth(userId: string): Promise<JiraRemoteAuth | null> {
  const { getValidOAuthAccessToken } = await import("./jiraOAuth");
  const oauth = await getValidOAuthAccessToken(userId);
  if (oauth) {
    return {
      kind: "oauth",
      accessToken: oauth.accessToken,
      cloudId: oauth.cloudId,
      jiraBaseUrl: oauth.jiraBaseUrl,
    };
  }

  if (!db) return null;
  const rows = await db
    .select()
    .from(jiraAuthSettingsTable)
    .where(eq(jiraAuthSettingsTable.userId, userId))
    .limit(1);
  const row = rows[0];
  if (!row || row.connectionStatus !== "connected") return null;

  if (row.authType === "api_token" && row.oauthAccessTokenEnc && row.jiraBaseUrl && row.jiraEmail) {
    const apiToken = await decryptSecret(row.oauthAccessTokenEnc);
    if (!apiToken) return null;
    return {
      kind: "basic",
      email: row.jiraEmail,
      apiToken,
      jiraBaseUrl: row.jiraBaseUrl,
    };
  }

  return null;
}

export async function jiraUserHasConnection(userId: string): Promise<boolean> {
  return !!(await getJiraRemoteAuth(userId));
}
