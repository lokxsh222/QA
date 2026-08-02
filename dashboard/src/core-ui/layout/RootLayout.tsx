import React from 'react';
import { useLocation } from 'wouter';
import { MainSidebar, type NavRoute } from './MainSidebar';
import { HoverAction } from '@/core-ui/components/molecules/HoverAction';
import { ThemeToggle } from '@/core-ui/components/molecules/ThemeToggle';
import DashboardPageWrapper from '@/core-ui/pages/DashboardPageWrapper/DashboardPageWrapper';
import ProjectsPageWrapper from '@/core-ui/pages/ProjectsPageWrapper';
import ScopeCreepStartPageWrapper from '@/core-ui/pages/ScopeCreepStartPageWrapper';
import type { JiraTargetSelection } from '@/core-ui/interface/jiraTarget';
import { ExecuteWorkflowView } from '@/core-ui/components/templates/ExecuteWorkflowView';
import { ScopeCreepWorkflowView } from '@/core-ui/components/templates/ScopeCreepWorkflowView';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { useAuthStore } from '@/core-api/redux/authStore';
import type { Project } from '@shared/schema';
import { UserSettingsPage } from '@/core-ui/pages/UserSettingsPageWrapper';
import { AuthSettingsPage } from '@/core-ui/pages/AuthSettingsPageWrapper';
import { deriveResumeFloor, deriveScopeCreepHighestCompletedStep, deriveScopeCreepResumeStep, normalizeWizardResumeStep } from '@/core-ui/utils/wizardStepUtils';
import { applyScopeCreepWizardSetup, syncScopeCreepProcessedDocsOnResume } from '@/core-ui/utils/scopeCreepWizardSync';
import { stripAttachmentMetadataFromDescription } from '@/core-ui/utils/projectDescriptionUtils';
import { isScopeCreepWorkflowPath } from '@/core-ui/routes';
import USQAWorkflowPageWrapper from '@/core-ui/pages/USQAWorkflowPageWrapper';
import { SessionIdentityBanner } from '@/core-ui/layout/SessionIdentityBanner';
import { apiFetchInit } from '@/core-api/api/axiosInstance';

/** Derive NavRoute + params from the current URL path */
function useCurrentRoute(): {
  route: NavRoute | 'scope-creep-start';
  projectId?: string;
} {
  const [location] = useLocation();

  if (location.startsWith('/scope-creep-workflow/')) {
    const projectId = location.replace('/scope-creep-workflow/', '').split('/')[0] || undefined;
    return { route: 'scope-creep-workflow', projectId };
  }
  if (location.startsWith('/workflow/')) {
    const projectId = location.replace('/workflow/', '').split('/')[0] || undefined;
    return { route: 'execute-workflow', projectId };
  }
  if (location.startsWith('/scope-creep/')) {
    // /scope-creep/:projectId/start
    const projectId = location.split('/')[2];
    return { route: 'scope-creep-start', projectId };
  }
  if (location === '/workflow') return { route: 'execute-workflow' };
  if (location === '/projects') return { route: 'projects' };
  if (location === '/settings/user') return { route: 'user-settings' };
  if (location === '/settings/auth') return { route: 'auth-settings' };
  if (location === '/us-quality-assessment') return { route: 'us-quality-assessment' };
  return { route: 'dashboard' };
}

/** Map NavRoute → URL path */
function routeToPath(route: NavRoute, projectId?: string): string {
  switch (route) {
    case 'dashboard': return '/';
    case 'projects': return '/projects';
    case 'execute-workflow': return projectId ? `/workflow/${projectId}` : '/workflow';
    case 'scope-creep-workflow': return projectId ? `/scope-creep-workflow/${projectId}` : '/projects';
    case 'us-quality-assessment': return '/us-quality-assessment';
    case 'user-settings': return '/settings/user';
    case 'auth-settings': return '/settings/auth';
    default: return '/';
  }
}

function resumeStepForProject(p: Project): number {
  if (p.isScopeCreepSession) {
    return deriveScopeCreepResumeStep({
      pipelineStatus: p.pipelineStatus,
      currentStep: p.currentStep,
    });
  }
  const raw = Number(p.currentStep);
  const server = normalizeWizardResumeStep(Number.isFinite(raw) ? raw : p.currentStep ?? 1);
  const floor = deriveResumeFloor({
    pipelineStatus: p.pipelineStatus,
    stories: p.stories,
    epics: p.epics,
    prdSections: p.prdSections,
    jiraPayload: p.jiraPayload as { syncStatus?: string } | null | undefined,
  });
  return Math.max(server, floor);
}

export function RootLayout() {
  const [location, navigate] = useLocation();
  const { route: currentRoute, projectId: urlProjectId } = useCurrentRoute();

  const showHoverAction = currentRoute === 'dashboard' || currentRoute === 'projects';

  const handleNavigate = (route: NavRoute) => {
    if (route === 'execute-workflow') {
      const pid = useWizardStore.getState().projectId;
      if (!pid) {
        navigate('/workflow');
        return;
      }
      fetch(`/api/projects/${pid}`, apiFetchInit())
        .then((r) => (r.ok ? r.json() : null))
        .then((project: Project | null) => {
          // Scope creep sessions use the Scope Creep route — open a fresh Execute Workflow.
          if (project?.isScopeCreepSession) {
            useWizardStore.getState().resetWizard();
            useOrchestrationStore.getState().resetRun();
            navigate('/workflow');
            return;
          }
          navigate(`/workflow/${pid}`);
        })
        .catch(() => navigate('/workflow'));
    } else if (route === 'scope-creep-workflow') {
      // Already on any scope creep screen — never bounce away during setup or workflow.
      if (isScopeCreepWorkflowPath(location)) {
        return;
      }
      const pid = useWizardStore.getState().projectId;
      if (!pid) {
        if (location !== '/projects') navigate('/projects');
        return;
      }
      fetch(`/api/projects/${pid}`, apiFetchInit())
        .then((r) => (r.ok ? r.json() : null))
        .then((project: Project | null) => {
          if (project?.isScopeCreepSession) {
            navigate(`/scope-creep-workflow/${pid}`);
          } else if (location !== '/projects') {
            navigate('/projects');
          }
        })
        .catch(() => {
          if (useWizardStore.getState().projectId === pid) {
            navigate(`/scope-creep-workflow/${pid}`);
            return;
          }
          if (location !== '/projects') navigate('/projects');
        });
    } else {
      navigate(routeToPath(route));
    }
  };

  /** Explicitly start a brand-new project — clears any in-progress session */
  const startNewProject = (jiraTarget?: JiraTargetSelection) => {
    useWizardStore.getState().resetWizard();
    useOrchestrationStore.getState().resetRun();
    if (jiraTarget?.jiraProjectKey && jiraTarget.jiraSiteUrl) {
      useWizardStore.getState().updateProjectSetup({
        name: jiraTarget.jiraProjectName?.trim() || jiraTarget.jiraProjectKey,
        jiraProjectKey: jiraTarget.jiraProjectKey.trim().toUpperCase(),
        jiraSiteUrl: jiraTarget.jiraSiteUrl.trim().replace(/\/$/, ''),
        jiraProjectName: jiraTarget.jiraProjectName ?? '',
      });
    }
    navigate('/workflow');
  };

  const openProjectInWorkflow = async (project: Project) => {
    // Demo projects: Always land on Step 2 (Ingestion) but show all completed data
    const isDemo = (project as any).isDemo === true;
    const demoSessionId = (project as any).demoSessionId || null;
    
    // Calculate natural step to preserve data access
    const naturalStep = resumeStepForProject(project);
    // Demo projects always open at Step 2, regular projects at their natural step
    const step = isDemo ? 2 : naturalStep;

    if (project.isScopeCreepSession) {
      const [fullRes, ctxRes] = await Promise.all([
        fetch(`/api/projects/${project.id}`, apiFetchInit()),
        fetch(`/api/projects/${project.id}/scope-creep-context`, apiFetchInit()),
      ]);
      const sessionProject: Project = fullRes.ok ? await fullRes.json() : project;
      const ctx = ctxRes.ok ? await ctxRes.json().catch(() => null) : null;

      const wizardSetup = applyScopeCreepWizardSetup(sessionProject, ctx?.originalProjectName);
      const highestCompleted = deriveScopeCreepHighestCompletedStep(sessionProject);
      useWizardStore.getState().resumeScopeCreepSession(
        sessionProject.id,
        step,
        (sessionProject.attachments ?? []) as import('@/core-api/redux/wizardStore').Attachment[],
        { ...wizardSetup, uploadedContent: '' },
        highestCompleted,
      );
      syncScopeCreepProcessedDocsOnResume(sessionProject, ctx?.baseline);
      navigate(`/scope-creep-workflow/${sessionProject.id}`);
      return;
    }

    useWizardStore.getState().updateProjectSetup({
      name: project.name || '',
      domain: project.domain || '',
      platform: project.platform || '',
      description: stripAttachmentMetadataFromDescription(project.description),
      jiraProjectKey: project.jiraProjectKey?.trim().toUpperCase() ?? '',
      jiraSiteUrl: project.jiraSiteUrl?.trim().replace(/\/$/, '') ?? '',
      jiraProjectName: '',
    });
    // Pass naturalStep for demo projects to preserve data access
    useWizardStore.getState().resumeExistingProject(project.id, step, isDemo, demoSessionId, isDemo ? naturalStep : undefined);
    
    navigate(`/workflow/${project.id}`);
  };

  const logout = () => {
    useAuthStore.getState().logout();
    navigate('/');
  };

  return (
    <div className="flex h-screen w-screen min-w-0 overflow-hidden bg-background text-foreground">
      <MainSidebar
        currentRoute={
          currentRoute === 'scope-creep-start' || currentRoute === 'scope-creep-workflow'
            ? 'scope-creep-workflow'
            : currentRoute
        }
        onNavigate={handleNavigate}
        onLogout={logout}
      />
      <main className="flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden relative">
        <SessionIdentityBanner
          endContent={
            <>
              <ThemeToggle />
              {showHoverAction && <HoverAction onClick={startNewProject} />}
            </>
          }
        />
        {currentRoute === 'dashboard' && (
          <div className="flex-1 overflow-y-auto overflow-x-hidden">
            <DashboardPageWrapper />
          </div>
        )}
        {currentRoute === 'projects' && (
          <div className="flex-1 overflow-y-auto overflow-x-hidden">
            <ProjectsPageWrapper
              onStartNew={startNewProject}
              onOpenProject={openProjectInWorkflow}
            />
          </div>
        )}
        {currentRoute === 'scope-creep-start' && urlProjectId && (
          <div className="flex-1 overflow-y-auto overflow-x-hidden">
            <ScopeCreepStartPageWrapper projectId={urlProjectId} />
          </div>
        )}
        {currentRoute === 'scope-creep-workflow' && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <ScopeCreepWorkflowView urlProjectId={urlProjectId} />
          </div>
        )}
        {currentRoute === 'execute-workflow' && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <ExecuteWorkflowView urlProjectId={urlProjectId} />
          </div>
        )}
        {currentRoute === 'us-quality-assessment' && (
          <div className="flex-1 overflow-y-auto overflow-x-hidden p-6 max-w-5xl mx-auto w-full">
            <USQAWorkflowPageWrapper />
          </div>
        )}
        {currentRoute === 'user-settings' && (
          <div className="flex-1 overflow-y-auto overflow-x-hidden">
            <UserSettingsPage />
          </div>
        )}
        {currentRoute === 'auth-settings' && (
          <div className="flex-1 overflow-y-auto overflow-x-hidden">
            <AuthSettingsPage />
          </div>
        )}
      </main>
    </div>
  );
}
