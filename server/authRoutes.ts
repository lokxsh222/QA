import { Router, type Request, type Response } from "express";
import { randomBytes, scrypt, timingSafeEqual } from "crypto";
import { promisify } from "util";
import { db } from "./db";
import { usersTable, userSessionsTable } from "@shared/schema";
import { eq, sql } from "drizzle-orm";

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
          isActive: 1,
        })
        .returning({
          userId: usersTable.userId,
          email: usersTable.email,
          displayName: usersTable.displayName,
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

      res.status(201).json({
        userId: user.userId,
        email: user.email,
        displayName: user.displayName,
      });
    } catch (e) {
      console.error("[auth] signup error:", e);
      res.status(500).json({ message: "Internal server error." });
    }
  });

  // ── Login ─────────────────────────────────────────────────────────────────
  router.post("/login", async (req: Request, res: Response) => {
    if (!db) {
      return res.status(503).json({ message: "Database not configured." });
    }
    try {
      const { email, password } = req.body;
      if (!email || !password) {
        return res.status(400).json({ message: "Email and password are required." });
      }

      const users = await db
        .select()
        .from(usersTable)
        .where(eq(usersTable.email, email.trim().toLowerCase()))
        .limit(1);
      if (users.length === 0) {
        return res.status(401).json({ message: "Invalid email or password." });
      }

      const user = users[0];
      if (!user.isActive) {
        return res.status(403).json({ message: "Account is deactivated." });
      }

      const valid = await verifyPassword(password, user.passwordHash);
      if (!valid) {
        return res.status(401).json({ message: "Invalid email or password." });
      }

      // Record login session
      await db.insert(userSessionsTable).values({
        userId: user.userId,
        eventType: "login",
        loginAt: sql`NOW()`,
        ipAddress: getClientIp(req),
        userAgent: req.headers["user-agent"] || null,
      });

      res.json({
        userId: user.userId,
        email: user.email,
        displayName: user.displayName,
      });
    } catch (e) {
      console.error("[auth] login error:", e);
      res.status(500).json({ message: "Internal server error." });
    }
  });

  // ── Logout ────────────────────────────────────────────────────────────────
  router.post("/logout", async (req: Request, res: Response) => {
    if (!db) {
      return res.status(503).json({ message: "Database not configured." });
    }
    try {
      const { userId } = req.body;
      if (!userId) {
        return res.status(400).json({ message: "userId is required." });
      }

      await db.insert(userSessionsTable).values({
        userId,
        eventType: "logout",
        logoutAt: sql`NOW()`,
        ipAddress: getClientIp(req),
        userAgent: req.headers["user-agent"] || null,
      });

      res.json({ message: "Logged out successfully." });
    } catch (e) {
      console.error("[auth] logout error:", e);
      res.status(500).json({ message: "Internal server error." });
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
