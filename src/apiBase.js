const raw = import.meta.env.VITE_API_BASE ? String(import.meta.env.VITE_API_BASE) : '';
export const API_BASE = raw.replace(/\/$/, '');

const BFF_ORIGIN = String(import.meta.env.VITE_BFF_ORIGIN || '')
  .trim()
  .replace(/\/$/, '');

// Same BFF the Vite dev server proxies to (see vite.config.ts). Exposed as VITE_* in .env.
const PROXY_BFF = String(import.meta.env.VITE_PROXY_TARGET || '')
  .trim()
  .replace(/\/$/, '');

/**
 * Prefix relative API paths with VITE_API_BASE when the UI is not same-origin
 * to the BFF (production). Local dev: leave unset and use Vite proxy to the BFF.
 */
export function apiUrl(path) {
  if (!path.startsWith('/')) {
    return API_BASE ? `${API_BASE}/${path}` : path;
  }
  return API_BASE ? `${API_BASE}${path}` : path;
}

/**
 * Absolute URL to the BFF for full browser navigations (e.g. Jira OAuth start).
 * Priority: VITE_BFF_ORIGIN, then VITE_PROXY_TARGET (must match the Vite proxy / BACKEND_PORT),
 * else relative path (Vite on :3000 will proxy /api to the BFF if you did not set the above).
 * Wrong BFF port → browser hits nothing / another app, and you will not see the request in backend.log.
 */
export function bffAbsoluteUrl(path) {
  const p = path.startsWith('/') ? path : `/${path}`;
  if (BFF_ORIGIN) {
    return `${BFF_ORIGIN}${p}`;
  }
  if (PROXY_BFF) {
    return `${PROXY_BFF}${p}`;
  }
  return apiUrl(p);
}

function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export { newId };

/**
 * JSON fetch helper consistent with App.jsx (surfaces FastAPI `detail` strings).
 */
export function jsonRequest(url, options = {}) {
  return fetch(url, options).then(async (resp) => {
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const d = data?.detail;
      let message = 'Request failed';
      if (typeof d === 'string') message = d;
      else if (d && typeof d === 'object' && d.message) message = d.message;
      else if (data?.error?.message) message = data.error.message;
      throw new Error(message);
    }
    return data;
  });
}
