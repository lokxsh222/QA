/**
 * Ingress subpath for SDLC frontend.
 * - Local dev (`npm run dev`): unset → serve at `/`
 * - Docker/K8s production: unset → `/sdlc-frontend` (matches ingress)
 * - Override anytime with BASE_PATH env var (empty string = root).
 */
export function resolveBasePath(): string {
  if (process.env.BASE_PATH !== undefined) {
    return process.env.BASE_PATH.replace(/\/$/, "");
  }
  return process.env.NODE_ENV === "production" ? "/sdlc-frontend" : "";
}
