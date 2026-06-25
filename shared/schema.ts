/** Shared domain types — extend when wiring the real API */

export type PipelineStatus =
  | 'jira_pushed'
  | 'jira_synced'
  | 'tested'
  | 'stories_generated'
  | 'decomposed'
  | 'prd_analyzed'
  | string;

export interface Project {
  id: string;
  /** Workspace session under `behave/features/` when known (may differ from `id` when `id` is a dashboard execution uid). */
  workspaceSessionId?: string | null;
  name?: string | null;
  domain?: string | null;
  platform?: string | null;
  description?: string | null;
  currentStep?: number | null;
  pipelineStatus?: PipelineStatus | null;
  testCases?: unknown[] | null;
  stories?: unknown[] | null;
  epics?: unknown[] | null;
  prdSections?: unknown[] | null;
  jiraPayload?: { syncStatus?: string } | null;
  /** When opening workflow from a Jira project row (no workspace session yet). */
  jiraProjectKey?: string | null;
}
