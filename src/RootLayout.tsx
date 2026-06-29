import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useLocation } from 'wouter';
import { MainSidebar, type NavRoute } from './MainSidebar';
import Dashboard from '@/pages/Dashboard';
import ForgotPasswordPage from '@/pages/ForgotPasswordPage';
import LoginPage from '@/pages/LoginPage';
import ConnectJiraPage from '@/pages/ConnectJiraPage';
import ProjectsPage from '@/pages/ProjectsPage';
import { ExecuteWorkflowView } from './ExecuteWorkflowView';
import { useWizardStore } from '@/store/wizardStore';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { useAuthStore } from '@/store/authStore';
import { useUserStore } from '@/store/userStore';
import { fetchJiraMyself, fetchJiraProfileAvatarBlobUrl } from '@/api/jiraUser';
import { hydrateJiraCloudIdFromUrl } from '@/api/jiraBrowse';
import type { Project } from '@shared/schema';
import SettingsPage from '@/pages/SettingsPage';
import { upsertProjectRegistry } from '@/lib/projectRegistry';
import { fetchHealth } from '@/api/health';
import { clearJiraGateSkipped, isJiraGateSkipped } from '@/lib/jiraGate';

/** Derive NavRoute + params from the current URL path */
function useCurrentRoute(): { route: NavRoute; projectId?: string } {
  const [location] = useLocation();

  if (location.startsWith('/workflow/')) {
    const projectId = location.replace('/workflow/', '').split('/')[0] || undefined;
    return { route: 'execute-workflow', projectId };
  }
  if (location === '/workflow') return { route: 'execute-workflow' };
  if (location === '/projects') return { route: 'projects' };
  if (location === '/settings' || location === '/settings/user' || location === '/settings/auth') {
    return { route: 'settings' };
  }
  return { route: 'dashboard' };
}

/** Map NavRoute → URL path */
function routeToPath(route: NavRoute, projectId?: string): string {
  switch (route) {
    case 'dashboard': return '/';
    case 'projects': return '/projects';
    case 'execute-workflow': return projectId ? `/workflow/${projectId}` : '/workflow';
    case 'settings':
      return '/settings';
    default:
      return '/';
  }
}

function resumeStepForProject(p: Project): number {
  // currentStep is always saved correctly by the server after each pipeline step.
  // The list payload has null arrays so we rely on pipelineStatus as a fallback
  // in case older projects were saved before the currentStep fixes.
  const server = Math.max(1, Math.min(9, Math.round(Number(p.currentStep) || 1)));
  let floor = 1;
  const jiraSynced =
    (p as any).jiraPayload?.syncStatus === 'synced' ||
    p.pipelineStatus === 'jira_pushed' ||
    p.pipelineStatus === 'jira_synced';
  // pipelineStatus-based floor (works even when array fields are null in list payload)
  if (jiraSynced) floor = 9;
  else if (p.pipelineStatus === 'tested') floor = 7;
  else if (p.pipelineStatus === 'stories_generated') floor = 6;
  else if (p.pipelineStatus === 'decomposed') floor = 4;
  else if (p.pipelineStatus === 'prd_analyzed') floor = 3;
  // Also honour array lengths for any hydrated payload (e.g. direct getProject calls)
  else if ((p.testCases?.length ?? 0) > 0) floor = 7;
  else if ((p.stories?.length ?? 0) > 0) floor = 6;
  else if ((p.epics?.length ?? 0) > 0) floor = 4;
  else if ((p.prdSections?.length ?? 0) > 0) floor = 3;
  return Math.max(server, floor);
}

export function RootLayout() {
  const [location, navigate] = useLocation();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const hasHydrated = useAuthStore((s) => s.hasHydrated);
  const jiraAccessToken = useOrchestrationStore((s) => s.jiraAccessToken);
  const { route: currentRoute, projectId: urlProjectId } = useCurrentRoute();
  const [backendWarn, setBackendWarn] = useState(false);
  const generateStatus = useOrchestrationStore((s) => s.generateStatus);
  const shellNavLocked = currentRoute === 'execute-workflow' && generateStatus?.type === 'loading';

  useEffect(() => {
    useOrchestrationStore.getState().hydrateJiraTokenFromUrl();
    hydrateJiraCloudIdFromUrl();
    useOrchestrationStore.getState().stripTokenFromUrl();
  }, []);

  /** After OAuth redirect the user store resets; reload Jira display name + avatar (BFF proxy + blob URL). */
  useEffect(() => {
    if (!hasHydrated || !isAuthenticated || !jiraAccessToken) return;
    let cancelled = false;
    (async () => {
      try {
        const me = await fetchJiraMyself(jiraAccessToken);
        if (cancelled) return;
        useUserStore.getState().applyJiraMyself(me);
        const blobUrl = await fetchJiraProfileAvatarBlobUrl(jiraAccessToken);
        if (cancelled) {
          if (blobUrl?.startsWith('blob:')) URL.revokeObjectURL(blobUrl);
          return;
        }
        useUserStore.getState().setProfileImageSrc(blobUrl);
      } catch {
        /* keep name from applyLoginEmail on password login, or empty */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hasHydrated, isAuthenticated, jiraAccessToken]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      if (!useAuthStore.getState().hasHydrated) {
        useAuthStore.getState().setHasHydrated(true);
      }
    }, 2500);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!hasHydrated || !isAuthenticated) return;
    if (location === '/forgot-password') navigate('/');
  }, [hasHydrated, isAuthenticated, location, navigate]);

  /** Retest page removed from nav; send old bookmarks to home. */
  useEffect(() => {
    if (!hasHydrated || !isAuthenticated) return;
    if (location === '/defect-retesting') navigate('/', { replace: true });
  }, [hasHydrated, isAuthenticated, location, navigate]);

  /** Send users without a Jira OAuth token to the connect screen (unless they skipped this session). */
  useEffect(() => {
    if (!hasHydrated || !isAuthenticated) return;
    if (location === '/connect-jira') return;
    const token = useOrchestrationStore.getState().jiraAccessToken;
    if (token || isJiraGateSkipped()) return;
    navigate('/connect-jira', { replace: true });
  }, [hasHydrated, isAuthenticated, location, navigate]);

  useEffect(() => {
    if (!hasHydrated || !isAuthenticated) return;
    let cancelled = false;
    (async () => {
      const h = await fetchHealth();
      if (!cancelled && !h.ok) setBackendWarn(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [hasHydrated, isAuthenticated]);

  if (!hasHydrated) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#0b0b0d]">
        <Loader2 className="h-10 w-10 animate-spin text-[#d4a574]" aria-label="Loading" />
      </div>
    );
  }

  if (!isAuthenticated) {
    if (location === '/forgot-password') {
      return <ForgotPasswordPage />;
    }
    return <LoginPage />;
  }

  if (location === '/connect-jira') {
    return <ConnectJiraPage />;
  }

  const handleNavigate = (route: NavRoute) => {
    if (shellNavLocked) return;
    if (route === 'execute-workflow') {
      // Sidebar "Execute Workflow" click: resume existing project if any
      const pid = useWizardStore.getState().projectId;
      navigate(pid ? `/workflow/${pid}` : '/workflow');
    } else {
      navigate(routeToPath(route));
    }
  };

  /** Explicitly start a brand-new project — new workspace session + registry entry */
  const startNewProject = () => {
    useWizardStore.getState().resetWizard();
    useOrchestrationStore.getState().ensureNewSession();
    const sessionId = useOrchestrationStore.getState().sessionId;
    upsertProjectRegistry({
      sessionId,
      name: 'New QA workspace',
      qaLead: '',
      pipelineStatus: 'prd_analyzed',
      currentStep: 1,
    });
    useOrchestrationStore.getState().resetRun();
    navigate(`/workflow/${encodeURIComponent(sessionId)}`);
  };

  const openProjectInWorkflow = (project: Project) => {
    const jiraKey = (project.jiraProjectKey || '').trim();
    const sessionWorkspace = project.workspaceSessionId || null;

    if (jiraKey && !sessionWorkspace) {
      const sessionId = useOrchestrationStore.getState().sessionId;
      useWizardStore.getState().resumeExistingProject(sessionId, 1);
      useWizardStore.getState().updateExecutionSetup({
        projectId: jiraKey,
        feature: '',
        sprint: '',
      });
      useWizardStore.getState().updateProjectSetup({
        name: (project.name || jiraKey).trim(),
        domain: project.domain || '',
        platform: project.platform || '',
        description: project.description || '',
      });
      navigate(`/workflow/${encodeURIComponent(sessionId)}`);
      return;
    }

    if (!sessionWorkspace) {
      useWizardStore.getState().resetWizard();
      useOrchestrationStore.getState().ensureNewSession();
      navigate('/workflow');
      return;
    }
    const step = resumeStepForProject(project);
    useOrchestrationStore.getState().setSessionId(sessionWorkspace);
    useWizardStore.getState().updateProjectSetup({
      name: project.name || '',
      domain: project.domain || '',
      platform: project.platform || '',
      description: project.description || '',
    });
    useWizardStore.getState().resumeExistingProject(sessionWorkspace, step);
    navigate(`/workflow/${encodeURIComponent(sessionWorkspace)}`);
  };

  const logout = () => {
    clearJiraGateSkipped();
    useAuthStore.getState().logout();
    navigate('/');
  };

  return (
    <div className="flex h-screen w-screen min-w-0 overflow-hidden bg-background text-foreground">
      <MainSidebar
        currentRoute={currentRoute}
        onNavigate={handleNavigate}
        onLogout={logout}
        navLocked={shellNavLocked}
      />
      <main className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden relative">
        {backendWarn ? (
          <div
            className="sticky top-0 z-10 border-b border-amber-500/35 bg-amber-950/40 px-4 py-2 text-center text-sm text-amber-100"
            role="status"
          >
            QA Agent backend is not reachable at <code className="text-xs">/health</code>. Start the BFF or check the
            Vite proxy / <code className="text-xs">VITE_API_BASE</code>.
          </div>
        ) : null}
        {currentRoute === 'dashboard' && <Dashboard onQuickNew={startNewProject} />}
        {currentRoute === 'projects' && (
          <ProjectsPage
            onStartNew={startNewProject}
            onOpenProject={openProjectInWorkflow}
          />
        )}
        {currentRoute === 'execute-workflow' && (
          <ExecuteWorkflowView urlProjectId={urlProjectId} onQuickNew={startNewProject} />
        )}
        {currentRoute === 'settings' && <SettingsPage onQuickNew={startNewProject} />}
      </main>
    </div>
  );
}
