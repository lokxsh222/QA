/** Vite injects BASE_URL at build time (see vite.config `base`). */
const viteBaseUrl = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL;

/** App subpath when hosted behind ingress (matches vite.config `base`). */
export const APP_BASE = (viteBaseUrl ?? "/").replace(/\/$/, "");

export function withAppBase(path: string): string {
  if (!APP_BASE || !path.startsWith("/")) return path;
  if (path.startsWith("/api/") || path === "/api") {
    return `${APP_BASE}${path}`;
  }
  return path;
}

/** App-relative route including ingress subpath (for OAuth returnTo, window.location). */
export function appRoute(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return APP_BASE ? `${APP_BASE}${normalized}` : normalized;
}

/** Prefix same-origin /api paths for subpath deployments (e.g. /sdlc-frontend). */
export function installAppBasePatches(): void {
  if (!APP_BASE) return;

  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === "string") {
      return nativeFetch(withAppBase(input), init);
    }
    if (input instanceof URL) {
      const prefixed = withAppBase(input.pathname + input.search);
      if (prefixed !== input.pathname + input.search) {
        return nativeFetch(new URL(prefixed, window.location.origin), init);
      }
    }
    if (input instanceof Request) {
      const path = new URL(input.url, window.location.origin).pathname;
      const prefixed = withAppBase(path);
      if (prefixed !== path) {
        return nativeFetch(new Request(prefixed + new URL(input.url).search, input), init);
      }
    }
    return nativeFetch(input, init);
  };
}
