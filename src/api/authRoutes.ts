import { Router, type Request, type Response } from "express";
import { randomBytes, scrypt, timingSafeEqual } from "crypto";
import { promisify } from "util";
import { db, databaseUnreachableMessage, isDatabaseUnreachableError } from "../core/db";
import { usersTable, userSessionsTable } from "@shared/schema";
import { eq, sql } from "drizzle-orm";
import { clearSessionCookie, sendAuthJson } from "../core/session";
import { requireAuth } from "./authMiddleware";
import { isJiraOAuthConfigured } from "../core/jiraOAuth";
import { jiraUserHasConnection } from "../core/jiraCredentialAuth";
import { apiPath } from "../config";

const scryptAsync = promisify(scrypt);

/** Hash password using scrypt (Node built-in, no extra deps). */
async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

/** Verify a password against stored hash. */
async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, key] = stored.split(":");
  if (!salt || !key) return false;
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  const storedBuf = Buffer.from(key, "hex");
  if (derived.length !== storedBuf.length) return false;
  return timingSafeEqual(derived, storedBuf);
}

/** Extract client IP from request (handles proxied requests). */
function getClientIp(req: Request): string | null {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string") return forwarded.split(",")[0].trim();
  return req.socket.remoteAddress || null;
}

export function createAuthRouter(): Router {
  const router = Router();

  // ── Sign Up ───────────────────────────────────────────────────────────────
  router.post("/signup", async (req: Request, res: Response) => {
    if (!db) {
      return res.status(503).json({ message: "Database not configured." });
    }
    try {
      const { email, password, displayName } = req.body;
      if (!email || !password) {
        return res.status(400).json({ message: "Email and password are required." });
      }
      if (password.length < 6) {
        return res.status(400).json({ message: "Password must be at least 6 characters." });
      }

      // Check if user already exists
      const existing = await db
        .select({ userId: usersTable.userId })
        .from(usersTable)
        .where(eq(usersTable.email, email.trim().toLowerCase()))
        .limit(1);
      if (existing.length > 0) {
        return res.status(409).json({ message: "An account with this email already exists." });
      }

      const passwordHash = await hashPassword(password);
      const name = displayName || email.split("@")[0] || "User";

      const [user] = await db
        .insert(usersTable)
        .values({
          email: email.trim().toLowerCase(),
          passwordHash,
          displayName: name,
          authProvider: "local",
          isActive: 1,
        })
        .returning({
          userId: usersTable.userId,
          email: usersTable.email,
          displayName: usersTable.displayName,
          authProvider: usersTable.authProvider,
          createdAt: usersTable.createdAt,
        });

      // Log signup + login session
      await db.insert(userSessionsTable).values({
        userId: user.userId,
        eventType: "signup",
        loginAt: sql`NOW()`,
        ipAddress: getClientIp(req),
        userAgent: req.headers["user-agent"] || null,
      });

      sendAuthJson(
        res,
        {
          userId: user.userId,
          email: user.email,
          displayName: user.displayName,
          authProvider: user.authProvider ?? "local",
        },
        201,
        { jiraConnected: false, jiraAccountId: null },
      );
      return;
    } catch (e) {
      console.error("[auth] signup error:", e);
      if (isDatabaseUnreachableError(e)) {
        return res.status(503).json({ message: databaseUnreachableMessage() });
      }
      res.status(500).json({ message: "Internal server error." });
    }
  });

  // ── Local login (email + password — no Atlassian redirect) ────────────────
  router.post("/local-login", async (req: Request, res: Response) => {
    if (!db) {
      return res.status(503).json({ message: "Database not configured." });
    }
    try {
      const { email, password } = req.body;
      if (!email?.trim() || !password) {
        return res.status(400).json({ message: "Email and password are required." });
      }

      const normalizedEmail = email.trim().toLowerCase();
      const rows = await db
        .select({
          userId: usersTable.userId,
          email: usersTable.email,
          displayName: usersTable.displayName,
          authProvider: usersTable.authProvider,
          passwordHash: usersTable.passwordHash,
          jiraAccountId: usersTable.jiraAccountId,
        })
        .from(usersTable)
        .where(eq(usersTable.email, normalizedEmail))
        .limit(1);

      if (rows.length === 0) {
        return res.status(401).json({ message: "Invalid email or password." });
      }

      const user = rows[0];
      if (!user.passwordHash) {
        if (password.length < 6) {
          return res.status(400).json({
            message: "Set a BA password (at least 6 characters) to sign in with email.",
          });
        }
        const passwordHash = await hashPassword(password);
        await db
          .update(usersTable)
          .set({ passwordHash, updatedAt: sql`NOW()` })
          .where(eq(usersTable.userId, user.userId));
        console.info("[auth] local-login: initialized BA password for", normalizedEmail);
      } else {
        const valid = await verifyPassword(password, user.passwordHash);
        if (!valid) {
          return res.status(401).json({ message: "Invalid email or password." });
        }
      }

      await db.insert(userSessionsTable).values({
        userId: user.userId,
        eventType: "login",
        loginAt: sql`NOW()`,
        ipAddress: getClientIp(req),
        userAgent: req.headers["user-agent"] || null,
      });

      const jiraConnected = await jiraUserHasConnection(user.userId);
      sendAuthJson(
        res,
        {
          userId: user.userId,
          email: user.email,
          displayName: user.displayName,
          authProvider: user.authProvider ?? "local",
        },
        200,
        { jiraConnected, jiraAccountId: user.jiraAccountId ?? null },
      );
      return;
    } catch (e) {
      console.error("[auth] local-login error:", e);
      if (isDatabaseUnreachableError(e)) {
        return res.status(503).json({ message: databaseUnreachableMessage() });
      }
      res.status(500).json({ message: "Internal server error." });
    }
  });

  // ── Login (email + password form → Atlassian SSO OAuth) ───────────────────
  router.post("/login", async (req: Request, res: Response) => {
    try {
      const { email, password } = req.body;
      if (!email?.trim() || !password) {
        return res.status(400).json({ message: "Email and password are required." });
      }
      if (!isJiraOAuthConfigured()) {
        return res.status(503).json({
          message:
            "Jira OAuth is not configured. Set JIRA_CLIENT_ID, JIRA_CLIENT_SECRET, and JIRA_REDIRECT_URI in .env.",
        });
      }

      clearSessionCookie(res);
      const loginHint = email.trim().toLowerCase();
      const jiraSiteUrl =
        typeof req.body.jiraSiteUrl === "string" ? req.body.jiraSiteUrl.trim().replace(/\/$/, "") : "";
      const q = new URLSearchParams({
        email: loginHint,
        pickAccount: "1",
      });
      if (jiraSiteUrl) q.set("jiraSite", jiraSiteUrl);
      const redirectUrl = apiPath(`/api/auth/jira/login/start?${q.toString()}`);
      console.info("[auth] starting Atlassian SSO OAuth for", loginHint, jiraSiteUrl || "(default site)");

      res.json({
        oauth: true,
        redirectUrl,
        message:
          "Complete sign-in with your Atlassian password on the next screen. Each user gets their own Bearer token.",
      });
    } catch (e) {
      console.error("[auth] login start error:", e);
      res.status(500).json({ message: "Internal server error." });
    }
  });

  // ── Clear session cookie (no auth required — for switching users) ─────────
  router.get("/clear-session", (_req: Request, res: Response) => {
    clearSessionCookie(res);
    res.json({ message: "Session cleared." });
  });

  // ── Logout (always clears session cookie; Bearer-only users need no auth) ─
  router.post("/logout", async (req: Request, res: Response) => {
    clearSessionCookie(res);
    if (!db) {
      return res.json({ message: "Logged out successfully." });
    }
    try {
      const token = req.headers.authorization?.startsWith("Bearer ")
        ? req.headers.authorization.slice(7).trim()
        : null;
      let userId: string | null = null;
      if (token) {
        try {
          const { resolveBaUserFromAccessToken } = await import("../core/jiraBearerAuth");
          userId = (await resolveBaUserFromAccessToken(token)).userId;
        } catch {
          /* ignore */
        }
      }
      if (!userId) {
        const { getSessionFromRequest } = await import("../core/session");
        userId = getSessionFromRequest(req)?.userId ?? null;
      }
      if (userId) {
        await db.insert(userSessionsTable).values({
          userId,
          eventType: "logout",
          logoutAt: sql`NOW()`,
          ipAddress: getClientIp(req),
          userAgent: req.headers["user-agent"] || null,
        });
      }
      res.json({ message: "Logged out successfully." });
    } catch (e) {
      console.error("[auth] logout error:", e);
      res.json({ message: "Logged out successfully." });
    }
  });

  // ── Forgot Password (Reset) ──────────────────────────────────────────────
  router.post("/forgot-password", async (req: Request, res: Response) => {
    if (!db) {
      return res.status(503).json({ message: "Database not configured." });
    }
    try {
      const { email, newPassword } = req.body;
      if (!email || !newPassword) {
        return res.status(400).json({ message: "Email and new password are required." });
      }
      if (newPassword.length < 6) {
        return res.status(400).json({ message: "Password must be at least 6 characters." });
      }

      const users = await db
        .select()
        .from(usersTable)
        .where(eq(usersTable.email, email.trim().toLowerCase()))
        .limit(1);
      if (users.length === 0) {
        return res.status(404).json({ message: "No account found for this email." });
      }

      const user = users[0];
      const passwordHash = await hashPassword(newPassword);

      await db
        .update(usersTable)
        .set({ passwordHash, updatedAt: sql`NOW()` })
        .where(eq(usersTable.userId, user.userId));

      // Log forgot-password event
      await db.insert(userSessionsTable).values({
        userId: user.userId,
        eventType: "forgot_password",
        ipAddress: getClientIp(req),
        userAgent: req.headers["user-agent"] || null,
      });

      res.json({ message: "Password reset successfully." });
    } catch (e) {
      console.error("[auth] forgot-password error:", e);
      res.status(500).json({ message: "Internal server error." });
    }
  });

  const sessionHandler = async (req: Request, res: Response) => {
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
      res.json({
        ...rows[0],
        jiraConnected: await jiraUserHasConnection(userId),
        jiraAccountId: rows[0].jiraAccountId ?? null,
      });
    } catch (e) {
      console.error("[auth] me error:", e);
      res.status(500).json({ message: "Internal server error." });
    }
  };

  // ── Current session (cookie) ───────────────────────────────────────────────
  router.get("/me", requireAuth, sessionHandler);
  router.get("/whoami", requireAuth, sessionHandler);

  // ── Verify Session ────────────────────────────────────────────────────────
  router.get("/verify/:userId", async (req: Request, res: Response) => {
    if (!db) {
      return res.status(503).json({ valid: false, message: "Database not configured." });
    }
    try {
      const userId = req.params.userId as string;
      const rows = await db
        .select({ userId: usersTable.userId })
        .from(usersTable)
        .where(eq(usersTable.userId, userId))
        .limit(1);
      if (rows.length === 0) {
        return res.status(401).json({ valid: false, message: "User not found." });
      }
      res.json({ valid: true });
    } catch (e) {
      console.error("[auth] verify error:", e);
      res.status(500).json({ valid: false, message: "Internal server error." });
    }
  });

  return router;
}
