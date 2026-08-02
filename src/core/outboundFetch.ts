import { Agent, fetch as undiciFetch, type RequestInit as UndiciRequestInit } from "undici";

let insecureAgent: Agent | null = null;
let loggedRelaxedTls = false;

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

/** Dev: relaxed TLS by default (corporate Zscaler/VPN). Prod: only when explicitly enabled. */
export function shouldRelaxOutboundTls(): boolean {
  const flag = process.env.BA_OUTBOUND_TLS_INSECURE?.trim().toLowerCase();
  if (flag === "false" || flag === "0" || flag === "no") return false;
  if (flag === "true" || flag === "1" || flag === "yes") return true;
  return !isProduction();
}

function getInsecureDispatcher(): Agent {
  if (!insecureAgent) {
    insecureAgent = new Agent({ connect: { rejectUnauthorized: false } });
  }
  if (!loggedRelaxedTls) {
    loggedRelaxedTls = true;
    console.warn(
      "[tls] Outbound HTTPS uses relaxed certificate verification (corporate SSL proxy / local dev). " +
        "Set BA_OUTBOUND_TLS_INSECURE=false in production.",
    );
  }
  return insecureAgent;
}

export function isTlsCertificateError(e: unknown): boolean {
  const inspect = (err: unknown): boolean => {
    if (!err) return false;
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "UNABLE_TO_GET_ISSUER_CERT_LOCALLY" || code === "SELF_SIGNED_CERT_IN_CHAIN") {
      return true;
    }
    const msg = err instanceof Error ? err.message : String(err);
    return /unable to get local issuer certificate|self signed certificate/i.test(msg);
  };
  if (inspect(e)) return true;
  if (e instanceof Error && "cause" in e) return inspect((e as Error & { cause?: unknown }).cause);
  return false;
}

async function insecureFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  getInsecureDispatcher();
  const undiciInit: UndiciRequestInit = {
    method: init?.method,
    headers: init?.headers as UndiciRequestInit["headers"],
    body: init?.body as UndiciRequestInit["body"],
    dispatcher: insecureAgent!,
  };
  return (await undiciFetch(input, undiciInit)) as unknown as Response;
}

/** Server-side HTTPS to Atlassian / Jira. Handles corporate proxy CA issues automatically. */
export async function outboundFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  if (shouldRelaxOutboundTls()) {
    return insecureFetch(input, init);
  }
  try {
    return await fetch(input, init);
  } catch (e) {
    if (isTlsCertificateError(e)) {
      console.warn(
        "[tls] Certificate verification failed — retrying with relaxed TLS. " +
          "Add BA_OUTBOUND_TLS_INSECURE=true to .env on this machine.",
      );
      return insecureFetch(input, init);
    }
    throw e;
  }
}
