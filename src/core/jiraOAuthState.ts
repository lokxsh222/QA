import { createHmac, randomBytes, timingSafeEqual } from "crypto";

const STATE_TTL_MS = 15 * 60 * 1000;

export type JiraOAuthStatePayload =
  | { mode: "login"; loginHint?: string; jiraSiteUrl?: string; exp: number; nonce: string }
  | { mode: "link"; userId: string; returnTo: string; exp: number; nonce: string };

function getStateSecret(): string {
  return process.env.SESSION_SECRET || process.env.JIRA_CLIENT_SECRET || "dev-insecure-change-me";
}

export function signJiraOAuthState(
  payload:
    | { mode: "login"; loginHint?: string; jiraSiteUrl?: string }
    | { mode: "link"; userId: string; returnTo?: string },
): string {
  const body: JiraOAuthStatePayload =
    payload.mode === "login"
      ? {
          mode: "login",
          loginHint: payload.loginHint?.trim().toLowerCase() || undefined,
          jiraSiteUrl: payload.jiraSiteUrl?.trim().replace(/\/$/, "") || undefined,
          exp: Date.now() + STATE_TTL_MS,
          nonce: randomBytes(8).toString("hex"),
        }
      : {
          mode: "link",
          userId: payload.userId,
          returnTo: payload.returnTo || "/settings/auth",
          exp: Date.now() + STATE_TTL_MS,
          nonce: randomBytes(8).toString("hex"),
        };
  const data = JSON.stringify(body);
  const sig = createHmac("sha256", getStateSecret()).update(data).digest("base64url");
  return `${Buffer.from(data).toString("base64url")}.${sig}`;
}

export function verifyJiraOAuthState(state: string): JiraOAuthStatePayload | null {
  const dot = state.lastIndexOf(".");
  if (dot <= 0) return null;
  const dataB64 = state.slice(0, dot);
  const sig = state.slice(dot + 1);
  let data: string;
  try {
    data = Buffer.from(dataB64, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const expected = createHmac("sha256", getStateSecret()).update(data).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const payload = JSON.parse(data) as JiraOAuthStatePayload;
    if (!payload.exp || Date.now() > payload.exp) return null;
    if (payload.mode === "link" && !payload.userId) return null;
    return payload;
  } catch {
    return null;
  }
}
