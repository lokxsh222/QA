import { saveSessionBehaveReport, fetchLatestReport } from '@/api/reports';
import {
  applyBehaveReportScenarioPatch,
  buildBehaveReportFromWebAppRun,
  getBehaveFeatureList,
  mergeTestExecutionIntoHierarchy,
} from '@/lib/behaveReport';
import { useOrchestrationStore } from '@/store/orchestrationStore';

/** Load session report.json into the store when Web App runs saved it but UI state is empty (e.g. after refresh). */
export async function ensureSessionReportHydrated(sessionId: string): Promise<unknown> {
  const sid = (sessionId || '').trim();
  if (!sid) return null;

  const store = useOrchestrationStore.getState();
  const cached = store.reportData;
  if (getBehaveFeatureList(cached).length > 0) {
    return cached;
  }

  const fromDisk = await fetchLatestReport(sid);
  if (!fromDisk || getBehaveFeatureList(fromDisk).length === 0) {
    return cached;
  }

  store.setReportData(fromDisk);
  const merged = mergeTestExecutionIntoHierarchy(store.bulkHierarchy, getBehaveFeatureList(fromDisk));
  store.setBulkHierarchy(merged);
  return fromDisk;
}

/** Persist Web App Playwright results to session report.json + orchestration store (for publish / retest). */
export async function persistWebAppRunResults(opts: {
  sessionId: string;
  storyIds: string[];
  bulkHierarchy: unknown[];
  passedScenarioLabels: string[];
  failedScenarioLabels: string[];
  returncode: number;
  frontendBaseUrl: string;
  existingReport?: unknown | null;
  setBulkHierarchy: (h: unknown[]) => void;
  setReportData: (r: unknown) => void;
}): Promise<unknown> {
  const sessionId = (opts.sessionId || '').trim();
  if (!sessionId) {
    throw new Error('sessionId is required to persist Web App run results.');
  }

  const storyIds = opts.storyIds.map((s) => String(s || '').trim()).filter(Boolean);
  const patchFeatures = storyIds.flatMap((storyId) =>
    buildBehaveReportFromWebAppRun({
      sessionId,
      storyId,
      bulkHierarchy: opts.bulkHierarchy,
      passedScenarioLabels: opts.passedScenarioLabels,
      failedScenarioLabels: opts.failedScenarioLabels,
    })
  );

  const patchReport = patchFeatures;
  const merged =
    opts.existingReport != null && getBehaveFeatureList(opts.existingReport).length > 0
      ? applyBehaveReportScenarioPatch(opts.existingReport, patchReport)
      : patchReport;

  const now = new Date().toISOString();
  await saveSessionBehaveReport({
    sessionId,
    report: merged,
    runMeta: {
      run_id: `frontend-poc-${Date.now()}`,
      returncode: opts.returncode,
      api_base_url: opts.frontendBaseUrl,
      frontend_base_url: opts.frontendBaseUrl,
      started_at: now,
      finished_at: now,
      source: 'frontend-poc',
    },
  });

  const features = getBehaveFeatureList(merged);
  const hierarchy = mergeTestExecutionIntoHierarchy(opts.bulkHierarchy, features);
  opts.setBulkHierarchy(hierarchy);
  opts.setReportData(merged);
  return merged;
}
