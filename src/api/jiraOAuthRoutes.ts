import { Router, type Request, type Response } from "express";
import { eq, sql } from "drizzle-orm";
import { db, databaseUnreachableMessage, isDatabaseUnreachableError } from "../core/db";
import {
  buildJiraAuthorizeUrl,
  exchangeAuthorizationCode,
  JIRA_OAUTH_LOGIN_PROMPT,
  fetchAccessibleResources,
  fetchJiraMyself,
  getValidOAuthAccessToken,
  isJiraOAuthCallbackConfigured,
  isJiraOAuthConfigured,
  linkJiraOAuthToBaUser,
  pickJiraCloudResource,
  storeOAuthTokensForUser,
} from "../core/jiraOAuth";
import { isTlsCertificateError } from "../core/outboundFetch";
import { signJiraOAuthState, verifyJiraOAuthState } from "../core/jiraOAuthState";
import { BASE_PATH, JIRA_OAUTH_FRONTEND_URL, JIRA_REDIRECT_URI, apiPath, withAppBasePath } from "../config";
import { clearSessionCookie, getSessionFromRequest } from "../core/session";
import {
  accessTokenFromRequest,
  fetchJiraMeForBearerToken,
  jiraRemoteAuthFromAccessToken,
} from "../core/jiraBearerAuth";
import { jiraAuthSettingsTable, userSessionsTable, usersTable } from "@shared/schema";
import { requireAuth } from "./authMiddleware";

function getClientIp(req: Request): string | null {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string") return forwarded.split(",")[0].trim();
  return req.socket.remoteAddress || null;
}

/** Post-OAuth redirect must use the same host as the callback so the session cookie is sent. */
function resolveOAuthFrontendUrl(req: Request): string {
  const configured = (JIRA_OAUTH_FRONTEND_URL || `http://localhost:8080${BASE_PATH}`).replace(/\/$/, "");
  const requestHost = req.get("host");
  try {
    const front = new URL(withAppBasePath(configured));
    if (requestHost) {
      return `${front.protocol}//${requestHost}${front.pathname === "/" ? "" : front.pathname}`;
    }
    if (JIRA_REDIRECT_URI) {
      const callback = new URL(JIRA_REDIRECT_URI);
      return `${callback.protocol}//${callback.host}${front.pathname === "/" ? "" : front.pathname}`;
    }
  } catch {
    /* fall through */
  }
  return withAppBasePath(configured);
}

async function upsertUserFromJiraProfile(
  profile: { accountId: string; emailAddress?: string; displayName?: string },
  tokens: Awaited<ReturnType<typeof exchangeAuthorizationCode>>,
  cloudId: string,
  siteUrl: string,
  req: Request,
): Promise<{ userId: string; email: string; displayName: string; jiraAccountId: string }> {
  if (!db) throw new Error("Database not configured");

  const email = (profile.emailAddress || `${profile.accountId}@atlassian.local`).trim().toLowerCase();
  const displayName = profile.displayName?.trim() || email.split("@")[0] || "User";

  // Each Atlassian accountId maps to exactly one BA user (dynamic multi-user login).
  const byJira = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.jiraAccountId, profile.accountId))
    .limit(1);

  let userId: string;
  if (byJira.length > 0) {
    userId = byJira[0].userId;
    await db
      .update(usersTable)
      .set({
        email,
        displayName,
        authProvider: "jira",
        updatedAt: sql`NOW()`,
      })
      .where(eq(usersTable.userId, userId));
  } else {
    // Link legacy local account with same email when not yet bound to Atlassian.
    const byEmail = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.email, email))
      .limit(1);

    if (byEmail.length > 0 && !byEmail[0].jiraAccountId) {
      userId = byEmail[0].userId;
      await db
        .update(usersTable)
        .set({
          displayName,
          authProvider: "jira",
          jiraAccountId: profile.accountId,
          updatedAt: sql`NOW()`,
        })
        .where(eq(usersTable.userId, userId));
    } else {
      const [created] = await db
        .insert(usersTable)
        .values({
          email,
          displayName,
          authProvider: "jira",
          jiraAccountId: profile.accountId,
          passwordHash: null,
          isActive: 1,
        })
        .returning({ userId: usersTable.userId });
      userId = created.userId;
    }
  }

  await storeOAuthTokensForUser(userId, tokens, cloudId, siteUrl.replace(/\/$/, ""), email);

  await db.insert(userSessionsTable).values({
    userId,
    eventType: "login",
    loginAt: sql`NOW()`,
    ipAddress: getClientIp(req),
    userAgent: req.headers["user-agent"] || null,
  });

  return { userId, email, displayName, jiraAccountId: profile.accountId };
}

function sanitizeReturnTo(raw: unknown, fallback: string): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//")) {
    return fallback;
  }
  return raw.split("?")[0] || fallback;
}

export function createJiraOAuthRouter(): Router {
  const router = Router();

  /** Entry point for bookmarks — sign-in starts from the BA login form. */
  router.get("/login", (req: Request, res: Response) => {
    if (!isJiraOAuthConfigured()) {
      return res.status(503).json({
        message: "Jira OAuth is not configured. Set JIRA_CLIENT_ID and JIRA_REDIRECT_URI.",
      });
    }
    const front = resolveOAuthFrontendUrl(req);
    res.redirect(`${front}/`);
  });

  /**
   * SSO OAuth start after BA login form (email + password collected in UI).
   * Redirects to Atlassian with login_hint; password is entered on Atlassian SSO screen.
   */
  router.get("/login/start", (req: Request, res: Response) => {
    if (!isJiraOAuthConfigured()) {
      return res.status(503).json({
        message: "Jira OAuth is not configured. Set JIRA_CLIENT_ID and JIRA_REDIRECT_URI.",
      });
    }
    const email = typeof req.query.email === "string" ? req.query.email.trim().toLowerCase() : "";
    if (!email) {
      return res.status(400).json({ message: "email query parameter is required." });
    }
    const pickAccount =
      req.query.pickAccount === "1" || req.query.pickAccount === "true";
    const jiraSite =
      typeof req.query.jiraSite === "string" ? req.query.jiraSite.trim().replace(/\/$/, "") : "";
    clearSessionCookie(res);
    const state = signJiraOAuthState({
      mode: "login",
      loginHint: email,
      jiraSiteUrl: jiraSite || undefined,
    });
    console.info(
      "[jira-oauth] SSO login/start for",
      email,
      pickAccount ? "(account picker)" : "",
      jiraSite ? `site=${jiraSite}` : "",
    );
    res.redirect(
      buildJiraAuthorizeUrl({
        state,
        prompt: pickAccount ? "login select_account consent" : `${JIRA_OAUTH_LOGIN_PROMPT} consent`,
        loginHint: email,
        maxAge: 0,
      }),
    );
  });

  router.get("/login/switch", (req: Request, res: Response) => {
    const email = typeof req.query.email === "string" ? req.query.email : "";
    const pick = req.query.pickAccount ?? "1";
    const q = new URLSearchParams({ email, pickAccount: String(pick) });
    res.redirect(apiPath(`/api/auth/jira/login/start?${q.toString()}`));
  });

  /** Link Atlassian OAuth to the currently logged-in BA user. */
  router.get("/connect", requireAuth, (req: Request, res: Response) => {
    if (!isJiraOAuthConfigured()) {
      return res.status(503).json({
        message: "Jira OAuth is not configured. Set JIRA_CLIENT_ID and JIRA_REDIRECT_URI.",
      });
    }
    const returnTo = sanitizeReturnTo(req.query.returnTo, "/");
    const pickAccount =
      req.query.pickAccount === "1" || req.query.pickAccount === "true";
    const useConsent =
      req.query.consent === "1" || req.query.consent === "true";
    const state = signJiraOAuthState({
      mode: "link",
      userId: req.baUser!.userId,
      returnTo,
    });
    console.info(
      "[jira-oauth] connect start for",
      req.baUser!.email,
      useConsent ? "(QA consent screen)" : pickAccount ? "(account picker)" : "",
    );
    res.redirect(
      buildJiraAuthorizeUrl({
        state,
        ...(useConsent
          ? { prompt: "consent" }
          : pickAccount
            ? { prompt: "select_account" as const }
            : { loginHint: req.baUser!.email }),
      }),
    );
  });

  router.get("/callback", async (req: Request, res: Response) => {
    if (!isJiraOAuthCallbackConfigured()) {
      return res.status(503).json({
        message: "Jira OAuth callback is not fully configured (client id, secret, redirect URI, frontend URL).",
      });
    }

    const code = typeof req.query.code === "string" ? req.query.code : "";
    const oauthError = typeof req.query.error === "string" ? req.query.error : "";
    const stateRaw = typeof req.query.state === "string" ? req.query.state : "";
    const front = resolveOAuthFrontendUrl(req);
    const oauthStateEarly = stateRaw ? verifyJiraOAuthState(stateRaw) : null;

    if (oauthError) {
      return res.redirect(
        `${front}/?oauth=error&reason=${encodeURIComponent(oauthError)}`,
      );
    }
    if (!code) {
      return res.redirect(`${front}/?oauth=error&reason=missing_code`);
    }

    const oauthState = oauthStateEarly;
    if (stateRaw && !oauthState) {
      return res.redirect(`${front}/?oauth=error&reason=invalid_oauth_state`);
    }

    try {
      const tokens = await exchangeAuthorizationCode(code);

      if (!tokens.access_token) {
        return res.redirect(`${front}/?oauth=error&reason=missing_access_token`);
      }

      const resources = await fetchAccessibleResources(tokens.access_token);
      const preferredSite =
        oauthState?.mode === "login" ? oauthState.jiraSiteUrl : undefined;
      const primary = pickJiraCloudResource(resources, {
        preferredSiteUrl: preferredSite,
      });
      if (!primary?.id) {
        return res.redirect(`${front}/?oauth=error&reason=no_jira_site`);
      }

      const myself = await fetchJiraMyself(tokens.access_token, primary.id);
      const returnedEmail = (myself.emailAddress || "").trim().toLowerCase();
      console.info(
        "[jira-oauth] callback identity:",
        myself.accountId,
        returnedEmail || "(no email)",
      );

      if (oauthState?.mode === "link") {
        const session = getSessionFromRequest(req);
        if (!session || session.userId !== oauthState.userId) {
          return res.redirect(`${front}/?oauth=error&reason=session_user_mismatch`);
        }

        await linkJiraOAuthToBaUser(
          oauthState.userId,
          myself,
          tokens,
          primary.id,
          primary.url,
        );

        const returnPath = oauthState.returnTo.startsWith("/")
          ? oauthState.returnTo
          : "/settings/auth";
        return res.redirect(`${front}${returnPath}?oauth=linked`);
      }

      let loggedInAs = returnedEmail || myself.accountId;
      try {
        const user = await upsertUserFromJiraProfile(
          myself,
          tokens,
          primary.id,
          primary.url,
          req,
        );
        loggedInAs = user.email;
        console.info(
          "[jira-oauth] persisted OAuth tokens for",
          user.email,
          user.jiraAccountId,
        );
      } catch (persistErr) {
        console.warn(
          "[jira-oauth] token persist failed (still returning token like QA):",
          persistErr instanceof Error ? persistErr.message : persistErr,
        );
      }

      clearSessionCookie(res);
      const tokenParam = encodeURIComponent(tokens.access_token);
      const returnUrl = `${front}/?token=${tokenParam}`;
      console.info("[jira-oauth] login complete (QA token redirect), user:", loggedInAs);
      res.redirect(returnUrl);
    } catch (e) {
      console.error("[jira-oauth] callback error:", e);
      if (isDatabaseUnreachableError(e)) {
        return res.redirect(
          `${front}/?oauth=error&reason=${encodeURIComponent("database_unreachable")}`,
        );
      }
      if (isTlsCertificateError(e)) {
        return res.redirect(`${front}/?oauth=error&reason=ssl_certificate`);
      }
      const msg = e instanceof Error ? e.message : "callback_failed";
      res.redirect(`${front}/?oauth=error&reason=${encodeURIComponent(msg.slice(0, 200))}`);
    }
  });

  /** QA pattern: raw Jira /myself for the Bearer token holder. */
  router.get("/test/me", async (req: Request, res: Response) => {
    const token = accessTokenFromRequest(req);
    if (!token) {
      return res.status(401).json({ message: "Missing or invalid Authorization header" });
    }
    try {
      const auth = await jiraRemoteAuthFromAccessToken(token);
      const myself = await fetchJiraMyself(token, auth.cloudId);
      res.json(myself);
    } catch (e) {
      console.error("[jira-oauth] test/me error:", e);
      res.status(401).json({ message: "LOGIN_REQUIRED" });
    }
  });

  router.get("/me", async (req: Request, res: Response) => {
    const bearer = accessTokenFromRequest(req);
    if (bearer) {
      try {
        const me = await fetchJiraMeForBearerToken(bearer);
        return res.json(me);
      } catch (e) {
        const isExpired =
          e instanceof Error &&
          (e.message.includes("accessible-resources failed (401)") ||
            e.message.includes("Jira /myself failed (401)"));
        if (isExpired) {
          console.info("[jira-oauth] bearer token expired — client should restore or re-login");
        } else {
          console.error("[jira-oauth] me (bearer) error:", e);
        }
        if (isDatabaseUnreachableError(e)) {
          return res.status(503).json({
            message:
              "Database tables missing. From BA-UI/phtnai-agentic-ai run: npm run db:push — then restart and log in again.",
          });
        }
        return res.status(401).json({ message: "Invalid or expired Jira token." });
      }
    }

    if (!req.baUser) {
      const session = getSessionFromRequest(req);
      if (!session) {
        return res.status(401).json({ message: "Authentication required." });
      }
      req.baUser = session;
    }

    if (!db) return res.status(503).json({ message: "Database not configured." });
    try {
      const userId = req.baUser!.userId;
      const rows = await db
        .select({
          userId: usersTable.userId,
          email: usersTable.email,
          displayName: usersTable.displayName,
          authProvider: usersTable.authProvider,
          jiraAccountId: usersTable.jiraAccountId,
        })
        .from(usersTable)
        .where(eq(usersTable.userId, userId))
        .limit(1);
      if (rows.length === 0) {
        clearSessionCookie(res);
        return res.status(401).json({ message: "User not found." });
      }

      const oauth = await getValidOAuthAccessToken(userId);
      let jiraProfile: Record<string, unknown> | null = null;
      if (oauth) {
        try {
          jiraProfile = (await fetchJiraMyself(oauth.accessToken, oauth.cloudId)) as Record<
            string,
            unknown
          >;
        } catch {
          jiraProfile = null;
        }
      }

      const jiraSettings = await db
        .select({
          authType: jiraAuthSettingsTable.authType,
          connectionStatus: jiraAuthSettingsTable.connectionStatus,
          jiraBaseUrl: jiraAuthSettingsTable.jiraBaseUrl,
        })
        .from(jiraAuthSettingsTable)
        .where(eq(jiraAuthSettingsTable.userId, userId))
        .limit(1);

      res.json({
        ...rows[0],
        jiraConnected: jiraSettings[0]?.connectionStatus === "connected",
        jiraAuthType: jiraSettings[0]?.authType ?? null,
        jiraBaseUrl: jiraSettings[0]?.jiraBaseUrl ?? null,
        jiraProfile,
      });
    } catch (e) {
      console.error("[jira-oauth] me error:", e);
      res.status(500).json({ message: "Internal server error." });
    }
  });

  /** Restore a fresh access token from DB refresh token (after browser access token expires). */
  router.post("/restore-session", async (req: Request, res: Response) => {
    if (!db) return res.status(503).json({ message: "Database not configured." });
    const email =
      typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (!email) {
      return res.status(400).json({ message: "email is required." });
    }

    try {
      const rows = await db
        .select({
          userId: usersTable.userId,
          jiraAccountId: usersTable.jiraAccountId,
        })
        .from(usersTable)
        .where(eq(usersTable.email, email))
        .limit(1);
      if (rows.length === 0) {
        return res.status(401).json({ message: "No saved Jira session for this email." });
      }

      const oauth = await getValidOAuthAccessToken(rows[0].userId);
      if (!oauth?.accessToken) {
        return res.status(401).json({ message: "Jira session expired. Please sign in again." });
      }

      return res.json({
        accessToken: oauth.accessToken,
        jiraAccountId: rows[0].jiraAccountId ?? null,
      });
    } catch (e) {
      console.error("[jira-oauth] restore-session error:", e);
      return res.status(500).json({ message: "Could not restore Jira session." });
    }
  });

  return router;
}
