import { createHmac, timingSafeEqual } from "crypto";
import type { Request, Response } from "express";

export const SESSION_COOKIE_NAME = "ba_session";
const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type SessionPayload = {
  userId: string;
  email: string;
  displayName: string;
  exp: number;
};

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || process.env.JIRA_CLIENT_SECRET || "dev-insecure-change-me";
}

function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {};
  return header.split(";").reduce<Record<string, string>>((acc, part) => {
    const idx = part.indexOf("=");
    if (idx === -1) return acc;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) acc[key] = decodeURIComponent(val);
    return acc;
  }, {});
}

export function signSession(
  payload: Omit<SessionPayload, "exp">,
  maxAgeMs = DEFAULT_MAX_AGE_MS,
): string {
  const body: SessionPayload = { ...payload, exp: Date.now() + maxAgeMs };
  const data = JSON.stringify(body);
  const sig = createHmac("sha256", getSessionSecret()).update(data).digest("base64url");
  return `${Buffer.from(data).toString("base64url")}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const dataB64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  let data: string;
  try {
    data = Buffer.from(dataB64, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const expected = createHmac("sha256", getSessionSecret()).update(data).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const payload = JSON.parse(data) as SessionPayload;
    if (!payload.userId || !payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function getSessionFromRequest(req: Request): SessionPayload | null {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return null;
  return verifySessionToken(token);
}

export function setSessionCookie(res: Response, token: string, maxAgeSec = 7 * 24 * 60 * 60): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`,
  );
}

export function clearSessionCookie(res: Response): void {
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
  );
}

export function sendAuthJson(
  res: Response,
  user: { userId: string; email: string; displayName: string; authProvider?: string },
  status = 200,
  extra?: Record<string, unknown>,
): void {
  const token = signSession(user);
  setSessionCookie(res, token);
  res.status(status).json({ ...user, ...extra });
}
