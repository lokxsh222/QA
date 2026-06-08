/** Client-side project rows linked to workspace sessions and/or dashboard executions. */

import type { PipelineStatus } from '@shared/schema';

const STORAGE_KEY = 'qa_agent_project_registry_v1';

export interface ProjectRegistryEntry {
  /** Workspace session id (directory under behave/features/) */
  sessionId: string;
  name: string;
  qaLead: string;
  jiraProjectKey?: string;
  domain?: string;
  platform?: string;
  description?: string;
  currentStep?: number;
  pipelineStatus?: PipelineStatus;
  /** When linked after a DB upload / dashboard run */
  executionUid?: string | null;
  updatedAt?: string;
}

function safeParse(raw: string | null): ProjectRegistryEntry[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? (v as ProjectRegistryEntry[]) : [];
  } catch {
    return [];
  }
}

export function readProjectRegistry(): ProjectRegistryEntry[] {
  if (typeof window === 'undefined') return [];
  return safeParse(window.localStorage.getItem(STORAGE_KEY));
}

export function writeProjectRegistry(entries: ProjectRegistryEntry[]): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
}

export function getProjectRegistryEntry(sessionId: string): ProjectRegistryEntry | undefined {
  const sid = (sessionId || '').trim();
  if (!sid) return undefined;
  return readProjectRegistry().find((e) => e.sessionId === sid);
}

export function upsertProjectRegistry(entry: ProjectRegistryEntry): void {
  const cur = readProjectRegistry();
  const ix = cur.findIndex((e) => e.sessionId === entry.sessionId);
  const next = [...cur];
  const merged = { ...entry, updatedAt: new Date().toISOString() };
  if (ix >= 0) next[ix] = { ...cur[ix], ...merged };
  else next.push(merged);
  writeProjectRegistry(next);
}

export function deleteProjectRegistrySession(sessionId: string): void {
  writeProjectRegistry(readProjectRegistry().filter((e) => e.sessionId !== sessionId));
}

export function linkExecutionToSession(sessionId: string, executionUid: string): void {
  const cur = readProjectRegistry();
  const ix = cur.findIndex((e) => e.sessionId === sessionId);
  if (ix < 0) return;
  const row = { ...cur[ix], executionUid, updatedAt: new Date().toISOString() };
  const next = [...cur];
  next[ix] = row;
  writeProjectRegistry(next);
}
