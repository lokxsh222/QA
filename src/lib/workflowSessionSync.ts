import { updateWorkflowSessionState, type WorkflowSessionUpdatePayload } from '@/api/workflowSessions';
import { fetchSessionRunMeta } from '@/api/reports';
import { captureWorkflowState } from '@/lib/workflowStateCapture';
import type { PersistedExecuteStepSnapshot } from '@/lib/executeStepSnapshot';
import { durationMsFromRunMeta } from '@/lib/executeStepSnapshot';
import { upsertProjectRegistry } from '@/lib/projectRegistry';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { useUserStore } from '@/store/userStore';
import { useWizardStore } from '@/store/wizardStore';

/** When set to a session id, Test Studio must reload wizard snapshot from the server. */
export const FORCE_WORKFLOW_HYDRATE_KEY = 'qa-force-hydrate-session';

export function markWorkflowSessionForceHydrate(sessionId: string): void {
  const sid = (sessionId || '').trim();
  if (!sid || typeof window === 'undefined') return;
  window.sessionStorage.setItem(FORCE_WORKFLOW_HYDRATE_KEY, sid);
}

export function consumeWorkflowSessionForceHydrate(sessionId: string): boolean {
  const sid = (sessionId || '').trim();
  if (!sid || typeof window === 'undefined') return false;
  const pending = window.sessionStorage.getItem(FORCE_WORKFLOW_HYDRATE_KEY);
  if (pending !== sid) return false;
  window.sessionStorage.removeItem(FORCE_WORKFLOW_HYDRATE_KEY);
  return true;
}

export async function persistWorkflowSessionState(
  sessionId: string,
  fields: WorkflowSessionUpdatePayload & {
    includeWorkflowState?: boolean;
    /** Only update creator/status — never touch step or wizard snapshot. */
    metadataOnly?: boolean;
    /** Inline execute-step snapshot (avoids zustand race before persist). */
    executeStepSnapshot?: PersistedExecuteStepSnapshot;
  }
): Promise<void> {
  const sid = (sessionId || '').trim();
  if (!sid) return;

  const wizard = useWizardStore.getState();
  const user = useUserStore.getState();
  const metadataOnly = fields.metadataOnly === true;
  const isActiveWorkflow = wizard.projectId === sid;
  const canSnapshotWizard =
    !metadataOnly && isActiveWorkflow && fields.includeWorkflowState !== false;

  const createdBy = (fields.created_by_display_name || user.displayName || '').trim() || undefined;
  const createdByAccount = (fields.created_by_account_id || user.accountId || '').trim() || undefined;
  const jpkFromWizard = (wizard.executionSetup.projectId || '').trim();

  const payload: WorkflowSessionUpdatePayload = {
    status: fields.status ?? 'IN_PROGRESS',
    created_by_display_name: fields.created_by_display_name ?? createdBy,
    created_by_account_id: fields.created_by_account_id ?? createdByAccount,
  };

  if (canSnapshotWizard) {
    const workflowStep = fields.workflow_step ?? wizard.workflowStep;
    payload.workflow_step = workflowStep;
    payload.jira_project_key = fields.jira_project_key ?? (jpkFromWizard || undefined);
    payload.session_display_name =
      fields.session_display_name ?? (wizard.projectSetup.name || jpkFromWizard || undefined);
    const wf = captureWorkflowState() as Record<string, unknown>;
    if (fields.executeStepSnapshot) {
      wf.executeStepSnapshot = fields.executeStepSnapshot;
    }
    payload.workflow_state = wf;
  } else if (!metadataOnly) {
    if (fields.workflow_step != null) payload.workflow_step = fields.workflow_step;
    if (fields.jira_project_key != null) payload.jira_project_key = fields.jira_project_key;
    if (fields.jira_project_name != null) payload.jira_project_name = fields.jira_project_name;
    if (fields.session_display_name != null) payload.session_display_name = fields.session_display_name;
    if (fields.stories_done != null) payload.stories_done = fields.stories_done;
    if (fields.stories_total != null) payload.stories_total = fields.stories_total;
    if (fields.workflow_state != null) payload.workflow_state = fields.workflow_state;
  }

  try {
    await updateWorkflowSessionState(sid, payload);
  } catch {
    /* still update local registry if BFF offline */
  }

  if (canSnapshotWizard || fields.workflow_step != null) {
    upsertProjectRegistry({
      sessionId: sid,
      name: (payload.session_display_name || payload.jira_project_name || payload.jira_project_key || sid).trim(),
      qaLead: payload.created_by_display_name || '',
      jiraProjectKey: payload.jira_project_key || undefined,
      currentStep: payload.workflow_step ?? wizard.workflowStep,
      updatedAt: new Date().toISOString(),
    });
  }
}

/** Fill duration/progress on completed execute snapshots before persist. */
export async function enrichExecuteStepSnapshot(
  sessionId: string,
  snap: PersistedExecuteStepSnapshot | null | undefined
): Promise<PersistedExecuteStepSnapshot | null> {
  if (!snap || snap.phase !== 'complete') return snap ?? null;
  let elapsed = snap.elapsedMs;
  let progressPct = 100;
  if (!elapsed) {
    const meta = await fetchSessionRunMeta(sessionId);
    elapsed = durationMsFromRunMeta(meta, 0);
  }
  return { ...snap, elapsedMs: elapsed, progressPct };
}

/** Persist execute-step UI immediately (duration, logs, pass/fail counts). */
export async function commitExecuteStepSnapshot(
  sessionId: string,
  snap: PersistedExecuteStepSnapshot
): Promise<void> {
  const sid = (sessionId || '').trim();
  if (!sid) return;
  const enriched =
    snap.phase === 'complete'
      ? ((await enrichExecuteStepSnapshot(sid, { ...snap, progressPct: 100 })) ?? {
          ...snap,
          progressPct: 100,
        })
      : snap;
  useOrchestrationStore.getState().setExecuteStepSnapshot(enriched);
  await persistWorkflowSessionState(sid, {
    status: 'IN_PROGRESS',
    executeStepSnapshot: enriched,
  });
}

/** Awaitable flush before logout or route change (includes full wizard snapshot). */
export async function flushWorkflowSessionStateAsync(sessionId: string): Promise<void> {
  const sid = (sessionId || '').trim();
  if (!sid) return;
  const wizard = useWizardStore.getState();
  const jpk = (wizard.executionSetup.projectId || '').trim();
  const snap = await enrichExecuteStepSnapshot(
    sid,
    useOrchestrationStore.getState().executeStepSnapshot
  );
  await persistWorkflowSessionState(sid, {
    status: 'IN_PROGRESS',
    workflow_step: wizard.workflowStep,
    jira_project_key: jpk || undefined,
    session_display_name: wizard.projectSetup.name || jpk || undefined,
    executeStepSnapshot: snap ?? undefined,
  });
}

/** Best-effort flush before logout / tab close (no throw). */
export function flushWorkflowSessionState(sessionId: string): void {
  void flushWorkflowSessionStateAsync(sessionId).catch(() => {});
}
