import { Router, type Request, type Response } from "express";
import { randomBytes, scrypt, timingSafeEqual } from "crypto";
import { promisify } from "util";
import { db } from "../core/db";
import {
  usersTable,
  userSettingsTable,
  jiraAuthSettingsTable,
} from "@shared/schema";
import { eq, sql } from "drizzle-orm";
import { requireAuth } from "./authMiddleware";
import { storeApiTokenForUser } from "../core/jiraCredentialAuth";

const scryptAsync = promisify(scrypt);

/** Encrypt Jira API token for storage (same scrypt approach as passwords). */
async function encryptToken(token: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(token, salt, 64)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

/** Hash a password with scrypt. */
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

function assertSelfUser(req: Request, res: Response): string | null {
  const userId = req.params.userId as string;
  if (req.baUser!.userId !== userId) {
    res.status(403).json({ message: "Forbidden." });
    return null;
  }
  return userId;
}

export function createSettingsRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  // ─── GET User Settings ────────────────────────────────────────────────────
  router.get("/user/:userId", async (req: Request, res: Response) => {
    if (!db) return res.status(503).json({ message: "Database not configured." });
    try {
      const userId = assertSelfUser(req, res);
      if (!userId) return;
      const rows = await db
        .select()
        .from(userSettingsTable)
        .where(eq(userSettingsTable.userId, userId))
        .limit(1);

      if (rows.length === 0) {
        return res.json({ exists: false });
      }
      const s = rows[0];
      res.json({
        exists: true,
        settingId: s.settingId,
        userId: s.userId,
        firstName: s.firstName,
        lastName: s.lastName,
        role: s.role,
        profileImageUrl: s.profileImageUrl,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      });
    } catch (e) {
      console.error("[settings] GET user error:", e);
      res.status(500).json({ message: "Internal server error." });
    }
  });

  // ─── Save / Update User Settings ──────────────────────────────────────────
  router.put("/user/:userId", async (req: Request, res: Response) => {
    if (!db) return res.status(503).json({ message: "Database not configured." });
    try {
      const userId = assertSelfUser(req, res);
      if (!userId) return;
      const { firstName, lastName, role, profileImageUrl, currentPassword, newPassword } = req.body;

      // Handle password change if requested
      if (currentPassword && newPassword) {
        if (newPassword.length < 6) {
          return res.status(400).json({ message: "New password must be at least 6 characters." });
        }
        const users = await db
          .select()
          .from(usersTable)
          .where(eq(usersTable.userId, userId))
          .limit(1);
        if (users.length === 0) {
          return res.status(404).json({ message: "User not found." });
        }
        if (!users[0].passwordHash) {
          return res.status(400).json({ message: "Password change is not available for Atlassian login accounts." });
        }
        const valid = await verifyPassword(currentPassword, users[0].passwordHash);
        if (!valid) {
          return res.status(401).json({ message: "Current password is incorrect." });
        }
        const newHash = await hashPassword(newPassword);
        await db
          .update(usersTable)
          .set({ passwordHash: newHash, updatedAt: sql`NOW()` })
          .where(eq(usersTable.userId, userId));
      }

      // Update email in users_table if provided
      if (req.body.email) {
        await db
          .update(usersTable)
          .set({ email: req.body.email.trim().toLowerCase(), updatedAt: sql`NOW()` })
          .where(eq(usersTable.userId, userId));
      }

      // Update display name in users_table
      const displayName = [firstName, lastName].filter(Boolean).join(" ").trim() || "User";
      await db
        .update(usersTable)
        .set({ displayName, updatedAt: sql`NOW()` })
        .where(eq(usersTable.userId, userId));

      // Upsert user_settings_table
      const existing = await db
        .select({ settingId: userSettingsTable.settingId })
        .from(userSettingsTable)
        .where(eq(userSettingsTable.userId, userId))
        .limit(1);

      if (existing.length > 0) {
        await db
          .update(userSettingsTable)
          .set({
            firstName: firstName ?? null,
            lastName: lastName ?? null,
            role: role ?? "business_analyst",
            profileImageUrl: profileImageUrl ?? null,
            updatedAt: sql`NOW()`,
          })
          .where(eq(userSettingsTable.userId, userId));
      } else {
        await db.insert(userSettingsTable).values({
          userId,
          firstName: firstName ?? null,
          lastName: lastName ?? null,
          role: role ?? "business_analyst",
          profileImageUrl: profileImageUrl ?? null,
        });
      }

      res.json({ message: "User settings saved." });
    } catch (e) {
      console.error("[settings] PUT user error:", e);
      res.status(500).json({ message: "Internal server error." });
    }
  });

  // ─── GET Jira Auth Settings ───────────────────────────────────────────────
  router.get("/jira/:userId", async (req: Request, res: Response) => {
    if (!db) return res.status(503).json({ message: "Database not configured." });
    try {
      const userId = assertSelfUser(req, res);
      if (!userId) return;
      const rows = await db
        .select()
        .from(jiraAuthSettingsTable)
        .where(eq(jiraAuthSettingsTable.userId, userId))
        .limit(1);

      if (rows.length === 0) {
        return res.json({ exists: false });
      }
      const s = rows[0];
      res.json({
        exists: true,
        jiraSettingId: s.jiraSettingId,
        userId: s.userId,
        authType: s.authType,
        jiraBaseUrl: s.jiraBaseUrl,
        jiraEmail: s.jiraEmail,
        projectKey: s.projectKey,
        connectionStatus: s.connectionStatus,
        hasApiToken: !!s.jiraApiTokenHash,
        connectedAt: s.connectedAt,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      });
    } catch (e) {
      console.error("[settings] GET jira error:", e);
      res.status(500).json({ message: "Internal server error." });
    }
  });

  // ─── Save / Update Jira Auth Settings ─────────────────────────────────────
  router.put("/jira/:userId", async (req: Request, res: Response) => {
    if (!db) return res.status(503).json({ message: "Database not configured." });
    try {
      const userId = assertSelfUser(req, res);
      if (!userId) return;
      const { jiraBaseUrl, jiraEmail, apiToken, projectKey, connectionStatus } = req.body;

      if (apiToken?.trim() && jiraBaseUrl?.trim() && jiraEmail?.trim()) {
        await storeApiTokenForUser(
          userId,
          jiraBaseUrl.trim(),
          jiraEmail.trim(),
          apiToken.trim(),
        );
      }

      const existing = await db
        .select({ jiraSettingId: jiraAuthSettingsTable.jiraSettingId })
        .from(jiraAuthSettingsTable)
        .where(eq(jiraAuthSettingsTable.userId, userId))
        .limit(1);

      const setData: Record<string, unknown> = {
        jiraBaseUrl: jiraBaseUrl?.trim() ?? null,
        jiraEmail: jiraEmail?.trim() ?? null,
        projectKey: projectKey?.trim() ?? null,
        connectionStatus: connectionStatus ?? "not_connected",
        updatedAt: sql`NOW()`,
      };
      if (connectionStatus === "connected") {
        setData.connectedAt = sql`NOW()`;
      }

      if (existing.length > 0) {
        await db
          .update(jiraAuthSettingsTable)
          .set(setData)
          .where(eq(jiraAuthSettingsTable.userId, userId));
      } else if (!apiToken?.trim()) {
        await db.insert(jiraAuthSettingsTable).values({
          userId,
          ...setData,
        });
      } else if (projectKey?.trim()) {
        await db
          .update(jiraAuthSettingsTable)
          .set({ projectKey: projectKey.trim(), updatedAt: sql`NOW()` })
          .where(eq(jiraAuthSettingsTable.userId, userId));
      }

      res.json({ message: "Jira settings saved." });
    } catch (e) {
      console.error("[settings] PUT jira error:", e);
      res.status(500).json({ message: "Internal server error." });
    }
  });

  return router;
}
