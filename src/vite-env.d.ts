/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string;
  /** BFF origin for OAuth redirects. Must match the BFF you run (e.g. stack default :8080). */
  readonly VITE_BFF_ORIGIN?: string;
  /** BFF for Vite proxy; also used for OAuth if VITE_BFF_ORIGIN is unset. */
  readonly VITE_PROXY_TARGET?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
