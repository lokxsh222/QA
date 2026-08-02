import { AsyncLocalStorage } from "node:async_hooks";
import { db } from "../core/db";
import { agentObsrvTable } from "@shared/schema";

type AgentObsContext = { projectId?: string };

export const agentObservationStore = new AsyncLocalStorage<AgentObsContext>();

/** Run async work so `callAgent` can attribute observations to a project (when using DB storage). */
export function withAgentObservationContextAsync<T>(projectId: string | undefined, fn: () => Promise<T>): Promise<T> {
  return agentObservationStore.run({ projectId }, fn);
}

function scrubValue(val: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (depth > 14) return "[max depth]";
  if (val === null || val === undefined) return val;
  if (typeof val === "string") {
    const cleaned = val.includes("\u0000") ? val.replace(/\u0000/g, "") : val;
    if (cleaned.startsWith("data:") && cleaned.length > 120) return `[data-url ${cleaned.length} chars]`;
    if (cleaned.length > 12_000) return `${cleaned.slice(0, 6000)}… [truncated, ${cleaned.length} chars total]`;
    return cleaned;
  }
  if (typeof val === "number" || typeof val === "boolean") return val;
  if (typeof val === "bigint") return val.toString();
  if (typeof val !== "object") return String(val);
  if (seen.has(val as object)) return "[circular]";
  seen.add(val as object);
  if (Array.isArray(val)) {
    if (val.length > 120) {
      return {
        _truncated: true,
        length: val.length,
        sample: val.slice(0, 25).map((x) => scrubValue(x, depth + 1, seen)),
      };
    }
    return val.map((x) => scrubValue(x, depth + 1, seen));
  }
  const obj = val as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length > 100) {
    return { _truncatedKeys: true, keyCount: keys.length, keys: keys.slice(0, 50) };
  }
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    out[k] = scrubValue(obj[k], depth + 1, seen);
  }
  return out;
}

/**
 * Persist one agent HTTP call for audit / debugging (optional DB only).
 * Payloads are scrubbed (base64, huge strings/arrays) to keep rows usable.
 */
function pgErrorCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code ?? e?.cause?.code;
}

export async function recordAgentObservation(params: {
  agent: string;
  endpoint: string;
  status: "success" | "error";
  input: unknown;
  output?: unknown;
  errorMessage?: string;
  startedAtMs: number;
}): Promise<void> {
  if (!db) return;

  const store = agentObservationStore.getStore();
  const projectId = store?.projectId;

  const durationSeconds = Math.max(0, Math.round((Date.now() - params.startedAtMs) / 1000));
  const runType =
    params.endpoint === "/run" ? params.agent : `${params.agent}:${params.endpoint.replace(/^\//, "")}`;

  const row = {
    projectId: projectId ?? null,
    targetType: "agent_http",
    runType,
    status: params.status,
    input: scrubValue({
      agent: params.agent,
      endpoint: params.endpoint,
      body: params.input,
    }),
    output:
      params.status === "success"
        ? scrubValue(params.output ?? null)
        : scrubValue({ error: params.errorMessage ?? "unknown" }),
    durationSeconds,
  };

  try {
    await db.insert(agentObsrvTable).values(row);
  } catch (e: unknown) {
    // Project may exist in the wizard session but not in DB yet (or was deleted).
    if (pgErrorCode(e) === "23503" && projectId) {
      try {
        await db.insert(agentObsrvTable).values({ ...row, projectId: null });
        return;
      } catch (retryErr) {
        console.warn("[agentObservation] insert failed (retry without projectId):", retryErr);
        return;
      }
    }
    console.warn("[agentObservation] insert failed:", e);
  }
}
