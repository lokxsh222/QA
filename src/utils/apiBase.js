/**
 * Optional absolute API origin for production (e.g. https://api.example.com).
 * Dev: leave unset and use same-origin + Vite proxy to the BFF.
 */
const raw = import.meta.env.VITE_API_BASE ? String(import.meta.env.VITE_API_BASE) : '';

export const API_BASE = raw.replace(/\/$/, '');

export function apiUrl(path) {
  if (!path.startsWith('/')) {
    return API_BASE ? `${API_BASE}/${path}` : `/${path}`;
  }
  return API_BASE ? `${API_BASE}${path}` : path;
}
