/**
 * BFF URL helpers — parity with QA-Agent-Frontend/src/apiBase.js
 */

/** AKS QA gateway origin; production API calls use /api/qa/... at this origin (nginx proxies to QA-Agent-Backend). */
const DEFAULT_PROD_BFF_ORIGIN = 'https://az-qa-aks.phtn.ai';

function trimOrigin(v: string): string {
  return v.trim().replace(/\/$/, '');
}

const rawFromEnv = import.meta.env.VITE_API_BASE ? trimOrigin(String(import.meta.env.VITE_API_BASE)) : '';
export const API_BASE = rawFromEnv || (import.meta.env.PROD ? DEFAULT_PROD_BFF_ORIGIN : '');

const BFF_ORIGIN = (() => {
  const fromEnv = import.meta.env.VITE_BFF_ORIGIN ? trimOrigin(String(import.meta.env.VITE_BFF_ORIGIN)) : '';
  if (fromEnv) return fromEnv;
  if (import.meta.env.PROD) return DEFAULT_PROD_BFF_ORIGIN;
  return '';
})();

const PROXY_BFF = String(import.meta.env.VITE_PROXY_TARGET || '')
  .trim()
  .replace(/\/$/, '');

/**
 * BFF path prefix behind ingress (e.g. /qa-agent-backend).
 * Empty = call /api/qa/... at gateway root; AKS frontend nginx proxies /api/* to the BFF.
 * Local Vite dev uses /qa-agent-backend only when proxying to localhost (no VITE_BFF_ORIGIN).
 */
export const API_ROOT_PATH = (() => {
  const raw = import.meta.env.VITE_API_ROOT_PATH;
  if (raw !== undefined && raw !== null) {
    const trimmed = String(raw).trim();
    if (!trimmed) return '';
    return trimmed.startsWith('/') ? trimmed.replace(/\/$/, '') : `/${trimmed.replace(/\/$/, '')}`;
  }
  const remoteBff = import.meta.env.VITE_BFF_ORIGIN
    ? trimOrigin(String(import.meta.env.VITE_BFF_ORIGIN))
    : '';
  if (remoteBff) return '';
  return import.meta.env.DEV ? '/qa-agent-backend' : '';
})();

function withRoot(path: string): string {
  const p = path.startsWith('/') ? path : `/${path}`;
  if (API_ROOT_PATH && !p.startsWith(API_ROOT_PATH)) {
    return `${API_ROOT_PATH}${p}`;
  }
  return p;
}

export function apiUrl(path: string): string {
  const rooted = withRoot(path);
  if (!rooted.startsWith('/')) {
    return API_BASE ? `${API_BASE}/${rooted}` : rooted;
  }
  return API_BASE ? `${API_BASE}${rooted}` : rooted;
}

export function bffAbsoluteUrl(path: string): string {
  const p = withRoot(path.startsWith('/') ? path : `/${path}`);
  if (BFF_ORIGIN) {
    return `${BFF_ORIGIN}${p}`;
  }
  if (PROXY_BFF) {
    return `${PROXY_BFF}${p}`;
  }
  return apiUrl(p);
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function jsonRequest<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const resp = await fetch(url, options);
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    const d = data?.detail as unknown;
    let message = 'Request failed';
    if (typeof d === 'string') message = d;
    else if (d && typeof d === 'object' && d !== null && 'message' in d && typeof (d as { message: unknown }).message === 'string') {
      message = (d as { message: string }).message;
    } else if (
      data?.error &&
      typeof data.error === 'object' &&
      data.error !== null &&
      'message' in (data.error as object) &&
      typeof (data.error as { message: unknown }).message === 'string'
    ) {
      message = (data.error as { message: string }).message;
    }
    throw new Error(message);
  }
  return data as T;
}
