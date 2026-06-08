import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { WORKFLOW_STEP_COUNT, WORKFLOW_STEP_LABELS } from '@/lib/workflowSteps';
import { WelcomeHeaderBar } from '@/components/WelcomeHeaderBar';
import { EpicScopeCombobox } from '@/components/EpicScopeCombobox';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useWizardStore } from '@/store/wizardStore';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import {
  fetchJiraActiveSprints,
  fetchJiraEpics,
  fetchJiraProjects,
  fetchJiraStories,
  type JiraActiveSprintRow,
} from '@/api/jiraBrowse';
import { fetchLatestReport } from '@/api/reports';
import { fetchQaDataPreview } from '@/api/qaData';
import { aggregateScenarioStats, getBehaveFeatureList, mergeTestExecutionIntoHierarchy } from '@/lib/behaveReport';
import { mergeCoverageAnalysisIntoStory } from '@/lib/qaPipeline';
import {
  flushWorkflowSessionState,
  persistWorkflowSessionState,
  consumeWorkflowSessionForceHydrate,
} from '@/lib/workflowSessionSync';
import { applyWorkflowState, type PersistedWorkflowState } from '@/lib/workflowStateCapture';
import { fetchWorkflowSession, fetchWorkflowSessionState } from '@/api/workflowSessions';
import { governanceTargetStoryId } from '@/lib/storyKeysEligible';
import { postGovernanceCoverage } from '@/api/governanceCoverage';
import { ExecuteTestSuiteStep } from '@/workflow/ExecuteTestSuiteStep';
import { GovernanceStep } from '@/workflow/GovernanceStep';
import { GenerateTestCasesStep } from '@/workflow/GenerateTestCasesStep';
import { ReviewRequirementsStep } from '@/workflow/ReviewRequirementsStep';
import { RetestSignoffStep } from '@/workflow/RetestSignoffStep';
import { cn } from '@/lib/utils';
import { useLocation } from 'wouter';

/** `<main>` is the scroll container; reset it on step/project changes so content stays pinned to the top. */
function scrollMainToTopForWorkflow(el: HTMLElement | null) {
  const mainEl = el?.closest('main');
  if (mainEl) mainEl.scrollTop = 0;
}

const ACCENT_BTN =
  'bg-[#d4a574] text-[#1a1a1a] hover:bg-[#c49a6c] dark:bg-[#d4a574] dark:text-[#1a1a1a] font-semibold';

const APPLICATION_TYPE_OPTIONS = ['Web App', 'Mobile App', 'API'] as const;
const BROWSER_OPTIONS = ['Chromium', 'Firefox', 'WebKit'] as const;

const PROJECT_NONE = '_none';

const FEATURE_NONE = '_none';

const FALLBACK_FEATURE_OPTIONS = [
  { value: FEATURE_NONE, label: 'Select epic / feature' },
  { value: 'feat-auth', label: 'User authentication & SSO (demo)' },
  { value: 'feat-payments', label: 'Payment gateway integration (demo)' },
] as const;

function WorkflowStepper({
  currentStep,
  onGoToStep,
  navigationLocked,
}: {
  currentStep: number;
  onGoToStep?: (stepIndex: number) => void;
  /** When true, completed steps are not clickable (e.g. during orchestration loading). */
  navigationLocked?: boolean;
}) {
  const progressPct = (currentStep / WORKFLOW_STEP_COUNT) * 100;

  return (
    <div className="space-y-5">
      <div className="overflow-x-auto pb-1 -mx-1 px-1">
        <div className="flex min-w-[720px] justify-between gap-1 sm:gap-2">
          {WORKFLOW_STEP_LABELS.map((label, i) => {
            const n = i + 1;
            const done = n < currentStep;
            const active = n === currentStep;
            const canGoBackTo = done && !!onGoToStep && !navigationLocked;

            return (
              <div key={label} className="flex flex-1 flex-col items-center gap-2 min-w-[68px] max-w-[100px]">
                <button
                  type="button"
                  disabled={!canGoBackTo}
                  onClick={() => canGoBackTo && onGoToStep?.(n)}
                  aria-label={canGoBackTo ? `Go back to ${label}` : undefined}
                  aria-current={active ? 'step' : undefined}
                  className={cn(
                    'flex flex-col items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4a574]/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                    canGoBackTo &&
                      'cursor-pointer hover:opacity-90 transition-opacity enabled:hover:[&_.step-circle]:ring-2 enabled:hover:[&_.step-circle]:ring-[#d4a574]/35',
                    !canGoBackTo && 'cursor-default'
                  )}
                >
                  <div
                    className={cn(
                      'step-circle flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-full border-2 text-xs sm:text-sm font-bold transition-colors',
                      done && 'border-[#d4a574] bg-[#d4a574] text-[#1a1a1a]',
                      active &&
                        'border-[#d4a574] bg-[#d4a574]/15 text-[#e8c088] shadow-[0_0_0_3px_rgba(212,165,116,0.28)]',
                      !done && !active && 'border-muted-foreground/35 text-muted-foreground bg-background'
                    )}
                  >
                    {done ? <Check className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={3} aria-hidden /> : n}
                  </div>
                  <span
                    className={cn(
                      'pointer-events-none text-center text-[10px] sm:text-[11px] leading-snug px-0.5',
                      active ? 'text-foreground font-semibold' : 'text-muted-foreground'
                    )}
                  >
                    {label}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="h-1 w-full rounded-full bg-muted/80 overflow-hidden">
        <div
          className="h-full rounded-full bg-[#d4a574] transition-[width] duration-300 ease-out"
          style={{ width: `${progressPct}%` }}
        />
      </div>
    </div>
  );
}

function ExecutionSetupStep({
  onFetchJira,
  onResetDefaults,
  jiraProjectOptions,
  featureOptions,
  sprintDisplayText,
  sprintLoading,
  jiraApiError,
}: {
  onFetchJira: () => void | Promise<void>;
  onResetDefaults: () => void;
  jiraProjectOptions: { key: string; name: string }[];
  featureOptions: { value: string; label: string }[];
  /** Read-only sprint line (Jira Agile); selection stays disabled. */
  sprintDisplayText: string;
  sprintLoading: boolean;
  jiraApiError: string;
}) {
  const executionSetup = useWizardStore((s) => s.executionSetup);
  const updateExecutionSetup = useWizardStore((s) => s.updateExecutionSetup);

  const projectOpts = [
    { value: PROJECT_NONE, label: 'Select a Jira project' },
    ...jiraProjectOptions.map((p) => ({ value: p.key, label: `${p.key} — ${p.name}` })),
  ];

  const projectSelectValue =
    executionSetup.projectId === '' || !executionSetup.projectId
      ? PROJECT_NONE
      : executionSetup.projectId;

  const showProjectHint = projectSelectValue === PROJECT_NONE;

  const featureSelectValue =
    executionSetup.feature === '' || !executionSetup.feature ? FEATURE_NONE : executionSetup.feature;

  const scopeDisabled = showProjectHint;
  const showBrowser = executionSetup.applicationType !== 'API';

  return (
    <Card
      className={cn(
        'border-border/60 shadow-sm max-w-3xl mx-auto w-full',
        'dark:border-border'
      )}
    >
      <CardContent className="p-6 sm:p-8 space-y-8">
        <header className="space-y-2 text-center sm:text-left">
          <h3 className="text-xl font-semibold text-foreground tracking-tight">Execution Setup</h3>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Configure your test run parameters and fetch target Jira tickets.
          </p>
          {jiraApiError ? (
            <p className="text-sm text-destructive leading-relaxed" role="alert">
              {jiraApiError}
            </p>
          ) : null}
        </header>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6">
          <div className="space-y-2 md:col-span-2">
            <label className="text-sm font-medium text-muted-foreground">Application Type</label>
            <Select
              value={executionSetup.applicationType}
              onValueChange={(v) => updateExecutionSetup({ applicationType: v })}
            >
              <SelectTrigger className="border-border/80 bg-background dark:bg-black/20">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {APPLICATION_TYPE_OPTIONS.map((opt) => (
                  <SelectItem key={opt} value={opt}>
                    {opt}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div
            className={cn(
              'space-y-2 md:col-span-2 md:grid md:gap-x-8 md:space-y-0',
              showBrowser ? 'md:grid-cols-2' : 'md:grid-cols-1'
            )}
          >
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Jira project</label>
              <Select
                value={projectSelectValue}
                onValueChange={(v) =>
                  updateExecutionSetup({
                    projectId: v === PROJECT_NONE ? '' : v,
                    sprint: '',
                    feature: '',
                    primaryJiraBoardId: null,
                  })
                }
              >
                <SelectTrigger className="border-border/80 bg-background dark:bg-black/20">
                  <SelectValue placeholder="Select a Jira project" />
                </SelectTrigger>
                <SelectContent>
                  {projectOpts.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                  {executionSetup.projectId &&
                    !projectOpts.some((p) => p.value === executionSetup.projectId) && (
                      <SelectItem value={executionSetup.projectId}>{executionSetup.projectId}</SelectItem>
                    )}
                </SelectContent>
              </Select>
              {showProjectHint && (
                <p className="text-xs text-muted-foreground pt-1 leading-relaxed">
                  Select a project first to load sprint info and epic scope.
                </p>
              )}
            </div>

            {showBrowser ? (
              <div className="space-y-2 md:mt-0 mt-6">
                <label className="text-sm font-medium text-muted-foreground">Browser</label>
                <Select
                  value={executionSetup.browser}
                  onValueChange={(v) => updateExecutionSetup({ browser: v })}
                >
                  <SelectTrigger className="border-border/80 bg-background dark:bg-black/20">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BROWSER_OPTIONS.map((opt) => (
                      <SelectItem key={opt} value={opt}>
                        {opt}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </div>

          <div className="space-y-2 md:col-span-2 md:grid md:grid-cols-2 md:gap-x-8 md:space-y-0">
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Sprint</label>
              <div
                className={cn(
                  'flex h-10 w-full items-center rounded-md border border-input bg-muted/25 px-3 text-sm',
                  'text-muted-foreground cursor-not-allowed select-none'
                )}
                title="Sprint filtering is disabled for now. Stories are fetched without a sprint filter."
                aria-disabled="true"
              >
                <span className="truncate">
                  {scopeDisabled
                    ? 'Select a Jira project first'
                    : sprintLoading
                      ? 'Loading sprints…'
                      : sprintDisplayText}
                </span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Sprint selection is disabled. Values shown are from Jira for reference only.
              </p>
            </div>

            <div className="space-y-2 md:mt-0 mt-6">
              <label className="text-sm font-medium text-muted-foreground">Epic scope</label>
              <EpicScopeCombobox
                options={featureOptions}
                value={featureSelectValue}
                disabled={scopeDisabled}
                onValueChange={(v) => updateExecutionSetup({ feature: v === FEATURE_NONE ? '' : v })}
                placeholder="Select epic (optional)"
              />
            </div>
          </div>
        </div>

        <footer className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2 border-t border-border/50 dark:border-border">
          <Button type="button" variant="ghost" className="text-muted-foreground hover:text-foreground" onClick={onResetDefaults}>
            Reset Defaults
          </Button>
          <Button type="button" className={cn('gap-1.5 px-6', ACCENT_BTN)} onClick={onFetchJira}>
            Fetch Jira Tickets
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Button>
        </footer>
      </CardContent>
    </Card>
  );
}

function WorkflowStepPlaceholder({ step, onBack }: { step: number; onBack: () => void }) {
  const label = WORKFLOW_STEP_LABELS[step - 1] ?? `Step ${step}`;
  return (
    <Card
      className={cn(
        'border-border/60 shadow-sm max-w-3xl mx-auto w-full',
        'dark:border-border'
      )}
    >
      <CardContent className="p-10 text-center space-y-6">
        <div className="space-y-3">
          <p className="text-lg font-semibold text-foreground">{label}</p>
          <p className="text-sm text-muted-foreground max-w-md mx-auto leading-relaxed">
            This step will be implemented next. Use Back below or click a completed stage in the stepper above.
          </p>
        </div>
        <footer className="flex justify-start border-t border-border/60 pt-6 dark:border-border">
          <Button
            type="button"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground px-0 sm:px-4"
            onClick={onBack}
          >
            Back
          </Button>
        </footer>
      </CardContent>
    </Card>
  );
}

export function ExecuteWorkflowView({
  urlProjectId,
  onQuickNew,
}: {
  urlProjectId?: string;
  onQuickNew?: () => void;
}) {
  const [, navigate] = useLocation();
  const [sessionHydrated, setSessionHydrated] = useState(() => !urlProjectId);
  const hydratedSessionRef = useRef<string | null>(null);
  const skipHydrateOnceRef = useRef(false);
  const workflowStep = useWizardStore((s) => s.workflowStep);
  const setWorkflowStep = useWizardStore((s) => s.setWorkflowStep);
  const resetExecutionSetupDefaults = useWizardStore((s) => s.resetExecutionSetupDefaults);
  const resumeExistingProject = useWizardStore((s) => s.resumeExistingProject);
  const workflowContentRef = useRef<HTMLDivElement>(null);

  const generateStatus = useOrchestrationStore((s) => s.generateStatus);
  const navigationLocked = generateStatus?.type === 'loading';

  const token = useOrchestrationStore((s) => s.jiraAccessToken);
  const jiraEpicOptions = useOrchestrationStore((s) => s.jiraEpicOptions);
  const setJiraEpicOptions = useOrchestrationStore((s) => s.setJiraEpicOptions);
  const setJiraStories = useOrchestrationStore((s) => s.setJiraStories);
  const setJiraSiteUrl = useOrchestrationStore((s) => s.setJiraSiteUrl);

  const [jiraProjectOptions, setJiraProjectOptions] = useState<{ key: string; name: string }[]>([]);
  const [jiraListErr, setJiraListErr] = useState('');
  const [jiraFetchErr, setJiraFetchErr] = useState('');

  const jiraProjectKey = useWizardStore((s) => s.executionSetup.projectId);
  const executionFeature = useWizardStore((s) => s.executionSetup.feature);
  const updateExecutionSetup = useWizardStore((s) => s.updateExecutionSetup);

  const [jiraActiveSprints, setJiraActiveSprints] = useState<JiraActiveSprintRow[]>([]);
  const [sprintLoading, setSprintLoading] = useState(false);

  const sprintDisplayText = useMemo(() => {
    if (jiraActiveSprints.length === 0) return 'No active or future sprint found';
    return jiraActiveSprints.map((s) => (s.state ? `${s.name} (${s.state})` : s.name)).join(' · ');
  }, [jiraActiveSprints]);

  useEffect(() => {
    if (!jiraProjectKey || jiraProjectKey === PROJECT_NONE) {
      setJiraActiveSprints([]);
      setSprintLoading(false);
      updateExecutionSetup({ primaryJiraBoardId: null });
      return;
    }
    let cancelled = false;
    setSprintLoading(true);
    (async () => {
      try {
        const { sprints, primaryBoardId } = await fetchJiraActiveSprints(jiraProjectKey, token);
        if (!cancelled) {
          setJiraActiveSprints(sprints);
          updateExecutionSetup({ primaryJiraBoardId: primaryBoardId });
        }
      } catch {
        if (!cancelled) {
          setJiraActiveSprints([]);
          updateExecutionSetup({ primaryJiraBoardId: null });
        }
      } finally {
        if (!cancelled) setSprintLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [jiraProjectKey, token, updateExecutionSetup]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { projects, jiraSiteUrl } = await fetchJiraProjects(token);
        if (!cancelled) {
          setJiraProjectOptions(projects.map((p) => ({ key: p.key, name: p.name || p.key })));
          setJiraSiteUrl(jiraSiteUrl);
          setJiraListErr('');
        }
      } catch (e) {
        if (!cancelled) {
          setJiraProjectOptions([]);
          setJiraSiteUrl(null);
          setJiraListErr(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!jiraProjectKey || jiraProjectKey === PROJECT_NONE) {
      setJiraEpicOptions([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const ep = await fetchJiraEpics(jiraProjectKey, token);
        if (!cancelled) setJiraEpicOptions(ep);
      } catch {
        if (!cancelled) setJiraEpicOptions([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [jiraProjectKey, token, setJiraEpicOptions]);

  const featureOptions = useMemo(() => {
    if (jiraEpicOptions.length > 0) {
      const rows = [
        {
          value: FEATURE_NONE,
          label: 'All epics in project (up to 100 listed; fetch uses first 25 keys)',
        },
        ...jiraEpicOptions.map((e) => ({
          value: e.key,
          label: `${e.key} — ${e.summary}`,
        })),
      ];
      if (
        executionFeature &&
        executionFeature !== FEATURE_NONE &&
        !rows.some((r) => r.value === executionFeature)
      ) {
        rows.push({ value: executionFeature, label: executionFeature });
      }
      return rows;
    }
    return [...FALLBACK_FEATURE_OPTIONS];
  }, [jiraEpicOptions, executionFeature]);

  const handleFetchJira = async () => {
    setJiraFetchErr('');
    const pid = useWizardStore.getState().executionSetup.projectId;
    if (!pid || pid === PROJECT_NONE) {
      setJiraFetchErr('Select a Jira project first.');
      return;
    }
    const feat = useWizardStore.getState().executionSetup.feature;
    const epics = useOrchestrationStore.getState().jiraEpicOptions;
    const epicKeys =
      feat && feat !== FEATURE_NONE ? [feat] : epics.map((e) => e.key).filter(Boolean).slice(0, 25);
    if (epicKeys.length === 0) {
      setJiraFetchErr('No epics found for this project. Add epics in Jira or pick a different project.');
      return;
    }
    try {
      const stories = await fetchJiraStories(epicKeys, token);
      setJiraStories(stories);
      setWorkflowStep(2);
    } catch (e) {
      setJiraFetchErr(e instanceof Error ? e.message : String(e));
    }
  };

  const jiraApiError = jiraListErr || jiraFetchErr;

  const handleRunGovernance = useCallback(async () => {
    const sessionId = useOrchestrationStore.getState().sessionId;
    const bulk = useOrchestrationStore.getState().bulkHierarchy;
    const intentPlansByStory = useOrchestrationStore.getState().intentPlansByStory;
    const jiraStories = useOrchestrationStore.getState().jiraStories;
    const storyId = governanceTargetStoryId(bulk);
    if (!storyId) {
      useOrchestrationStore.getState().setGenerateStatus({
        type: 'error',
        message: 'No generated story found. Generate test cases first, then run governance.',
      });
      return;
    }
    const row = jiraStories.find((r) => r.key === storyId);
    const userText = [row?.summary, row?.description].filter(Boolean).join('\n\n').slice(0, 12000);
    const intent_plan = intentPlansByStory[storyId] ?? [];
    useOrchestrationStore.getState().setGenerateStatus({
      type: 'loading',
      message: 'Running QA governance coverage analysis…',
    });
    try {
      const res = await postGovernanceCoverage({
        session_id: sessionId,
        story_id: storyId,
        user_text: userText,
        intent_plan: Array.isArray(intent_plan) ? intent_plan : [],
        openapi: {},
      });
      const merged = mergeCoverageAnalysisIntoStory(bulk, storyId, res.coverage_analysis);
      useOrchestrationStore.getState().setBulkHierarchy(merged);
      useOrchestrationStore.getState().setGenerateStatus({
        type: 'success',
        message: 'Governance analysis complete.',
      });
      setWorkflowStep(4);
    } catch (e) {
      useOrchestrationStore.getState().setGenerateStatus({
        type: 'error',
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }, [setWorkflowStep]);

  useLayoutEffect(() => {
    scrollMainToTopForWorkflow(workflowContentRef.current);
  }, [urlProjectId]);

  useEffect(() => {
    scrollMainToTopForWorkflow(workflowContentRef.current);
  }, [workflowStep]);

  useEffect(() => {
    const sid = useOrchestrationStore.getState().sessionId;
    if (!urlProjectId && sid) {
      skipHydrateOnceRef.current = true;
      navigate(`/workflow/${encodeURIComponent(sid)}`, { replace: true });
    }
  }, [urlProjectId, navigate]);

  useEffect(() => {
    if (!urlProjectId) {
      setSessionHydrated(true);
      return;
    }
    const decoded = decodeURIComponent(urlProjectId);
    useOrchestrationStore.getState().setSessionId(decoded);

    if (skipHydrateOnceRef.current) {
      skipHydrateOnceRef.current = false;
      hydratedSessionRef.current = decoded;
      setSessionHydrated(true);
      return;
    }

    const activeWorkspaceId = useWizardStore.getState().projectId;
    const forceHydrate = consumeWorkflowSessionForceHydrate(decoded);
    if (!forceHydrate && (hydratedSessionRef.current === decoded || activeWorkspaceId === decoded)) {
      setSessionHydrated(true);
      return;
    }

    setSessionHydrated(false);
    let cancelled = false;
    void (async () => {
      try {
        const [session, savedState] = await Promise.all([
          fetchWorkflowSession(decoded),
          fetchWorkflowSessionState(decoded),
        ]);
        if (cancelled) return;
        const state = savedState as PersistedWorkflowState;
        const stateStep = Number(state?.workflowStep) || 1;
        const metaStep = Number(session.workflow_step) || 1;
        applyWorkflowState(state);
        const step = Math.max(
          1,
          Math.min(
            WORKFLOW_STEP_COUNT,
            Math.max(
              stateStep,
              metaStep,
              Number(state?.workflowStep) || 1,
              useWizardStore.getState().workflowStep
            )
          )
        );
        useWizardStore.getState().resumeExistingProject(decoded, step);
        const jpk = (session.jira_project_key || state?.executionSetup?.projectId || '').trim();
        if (jpk) {
          useWizardStore.getState().updateExecutionSetup({
            projectId: jpk,
            primaryJiraBoardId: state?.executionSetup?.primaryJiraBoardId ?? null,
          });
        }
        const displayName = (session.session_display_name || state?.projectSetup?.name || '').trim();
        if (displayName) {
          useWizardStore.getState().updateProjectSetup({ name: displayName });
        }
        hydratedSessionRef.current = decoded;
      } catch {
        if (cancelled) return;
        const pid = useWizardStore.getState().projectId;
        if (pid !== decoded) {
          resumeExistingProject(decoded, 1);
        }
        hydratedSessionRef.current = decoded;
      } finally {
        if (!cancelled) setSessionHydrated(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [urlProjectId, resumeExistingProject]);

  useEffect(() => {
    return () => {
      const sid = useOrchestrationStore.getState().sessionId;
      if (sid) flushWorkflowSessionState(sid);
    };
  }, []);

  useEffect(() => {
    const onLeave = () => {
      const sid = useOrchestrationStore.getState().sessionId;
      if (!sid) return;
      void persistWorkflowSessionState(sid, {
        workflow_step: useWizardStore.getState().workflowStep,
        status: 'IN_PROGRESS',
      });
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, []);

  const sessionId = useOrchestrationStore((s) => s.sessionId);
  const projectSetupName = useWizardStore((s) => s.projectSetup.name);
  const bulkHierarchy = useOrchestrationStore((s) => s.bulkHierarchy);
  const jiraStories = useOrchestrationStore((s) => s.jiraStories);
  const intentPlansByStory = useOrchestrationStore((s) => s.intentPlansByStory);
  const reportData = useOrchestrationStore((s) => s.reportData);
  const executeStepSnapshot = useOrchestrationStore((s) => s.executeStepSnapshot);

  useEffect(() => {
    if (!sessionId || !sessionHydrated) return;
    void persistWorkflowSessionState(sessionId, {
      workflow_step: workflowStep,
      jira_project_key: jiraProjectKey && jiraProjectKey !== PROJECT_NONE ? jiraProjectKey : undefined,
      session_display_name:
        projectSetupName ||
        (jiraProjectKey && jiraProjectKey !== PROJECT_NONE ? jiraProjectKey : undefined),
      status: 'IN_PROGRESS',
    });
  }, [sessionId, workflowStep, jiraProjectKey, projectSetupName, sessionHydrated]);

  useEffect(() => {
    if (!sessionId || !sessionHydrated) return;
    const timer = window.setTimeout(() => {
      void persistWorkflowSessionState(sessionId, { status: 'IN_PROGRESS' });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [sessionId, sessionHydrated, bulkHierarchy, jiraStories, intentPlansByStory, reportData, executeStepSnapshot]);

  /** Hydrate Behave report + optional `/api/qa/data` when resuming a workspace session. */
  useEffect(() => {
    if (!urlProjectId) return;
    const sid = decodeURIComponent(urlProjectId);
    let cancelled = false;
    (async () => {
      const report = await fetchLatestReport(sid);
      if (cancelled) return;
      if (report) {
        useOrchestrationStore.getState().setReportData(report);
        const features = getBehaveFeatureList(report);
        const cur = useOrchestrationStore.getState().bulkHierarchy;
        if (Array.isArray(cur) && cur.length > 0 && features.length > 0) {
          useOrchestrationStore.getState().setBulkHierarchy(mergeTestExecutionIntoHierarchy(cur, features));
        }
        const agg = aggregateScenarioStats(features);
        useOrchestrationStore.getState().setStats({
          features: String(features.length),
          scenarios: String(agg.total),
          steps: '—',
        });
      }
      const issueKey = (useOrchestrationStore.getState().primaryJiraIssueKey || '').trim();
      const snap = await fetchQaDataPreview(issueKey || null);
      if (cancelled || !snap || typeof snap !== 'object') return;
      if (!report) {
        const tc = (snap as { test_cases?: unknown[] }).test_cases;
        if (Array.isArray(tc) && tc.length > 0) {
          useOrchestrationStore.getState().setStats({
            features: '—',
            scenarios: String(tc.length),
            steps: '—',
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [urlProjectId]);

  return (
    <div className="flex flex-col min-h-full min-w-0 bg-background text-foreground">
      <WelcomeHeaderBar
        onQuickNew={onQuickNew}
        rootClassName="shrink-0"
        interactionLocked={navigationLocked}
      />

      <div
        ref={workflowContentRef}
        className="min-w-0 overflow-x-visible overflow-y-visible px-4 sm:px-6 lg:px-8 py-6 max-w-[1200px] w-full mx-auto space-y-8 animate-in fade-in duration-300"
      >
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-foreground">Test Studio</h2>
          {urlProjectId && (
            <p className="text-xs text-muted-foreground mt-1 tabular-nums">Project ID: {urlProjectId}</p>
          )}
        </div>

        <WorkflowStepper
          currentStep={workflowStep}
          onGoToStep={(n) => setWorkflowStep(n)}
          navigationLocked={navigationLocked}
        />

        {workflowStep === 1 ? (
          <ExecutionSetupStep
            onFetchJira={handleFetchJira}
            onResetDefaults={resetExecutionSetupDefaults}
            jiraProjectOptions={jiraProjectOptions}
            featureOptions={featureOptions}
            sprintDisplayText={sprintDisplayText}
            sprintLoading={sprintLoading}
            jiraApiError={jiraApiError}
          />
        ) : workflowStep === 2 ? (
          <ReviewRequirementsStep
            onBack={() => setWorkflowStep(1)}
            onConfirm={() => setWorkflowStep(3)}
          />
        ) : workflowStep === 3 ? (
          <GenerateTestCasesStep
            onBack={() => setWorkflowStep(2)}
            onRunGovernance={() => void handleRunGovernance()}
          />
        ) : workflowStep === 4 ? (
          <GovernanceStep
            onBack={() => setWorkflowStep(3)}
            onExecute={() => setWorkflowStep(5)}
          />
        ) : workflowStep === 5 ? (
          <ExecuteTestSuiteStep
            onBack={() => setWorkflowStep(4)}
            onContinueToRetest={() => setWorkflowStep(6)}
          />
        ) : workflowStep === 6 ? (
          <RetestSignoffStep
            key="retest-config"
            screen="configure"
            onBack={() => setWorkflowStep(5)}
            onStartRetest={() => setWorkflowStep(7)}
          />
        ) : workflowStep === 7 ? (
          <RetestSignoffStep key="retest-execution" screen="execution" onBack={() => setWorkflowStep(6)} />
        ) : (
          <WorkflowStepPlaceholder step={workflowStep} onBack={() => setWorkflowStep(workflowStep - 1)} />
        )}
      </div>
    </div>
  );
}
