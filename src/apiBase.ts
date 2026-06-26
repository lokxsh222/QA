/**
 * BFF URL helpers — parity with QA-Agent-Frontend/src/apiBase.js
 */

/** Azure ACA QA backend; used in production builds when VITE_* env vars are unset. */
const HARDCODED_ACA_BFF_ORIGIN =
  'https://qa-agent-backend.wonderfulmeadow-636ac82e.centralus.azurecontainerapps.io';

function trimOrigin(v: string): string {
  return v.trim().replace(/\/$/, '');
}

const rawFromEnv = import.meta.env.VITE_API_BASE ? trimOrigin(String(import.meta.env.VITE_API_BASE)) : '';
export const API_BASE = rawFromEnv || (import.meta.env.PROD ? HARDCODED_ACA_BFF_ORIGIN : '');

const BFF_ORIGIN = (() => {
  const fromEnv = import.meta.env.VITE_BFF_ORIGIN ? trimOrigin(String(import.meta.env.VITE_BFF_ORIGIN)) : '';
  if (fromEnv) return fromEnv;
  if (import.meta.env.PROD) return HARDCODED_ACA_BFF_ORIGIN;
  return '';
})();

const PROXY_BFF = String(import.meta.env.VITE_PROXY_TARGET || '')
  .trim()
  .replace(/\/$/, '');

function resolvedApiBase(): string {
  return API_BASE || BFF_ORIGIN;
}

export function apiUrl(path: string): string {
  const base = resolvedApiBase();
  if (!path.startsWith('/')) {
    return base ? `${base}/${path}` : path;
  }
  return base ? `${base}${path}` : path;
}

export function bffAbsoluteUrl(path: string): string {
  const p = path.startsWith('/') ? path : `/${path}`;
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
  const raw = await resp.text();
  let data: Record<string, unknown>;
  try {
    data = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    const head = raw.trimStart().slice(0, 64).toLowerCase();
    if (head.startsWith('<!doctype') || head.startsWith('<html')) {
      throw new Error(
        'API returned HTML instead of JSON. Check that the BFF URL (VITE_API_BASE / VITE_BFF_ORIGIN) points at the QA backend, not the static frontend.'
      );
    }
    throw new Error('API returned a non-JSON response.');
  }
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
