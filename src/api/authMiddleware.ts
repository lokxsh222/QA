import type { NextFunction, Request, Response } from "express";
import { getSessionFromRequest } from "../core/session";
import { accessTokenFromRequest, resolveBaUserFromAccessToken, type BaUserIdentity } from "../core/jiraBearerAuth";

declare global {
  namespace Express {
    interface Request {
      baUser?: BaUserIdentity & { exp?: number };
      /** QA-style Bearer token when auth is token-based (not cookie). */
      jiraAccessToken?: string;
    }
  }
}

/** Require Authorization: Bearer (QA Jira OAuth) or session cookie as fallback. */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const token = accessTokenFromRequest(req);
  if (token) {
    try {
      req.jiraAccessToken = token;
      req.baUser = await resolveBaUserFromAccessToken(token);
      const session = getSessionFromRequest(req);
      if (session && session.userId !== req.baUser.userId) {
        console.warn(
          "[auth] Bearer token user",
          req.baUser.email,
          "differs from session cookie user",
          session.email,
          "— using Bearer (QA pattern)",
        );
      }
      next();
      return;
    } catch (e) {
      console.warn("[auth] invalid Jira Bearer token:", e instanceof Error ? e.message : e);
      res.status(401).json({ message: "Invalid or expired Jira token. Sign out and sign in again." });
      return;
    }
  }

  const session = getSessionFromRequest(req);
  if (session) {
    req.baUser = session;
    next();
    return;
  }

  res.status(401).json({ message: "Authentication required." });
}

/** Attach session user or Jira Bearer user when present; do not reject unauthenticated requests. */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = accessTokenFromRequest(req);
  if (token) {
    try {
      req.jiraAccessToken = token;
      req.baUser = await resolveBaUserFromAccessToken(token);
      next();
      return;
    } catch {
      /* ignore invalid token for optional auth */
    }
  }
  const session = getSessionFromRequest(req);
  if (session) req.baUser = session;
  next();
}

export function getAuthUserId(req: Request): string {
  if (!req.baUser?.userId) throw new Error("Missing authenticated user");
  return req.baUser.userId;
}
