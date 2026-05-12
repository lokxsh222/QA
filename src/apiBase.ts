/**
 * BFF URL helpers — parity with QA-Agent-Frontend/src/apiBase.js
 */

const raw = import.meta.env.VITE_API_BASE ? String(import.meta.env.VITE_API_BASE) : '';
export const API_BASE = raw.replace(/\/$/, '');

const BFF_ORIGIN = String(import.meta.env.VITE_BFF_ORIGIN || '')
  .trim()
  .replace(/\/$/, '');

const PROXY_BFF = String(import.meta.env.VITE_PROXY_TARGET || '')
  .trim()
  .replace(/\/$/, '');

export function apiUrl(path: string): string {
  if (!path.startsWith('/')) {
    return API_BASE ? `${API_BASE}/${path}` : path;
  }
  return API_BASE ? `${API_BASE}${path}` : path;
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
