/**
 * PHTN.AI Agentic UI — Centralized Configuration
 *
 * SINGLE SOURCE OF TRUTH for all runtime configuration.
 * Reads from PHTN-SCHEMA.json when available; falls back to environment variables.
 *
 * Environment variables (.env) should ONLY contain:
 *   1. SECRETS — API keys, tokens, DATABASE_URL
 *   2. ENVIRONMENT-SPECIFIC OVERRIDES — values that differ between dev/stg/prod
 */

import "./loadEnv";
import { readFileSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { resolveBasePath } from "../shared/basePath";

/** Resolve project root in ESM dev (import.meta.url) and CJS prod bundle (process.cwd). */
function getSchemaPath(): string {
  try {
    if (typeof import.meta !== "undefined" && import.meta.url) {
      const dir = dirname(fileURLToPath(import.meta.url));
      return resolve(dir, "..", ".phtnai", "PHTN-SCHEMA.json");
    }
  } catch {
    /* bundled CJS: import.meta.url is unavailable */
  }
  return resolve(process.cwd(), ".phtnai", "PHTN-SCHEMA.json");
}

const SCHEMA_PATH = getSchemaPath();

// ─── Schema Loading ───────────────────────────────────────────────────────────

function loadSchema(): Record<string, any> | null {
  if (!existsSync(SCHEMA_PATH)) return null;
  try {
    return JSON.parse(readFileSync(SCHEMA_PATH, "utf-8"));
  } catch {
    return null;
  }
}

const schema = loadSchema();
const superAgent = schema?.superAgent ?? {};
const cfg = superAgent?.configuration ?? {};

// ─── Service Configuration ────────────────────────────────────────────────────

export const SERVICE_PORT = parseInt(process.env.PORT ?? "8080", 10);
export const ENVIRONMENT = process.env.NODE_ENV ?? "development";
export const APP_NAME = superAgent?.name ?? "phtnai-ui-super-agent";
/** Ingress subpath (matches vite `base` and express mount). See shared/basePath.ts. */
export const BASE_PATH = resolveBasePath();

/** Prefix an app-relative path with BASE_PATH (e.g. /api/auth → /sdlc-frontend/api/auth). */
export function apiPath(pathAndQuery: string): string {
  const path = pathAndQuery.startsWith("/") ? pathAndQuery : `/${pathAndQuery}`;
  if (!BASE_PATH) return path;
  if (path.startsWith(`${BASE_PATH}/`) || path === BASE_PATH) return path;
  return `${BASE_PATH}${path}`;
}

/** Ensure OAuth / frontend URLs include BASE_PATH when hosted under a subpath. */
export function withAppBasePath(url: string): string {
  const trimmed = url.trim().replace(/\/$/, "");
  if (!BASE_PATH) return trimmed;
  if (trimmed.includes(BASE_PATH)) return trimmed;
  try {
    const u = new URL(trimmed);
    const path = u.pathname === "/" ? BASE_PATH : `${BASE_PATH}${u.pathname}`;
    u.pathname = path.replace(/\/{2,}/g, "/");
    return u.toString().replace(/\/$/, "");
  } catch {
    return `${trimmed}${BASE_PATH}`.replace(/([^:]\/)\/+/g, "$1");
  }
}

function resolveJiraRedirectUri(): string | undefined {
  const fromEnv = process.env.JIRA_REDIRECT_URI?.trim();
  if (fromEnv) return fromEnv;
  return `http://localhost:${SERVICE_PORT}${BASE_PATH}/api/auth/jira/callback`;
}

function resolveJiraOAuthFrontendUrl(): string | undefined {
  const fromEnv = process.env.JIRA_OAUTH_FRONTEND_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  const base = `http://localhost:${SERVICE_PORT}${BASE_PATH}`;
  return base.replace(/\/$/, "") || `http://localhost:${SERVICE_PORT}`;
}

// ─── Sub-Agent URLs ───────────────────────────────────────────────────────────
// Priority: explicit env var > AGENT_HOST base > schema default > localhost fallback

function resolveAgentUrl(envKey: string, schemaUrl: string): string {
  const override = process.env[envKey]?.replace(/\/$/, "");
  if (override) return override;
  const host = process.env.AGENT_HOST ?? "http://localhost";
  const port = new URL(schemaUrl).port;
  return `${host}:${port}`;
}

export const AGENT_URLS = {
  structuring: resolveAgentUrl("AGENT_STRUCTURING_URL", "http://localhost:5001"),
  prd_quality: resolveAgentUrl("AGENT_PRD_QUALITY_URL", "http://localhost:5002"),
  prd_export: resolveAgentUrl("AGENT_PRD_EXPORT_URL", "http://localhost:5003"),
  decomposition: resolveAgentUrl("AGENT_DECOMPOSITION_URL", "http://localhost:5004"),
  story_generator: resolveAgentUrl("AGENT_STORY_GENERATOR_URL", "http://localhost:5005"),
  jira_sync: resolveAgentUrl("AGENT_JIRA_SYNC_URL", "http://localhost:5009"),
  code_reader: resolveAgentUrl("AGENT_CODE_READER_URL", "http://localhost:5010"),
} as const;

/** Subpath prefix used by jira_sync run_agent.py (local + AKS). Set to "" if routes are at root. */
export const JIRA_SYNC_AGENT_SUBPATH =
  process.env.AGENT_JIRA_SYNC_SUBPATH === ""
    ? ""
    : (process.env.AGENT_JIRA_SYNC_SUBPATH ?? "/sub-ba-jira").replace(/\/$/, "");

/** Build a Jira Sync agent URL (e.g. /fetch-and-sync, /push). */
export function jiraSyncAgentEndpoint(path: string): string {
  const base = AGENT_URLS.jira_sync.replace(/\/$/, "");
  const suffix = path.startsWith("/") ? path : `/${path}`;
  if (!JIRA_SYNC_AGENT_SUBPATH || base.endsWith(JIRA_SYNC_AGENT_SUBPATH)) {
    return `${base}${suffix}`;
  }
  return `${base}${JIRA_SYNC_AGENT_SUBPATH}${suffix}`;
}

/** True when the Jira Sync agent URL points at local dev (agent .env credentials). */
export function isLocalJiraSyncAgent(): boolean {
  const u = AGENT_URLS.jira_sync.toLowerCase();
  return u.includes("localhost") || u.includes("127.0.0.1");
}

/** Subpath prefix used by structuring run_agent.py (AKS). Set /sub-ba-structure in deploy env; leave unset for root routes (main.py). */
export const STRUCTURING_AGENT_SUBPATH =
  process.env.AGENT_STRUCTURING_SUBPATH === ""
    ? ""
    : (process.env.AGENT_STRUCTURING_SUBPATH ?? "").replace(/\/$/, "");

/** Build a Structuring agent URL (e.g. /run, /extract, /assess-stories). */
export function structuringAgentEndpoint(path: string): string {
  const base = AGENT_URLS.structuring.replace(/\/$/, "");
  const suffix = path.startsWith("/") ? path : `/${path}`;
  if (!STRUCTURING_AGENT_SUBPATH || base.endsWith(STRUCTURING_AGENT_SUBPATH)) {
    return `${base}${suffix}`;
  }
  return `${base}${STRUCTURING_AGENT_SUBPATH}${suffix}`;
}

/** Subpath prefix used by decomposition run_agent.py (AKS). Set /sub-ba-decomposition in deploy env. */
export const DECOMPOSITION_AGENT_SUBPATH =
  process.env.AGENT_DECOMPOSITION_SUBPATH === ""
    ? ""
    : (process.env.AGENT_DECOMPOSITION_SUBPATH ?? "").replace(/\/$/, "");

/** Build a Decomposition agent URL (e.g. /run, /health). */
export function decompositionAgentEndpoint(path: string): string {
  const base = AGENT_URLS.decomposition.replace(/\/$/, "");
  const suffix = path.startsWith("/") ? path : `/${path}`;
  if (!DECOMPOSITION_AGENT_SUBPATH || base.endsWith(DECOMPOSITION_AGENT_SUBPATH)) {
    return `${base}${suffix}`;
  }
  return `${base}${DECOMPOSITION_AGENT_SUBPATH}${suffix}`;
}

/** Subpath prefix used by prd quality run_agent.py (AKS). Set /sub-ba-prd-quality in deploy env; leave unset for root routes (main.py). */
export const PRD_QUALITY_AGENT_SUBPATH =
  process.env.AGENT_PRD_QUALITY_SUBPATH === ""
    ? ""
    : (process.env.AGENT_PRD_QUALITY_SUBPATH ?? "").replace(/\/$/, "");

/** Build a PRD Quality agent URL (e.g. /run, /health). */
export function prdQualityAgentEndpoint(path: string): string {
  const base = AGENT_URLS.prd_quality.replace(/\/$/, "");
  const suffix = path.startsWith("/") ? path : `/${path}`;
  if (!PRD_QUALITY_AGENT_SUBPATH || base.endsWith(PRD_QUALITY_AGENT_SUBPATH)) {
    return `${base}${suffix}`;
  }
  return `${base}${PRD_QUALITY_AGENT_SUBPATH}${suffix}`;
}

// ─── Timeout Configuration ────────────────────────────────────────────────────

export const SUPER_AGENT_TIMEOUT = cfg?.timeout ?? 1200;          // seconds
export const MAX_CONCURRENT_AGENTS = cfg?.maxConcurrentSubAgents ?? 6;
export const AGENT_TIMEOUT_MS = 660_000;                           // 11 min default
export const EXTENDED_TIMEOUT_MS = 1_200_000;                      // 20 min ceiling

// ─── Retry Configuration ──────────────────────────────────────────────────────

const retryPolicy = cfg?.retryPolicy ?? {};
export const RETRY_ENABLED: boolean = retryPolicy.enabled ?? true;
export const RETRY_MAX_RETRIES: number = retryPolicy.maxRetries ?? 3;
export const RETRY_DELAY_MS: number = retryPolicy.initialDelayMs ?? 10_000;

// ─── Database ─────────────────────────────────────────────────────────────────

export const DATABASE_URL = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;

// ─── Jira OAuth 3LO ───────────────────────────────────────────────────────────

export const JIRA_CLIENT_ID = process.env.JIRA_CLIENT_ID?.trim() || undefined;
export const JIRA_CLIENT_SECRET = process.env.JIRA_CLIENT_SECRET?.trim() || undefined;
export const JIRA_REDIRECT_URI = resolveJiraRedirectUri();
export const JIRA_OAUTH_FRONTEND_URL = resolveJiraOAuthFrontendUrl();
export const JIRA_BASE_URL = process.env.JIRA_BASE_URL?.trim() || undefined;
export const CORS_ORIGINS = process.env.CORS_ORIGINS?.trim() || undefined;
export const SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() ||
  process.env.JIRA_CLIENT_SECRET?.trim() ||
  "dev-insecure-change-me";

// ─── Logging ─────────────────────────────────────────────────────────────────

export const LOG_LEVEL = superAgent?.observability?.logging?.level ?? "INFO";

// ─── Schema Summary ───────────────────────────────────────────────────────────

export function getConfigSummary(): Record<string, unknown> {
  return {
    app_name: APP_NAME,
    port: SERVICE_PORT,
    environment: ENVIRONMENT,
    schema_loaded: schema !== null,
    agents: Object.keys(AGENT_URLS),
    database_configured: !!DATABASE_URL,
    retry_enabled: RETRY_ENABLED,
    max_concurrent_agents: MAX_CONCURRENT_AGENTS,
  };
}
