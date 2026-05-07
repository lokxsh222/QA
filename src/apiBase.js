const raw = import.meta.env.VITE_API_BASE ? String(import.meta.env.VITE_API_BASE) : '';
export const API_BASE = raw.replace(/\/$/, '');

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

function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export { newId };
