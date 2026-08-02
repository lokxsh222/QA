import type { Request } from "express";
import { createHash } from "crypto";
import { eq, sql } from "drizzle-orm";
import { db, isDatabaseUnreachableError } from "./db";
import { usersTable, jiraAuthSettingsTable } from "@shared/schema";
import type { SessionPayload } from "./session";
import {
  fetchAccessibleResources,
  fetchJiraMyself,
  pickJiraCloudResource,
  type JiraMyself,
  type AtlassianTokenResponse,
} from "./jiraOAuth";

type OAuthJiraAuth = {
  kind: "oauth";
  accessToken: string;
  cloudId: string;
  jiraBaseUrl: string | null;
};

export type BaUserIdentity = Omit<SessionPayload, "exp">;

/** QA pattern: read OAuth access token from Authorization: Bearer header. */
export function accessTokenFromRequest(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    return token || null;
  }
  return null;
}

/** Build Jira API auth from a Bearer access token (QA jira_oauth_client.get_cloud_id). */
export async function jiraRemoteAuthFromAccessToken(
  accessToken: string,
  options?: { preferredCloudId?: string; preferredSiteUrl?: string; userId?: string },
): Promise<OAuthJiraAuth> {
  const resources = await fetchAccessibleResources(accessToken);

  let preferredCloudId = options?.preferredCloudId;
  let preferredSiteUrl = options?.preferredSiteUrl;

  if (!preferredCloudId && !preferredSiteUrl && options?.userId && db) {
    const rows = await db
      .select({
        jiraCloudId: jiraAuthSettingsTable.jiraCloudId,
        jiraBaseUrl: jiraAuthSettingsTable.jiraBaseUrl,
      })
      .from(jiraAuthSettingsTable)
      .where(eq(jiraAuthSettingsTable.userId, options.userId))
      .limit(1);
    preferredCloudId = rows[0]?.jiraCloudId ?? undefined;
    preferredSiteUrl = rows[0]?.jiraBaseUrl ?? undefined;
  }

  const primary = pickJiraCloudResource(resources, { preferredCloudId, preferredSiteUrl });
  if (!primary?.id) {
    throw new Error("No Jira Cloud site accessible for this token.");
  }
  return {
    kind: "oauth",
    accessToken,
    cloudId: primary.id,
    jiraBaseUrl: primary.url?.replace(/\/$/, "") ?? null,
  };
}

/** Stable BA user id from Atlassian accountId when Postgres is unavailable. */
export function baUserIdFromJiraAccountId(accountId: string): string {
  const h = createHash("sha256").update(`ba-ui:jira:${accountId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function identityFromJiraProfile(myself: JiraMyself): BaUserIdentity {
  const email = (myself.emailAddress || `${myself.accountId}@atlassian.local`).trim().toLowerCase();
  const displayName = myself.displayName?.trim() || email.split("@")[0] || "User";
  return {
    userId: baUserIdFromJiraAccountId(myself.accountId),
    email,
    displayName,
  };
}

/** Resolve BA session user from Atlassian Bearer token (/myself → users_table.jiraAccountId). */
export async function resolveBaUserFromAccessToken(
  accessToken: string,
  options?: { preferredSiteUrl?: string },
): Promise<BaUserIdentity> {
  const auth = await jiraRemoteAuthFromAccessToken(accessToken, {
    preferredSiteUrl: options?.preferredSiteUrl,
  });
  const myself = await fetchJiraMyself(accessToken, auth.cloudId);
  if (!myself.accountId) throw new Error("Jira did not return an account id.");

  const jiraIdentity = identityFromJiraProfile(myself);

  if (!db) {
    console.warn("[auth] Database not configured — using Jira-only identity for", jiraIdentity.email);
    return jiraIdentity;
  }

  const email = jiraIdentity.email;
  const displayName = jiraIdentity.displayName;

  try {
  const byJira = await db
    .select({
      userId: usersTable.userId,
      email: usersTable.email,
      displayName: usersTable.displayName,
      jiraAccountId: usersTable.jiraAccountId,
    })
    .from(usersTable)
    .where(eq(usersTable.jiraAccountId, myself.accountId))
    .limit(1);

  if (byJira.length > 0) {
    return {
      userId: byJira[0].userId,
      email: byJira[0].email || email,
      displayName: byJira[0].displayName || displayName,
    };
  }

  const byEmail = await db
    .select({ userId: usersTable.userId, jiraAccountId: usersTable.jiraAccountId })
    .from(usersTable)
    .where(eq(usersTable.email, email))
    .limit(1);

  if (byEmail.length > 0 && !byEmail[0].jiraAccountId) {
    await db
      .update(usersTable)
      .set({
        displayName,
        authProvider: "jira",
        jiraAccountId: myself.accountId,
        updatedAt: sql`NOW()`,
      })
      .where(eq(usersTable.userId, byEmail[0].userId));
    return {
      userId: byEmail[0].userId,
      email,
      displayName,
    };
  }

  const [created] = await db
    .insert(usersTable)
    .values({
      email,
      displayName,
      authProvider: "jira",
      jiraAccountId: myself.accountId,
      passwordHash: null,
      isActive: 1,
    })
    .returning({ userId: usersTable.userId });

  return {
    userId: created.userId,
    email,
    displayName,
  };
  } catch (e) {
    if (isDatabaseUnreachableError(e)) {
      console.warn(
        "[auth] Database unavailable — using Jira-only identity for",
        jiraIdentity.email,
        "(",
        e instanceof Error ? e.message : e,
        ")",
      );
      return jiraIdentity;
    }
    throw e;
  }
}

export type JiraMeResponse = BaUserIdentity & {
  jiraAccountId?: string | null;
  jiraConnected: boolean;
  jiraAuthType: string;
  jiraBaseUrl: string | null;
  jiraProfile: Record<string, unknown>;
};

/** QA GET /api/qa/jira/test/me — profile for the Bearer token holder. */
export async function fetchJiraMeForBearerToken(accessToken: string): Promise<JiraMeResponse> {
  const user = await resolveBaUserFromAccessToken(accessToken);
  const auth = await jiraRemoteAuthFromAccessToken(accessToken, { userId: user.userId });
  const myself = await fetchJiraMyself(accessToken, auth.cloudId);
  return {
    ...user,
    jiraAccountId: myself.accountId,
    jiraConnected: true,
    jiraAuthType: "oauth",
    jiraBaseUrl: auth.jiraBaseUrl,
    jiraProfile: myself as unknown as Record<string, unknown>,
  };
}

/** Persist OAuth tokens in DB after callback (refresh support); login UX still uses Bearer token. */
export async function storeCallbackTokensForUser(
  userId: string,
  tokens: AtlassianTokenResponse,
  cloudId: string,
  siteUrl: string,
  jiraEmail: string,
): Promise<void> {
  const { storeOAuthTokensForUser } = await import("./jiraOAuth");
  await storeOAuthTokensForUser(userId, tokens, cloudId, siteUrl.replace(/\/$/, ""), jiraEmail);
}
