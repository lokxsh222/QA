import React, { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import UploadContentModal from '@/core-ui/components/organisms/UploadContentModal';
import AddRepoLinksModal from '@/core-ui/components/organisms/AddRepoLinksModal';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import type { Attachment } from '@/core-api/redux/wizardStore';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { useProject } from '@/core-ui/hooks/useProject';
import { useScopeCreepContext } from '@/core-ui/hooks/useScopeCreepContext';
import { useWorkflowStepBusy } from '@/core-ui/hooks/useWorkflowStepBusy';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Input } from '@/core-ui/components/atoms/ui/input';
import { Label } from '@/core-ui/components/atoms/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/core-ui/components/atoms/ui/select';
import { DOMAIN_OPTIONS, PLATFORM_OPTIONS } from '@/core-ui/constants/domainPlatformOptions';
import {
  stripAttachmentMetadataFromDescription,
  userDescriptionInputValue,
} from '@/core-ui/utils/projectDescriptionUtils';
import { isScopeCreepWorkflowPath, workflowPathForProject } from '@/core-ui/routes';
import { IncrementalBadge } from '@/core-ui/components/molecules/scope-creep/IncrementalBadge';
import { BaselineBadge } from '@/core-ui/components/molecules/scope-creep/BaselineBadge';
import { isBaselineAttachment } from '@/core-ui/utils/scopeCreepUtils';
import { buildScopeCreepWizardSetup } from '@/core-ui/utils/scopeCreepWizardSync';
import { Textarea } from '@/core-ui/components/atoms/ui/textarea';
import { Switch } from '@/core-ui/components/atoms/ui/switch';
import { Card, CardContent, CardHeader, CardTitle } from '@/core-ui/components/atoms/ui/card';
import { Upload, Rocket, FileText, Link as LinkIcon, Image as ImageIcon, X, RefreshCw, ArrowRight, AlertCircle } from 'lucide-react';
import type { Project } from '@shared/schema';
import { useAuthStore } from '@/core-api/redux/authStore';
import JiraProjectNameField from '@/core-ui/components/molecules/JiraProjectNameField';
import { isJiraTargetComplete } from '@/core-ui/interface/jiraTarget';
import { apiFetchInit, parseApiJson } from '@/core-api/api/axiosInstance';
import { parseRepoUrl, resolveRepoBranch } from '@shared/repoUrl';
import { normalizeProjectRepos, repoDisplayLabel } from '@shared/repoConfig';
import type { ProjectRepoConfig } from '@shared/schema';

export default function Step1_ProjectSetup() {
  const [location, navigate] = useLocation();
  const queryClient = useQueryClient();
  const storeProjectId = useWizardStore((s) => s.projectId);
  const isDemoProject = useWizardStore((s) => s.isDemo);
  const { projectSetup, updateProjectSetup, setStep, toggles, toggleSetting, attachments, setAttachments, processedDocNames, markAsProcessed } = useWizardStore();
  const { project, createProject, updateProject, runPipeline } = useProject();
  const { isScopeCreepMode, baselineSets, originalProjectName } = useScopeCreepContext();
  const onScopeCreepRoute = isScopeCreepWorkflowPath(location);
  
  const coreFieldsLocked =
    isDemoProject || (onScopeCreepRoute && (isScopeCreepMode || Boolean(project?.isScopeCreepSession)));
  const scopeCreepSession =
    onScopeCreepRoute && (isScopeCreepMode || Boolean(project?.isScopeCreepSession));

  const parsedRepo = useMemo(() => parseRepoUrl(projectSetup.repoUrl), [projectSetup.repoUrl]);
  const configuredRepos = useMemo(
    () =>
      projectSetup.repos?.length
        ? projectSetup.repos
        : normalizeProjectRepos({
            repos: projectSetup.repos,
            repoUrl: projectSetup.repoUrl,
            repoBranch: projectSetup.repoBranch,
          }),
    [projectSetup.repos, projectSetup.repoUrl, projectSetup.repoBranch],
  );
  const [repoModalOpen, setRepoModalOpen] = useState(false);
  const [repoBranches, setRepoBranches] = useState<string[]>([]);
  const [repoBranchesLoading, setRepoBranchesLoading] = useState(false);
  const [repoBranchesError, setRepoBranchesError] = useState<string | null>(null);

  useEffect(() => {
    if (!toggles.codeAwareWorkflow) return;
    if (configuredRepos.length > 0) {
      setRepoBranches([]);
      setRepoBranchesError(null);
      return;
    }
    if (parsedRepo.branch) {
      if (projectSetup.repoBranch !== parsedRepo.branch) {
        updateProjectSetup({ repoBranch: parsedRepo.branch });
      }
      setRepoBranches([]);
      setRepoBranchesError(null);
      return;
    }
    if (!parsedRepo.provider || !parsedRepo.baseUrl) {
      setRepoBranches([]);
      setRepoBranchesError(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setRepoBranchesLoading(true);
      setRepoBranchesError(null);
      try {
        const res = await fetch(
          `/api/repo/branches?repoUrl=${encodeURIComponent(parsedRepo.baseUrl)}`,
          apiFetchInit(),
        );
        const data = await parseApiJson<{ branches?: string[]; default_branch?: string; message?: string }>(res);
        if (!res.ok) {
          throw new Error(data.message || 'Failed to load branches');
        }
        if (cancelled) return;
        const branches = Array.isArray(data.branches) ? data.branches : [];
        setRepoBranches(branches);
        const defaultBranch = data.default_branch?.trim();
        if (defaultBranch && !projectSetup.repoBranch?.trim()) {
          updateProjectSetup({ repoBranch: defaultBranch });
        }
      } catch (e: unknown) {
        if (!cancelled) {
          setRepoBranches([]);
          setRepoBranchesError(e instanceof Error ? e.message : 'Failed to load branches');
        }
      } finally {
        if (!cancelled) setRepoBranchesLoading(false);
      }
    }, 400);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    toggles.codeAwareWorkflow,
    parsedRepo.baseUrl,
    parsedRepo.branch,
    parsedRepo.provider,
    projectSetup.repoBranch,
    updateProjectSetup,
  ]);

  const effectiveSetup = useMemo(() => {
    if (scopeCreepSession && project) {
      const baseline = buildScopeCreepWizardSetup(project, originalProjectName);
      const setupDescription = stripAttachmentMetadataFromDescription(projectSetup.description);
      return {
        name: baseline.name,
        domain: baseline.domain,
        platform: baseline.platform,
        description: setupDescription || baseline.description,
      };
    }
    return projectSetup;
  }, [scopeCreepSession, project, originalProjectName, projectSetup]);

  const [isProcessing, setIsProcessing] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [ingestProgress, setIngestProgress] = useState<string | null>(null);

  const authProvider = useAuthStore((s) => s.authProvider);
  const jiraConnected = useAuthStore((s) => s.jiraConnected);
  const showJiraAuth = authProvider === 'jira' || jiraConnected;

  useWorkflowStepBusy(isProcessing || createProject.isPending || updateProject.isPending);

  // Scope creep session setup: keep DAG idle on step 1 until Step 2 ingestion starts.
  useEffect(() => {
    if (!coreFieldsLocked) return;
    const wizard = useWizardStore.getState();
    if (wizard.workflowCurrentStepBusy || wizard.currentStep > 1) return;
    useOrchestrationStore.getState().resetRun();
  }, [coreFieldsLocked, project?.id]);

  const beginOrchestrationRun = () => {
    const store = useOrchestrationStore.getState();
    const runId = Math.random().toString(36).substring(2, 9);
    store.resetRun();
    store.startRun(runId);
    if (toggles.codeAwareWorkflow && configuredRepos.length > 0) {
      store.addEvent({
        runId,
        type: 'AGENT_STARTED',
        agentId: 'codereader',
        timestamp: new Date().toISOString(),
        message: 'Loading repository trees...',
      });
      return runId;
    }
    store.addEvent({
      runId,
      type: 'RUN_STARTED',
      timestamp: new Date().toISOString(),
      message: scopeCreepSession
        ? 'Scope creep session updated. Initializing pipeline...'
        : 'Project created. Initializing pipeline...',
    });
    return runId;
  };

  const advanceToIngestion = (activeProjectId: string | null) => {
    useWizardStore.setState({ skipInitialWizardReset: true });
    setStep(2);
    if (activeProjectId) {
      const targetPath = workflowPathForProject(activeProjectId, scopeCreepSession);
      if (location !== targetPath) {
        navigate(targetPath, { replace: true });
      }
    }
  };

  const snapshotNewlyProcessedDocs = () => {
    const newlyProcessed = currentDocNames.filter(
      (name) => !isBaselineAttachment(name, baselineSets.attachments),
    );
    if (newlyProcessed.length) {
      const merged = [...new Set([...useWizardStore.getState().processedDocNames, ...newlyProcessed])];
      markAsProcessed(merged);
    }
  };

  // --- State derivation --------------------------------------------------
  // Project has been created at least once (wizard store id covers slow project query on resume)
  const effectiveProjectId = project?.id ?? storeProjectId ?? null;
  const projectExists = !!effectiveProjectId;

  // Doc names currently in the upload list
  const currentDocNames = attachments.filter(a => a.type === 'doc').map(a => a.name);

  // A doc is "already processed" only if its exact name appears in the last
  // successful processing snapshot AND no new unprocessed docs are present.
  const hasNewUnprocessedDoc = currentDocNames.some(name => !processedDocNames.includes(name));

  // Required form fields filled (description = user text only, not attachment metadata blocks)
  const userDescription = stripAttachmentMetadataFromDescription(effectiveSetup.description);
  const jiraTargetReady =
    scopeCreepSession ||
    !showJiraAuth ||
    isJiraTargetComplete(projectSetup) ||
    Boolean(project?.jiraProjectKey?.trim() && project?.jiraSiteUrl?.trim());
  const coreFieldsReady = Boolean(
    effectiveSetup.name.trim() && effectiveSetup.domain && effectiveSetup.platform,
  );
  // Scope creep: new requirement docs are the input — description text is optional on re-process.
  const descriptionReady =
    Boolean(userDescription.trim()) ||
    (scopeCreepSession && hasNewUnprocessedDoc) ||
    (toggles.codeAwareWorkflow && configuredRepos.length > 0);
  const formReady = coreFieldsReady && descriptionReady && jiraTargetReady;
  const codeRepoReady = !toggles.codeAwareWorkflow || configuredRepos.length > 0;
  const canStart = !isProcessing && formReady && codeRepoReady;

  const startBlockedReason = (() => {
    if (isProcessing) return null;
    if (!effectiveSetup.name.trim()) return 'Enter a project name.';
    if (!effectiveSetup.domain) return 'Select a domain.';
    if (!effectiveSetup.platform) return 'Select a platform.';
    if (!descriptionReady) {
      return toggles.codeAwareWorkflow
        ? 'Enter a description or add at least one repository link.'
        : 'Enter a project description.';
    }
    if (!jiraTargetReady) return 'Select a Jira site and project name.';
    if (!codeRepoReady) return 'Add at least one repository link for code-aware workflow.';
    return null;
  })();

  const startButtonLabel = projectExists
    ? hasNewUnprocessedDoc
      ? 'Re-process with New Documents'
      : 'Continue to Ingestion'
    : 'Start Processing';

  const handleSaveRepos = (repos: ProjectRepoConfig[]) => {
    const primary = repos[0];
    updateProjectSetup({
      repos,
      repoUrl: primary?.url ?? '',
      repoBranch: primary?.branch ?? '',
    });
  };

  const buildCodeAwareConfig = () => {
    if (!toggles.codeAwareWorkflow || configuredRepos.length === 0) return {};
    const repos = configuredRepos.map((r) => ({
      id: r.id,
      url: r.url.trim(),
      ...(resolveRepoBranch(r.url.trim(), r.branch)
        ? { branch: resolveRepoBranch(r.url.trim(), r.branch) }
        : {}),
      ...(r.label ? { label: r.label } : {}),
    }));
    const primary = repos[0];
    return {
      repos,
      repoUrl: primary.url,
      ...(primary.branch ? { repoBranch: primary.branch } : {}),
    };
  };
  const isBaselineAttachmentItem = (name: string) =>
    isScopeCreepMode && isBaselineAttachment(name, baselineSets.attachments);

  const renderAttachmentRow = (a: Attachment, globalIdx: number) => {
    const isBaseline = isBaselineAttachmentItem(a.name);
    return (
      <li
        key={`${a.name}-${globalIdx}`}
        className={`flex items-center gap-2 text-sm min-w-0 overflow-hidden border rounded p-1.5 ${
          isScopeCreepMode && !isBaseline ? 'border-green-500/30 bg-green-500/5' : ''
        }`}
      >
        {a.type === 'doc' && <FileText className="w-4 h-4 text-[#E8B867] shrink-0" />}
        {a.type === 'screenshot' && <ImageIcon className="w-4 h-4 text-green-400 shrink-0" />}
        {a.type === 'link' && <LinkIcon className="w-4 h-4 text-purple-400 shrink-0" />}
        {a.type === 'link' ? (
          <a
            href={a.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-w-0 block truncate hover:underline text-[#E8B867]"
            title={a.name}
          >
            {a.name}
          </a>
        ) : (
          <span className="truncate flex-1 min-w-0" title={a.name}>
            {a.name}
          </span>
        )}
        {isScopeCreepMode && (isBaseline ? <BaselineBadge /> : <IncrementalBadge />)}
        {(!isScopeCreepMode || !isBaseline) && (
          <Button
            size="icon"
            variant="ghost"
            className="h-6 w-6 ml-auto shrink-0"
            onClick={() => setAttachments(attachments.filter((_, idx) => idx !== globalIdx))}
          >
            <X className="w-3 h-3" />
          </Button>
        )}
      </li>
    );
  };

  useEffect(() => {
    if (project?.attachments && Array.isArray(project.attachments)) {
      const server = project.attachments as Attachment[];
      const prev = useWizardStore.getState().attachments;
      if (!prev.length) {
        setAttachments(server);
        return;
      }
      const mergedFromServer = server.map((s) => {
        const p = prev.find((x: Attachment) => x.name === s.name && x.type === s.type);
        const sl = s.content?.length ?? 0;
        const pl = p?.content?.length ?? 0;
        if (p && pl > sl) return { ...s, content: p.content };
        return s;
      });
      // Keep new in-memory uploads not yet persisted on the server (scope creep incremental docs).
      const localOnly = prev.filter(
        (p) => !server.some((s) => s.name === p.name && s.type === p.type),
      );
      setAttachments([...mergedFromServer, ...localOnly]);
    }
  }, [project?.id, project?.attachments, setAttachments]);

  // Pre-warm agents as soon as user adds attachments (fire-and-forget)
  useEffect(() => {
    if (attachments.length > 0) {
      fetch('/api/agents/warmup', { method: 'POST' }).catch(() => {});
    }
  }, [attachments.length]);

  const handleStart = async () => {
    // Demo projects: just move to Step 2 (Ingestion)
    if (isDemoProject) {
      setStep(2);
      return;
    }

    setIsProcessing(true);
    setSubmitError(null);
    setIngestProgress(null);

    // Estimate payload size to prevent silent 413 errors
    const estimatedBytes = attachments.reduce((sum, a) => {
      return sum + (a.content?.length || 0) + (a.name?.length || 0) + (a.url?.length || 0);
    }, effectiveSetup.description.length + effectiveSetup.name.length);
    const MAX_PAYLOAD_MB = 90; // server limit is 100MB; leave headroom
    if (estimatedBytes > MAX_PAYLOAD_MB * 1024 * 1024) {
      setSubmitError(`Total upload size (~${Math.round(estimatedBytes / 1024 / 1024)}MB) exceeds the ${MAX_PAYLOAD_MB}MB limit. Please reduce the number or size of attachments.`);
      setIsProcessing(false);
      return;
    }

    try {
      // Description = user's typed description + light attachment context (names/URLs only).
      // Raw doc content is NOT included — it goes through /extract for LLM summarization.
      const screenshotContext = attachments
        .filter(a => a.type === 'screenshot')
        .map(a => a.name)
        .filter(Boolean);
      const linkContext = attachments
        .filter(a => a.type === 'link' && a.url)
        .map(a => a.url!)
        .filter(Boolean);
      const docNames = attachments
        .filter(a => a.type === 'doc')
        .map(a => a.name)
        .filter(Boolean);

      const attachmentContextBlocks = [
        docNames.length ? `Uploaded Documents:\n${docNames.map(name => `- ${name}`).join('\n')}` : '',
        screenshotContext.length ? `Screenshots:\n${screenshotContext.map(name => `- ${name}`).join('\n')}` : '',
        linkContext.length ? `Reference Links:\n${linkContext.map(url => `- ${url}`).join('\n')}` : '',
      ].filter(Boolean);

      const coreFields = scopeCreepSession && project
        ? buildScopeCreepWizardSetup(project, originalProjectName)
        : {
            name: projectSetup.name,
            domain: projectSetup.domain,
            platform: projectSetup.platform,
            description: userDescription,
          };

      const fallbackDescription = `Project: ${coreFields.name || 'Untitled Project'}\nDomain: ${coreFields.domain || 'General'}\nPlatform: ${coreFields.platform || 'General'}`;
      const combined = [userDescription, ...attachmentContextBlocks].filter(Boolean).join('\n\n');
      const projectPayload = {
        name: coreFields.name,
        domain: coreFields.domain,
        platform: coreFields.platform,
        description: combined || userDescription || fallbackDescription,
        ...(projectSetup.jiraProjectKey?.trim()
          ? { jiraProjectKey: projectSetup.jiraProjectKey.trim().toUpperCase() }
          : {}),
        ...(projectSetup.jiraSiteUrl?.trim()
          ? { jiraSiteUrl: projectSetup.jiraSiteUrl.trim().replace(/\/$/, '') }
          : {}),
        // Strip base64 content — only store metadata (name, type, size, url) in DB.
        // The full file content is sent fresh from in-memory wizard store during analyze-prd,
        // keeping this payload small and avoiding Azure Container Apps ingress limits.
        attachments: attachments.map(({ content: _c, ...meta }) => meta),
        config: {
          grounded: toggles.grounded,
          feStoriesOnly: toggles.feStoriesOnly,
          autoGenerateAssets: toggles.autoGenerateAssets,
          generateUiPrompt: toggles.generateUiPrompt,
          codeAwareWorkflow: toggles.codeAwareWorkflow,
          ...buildCodeAwareConfig(),
        },
      };

      // Scope creep re-run: navigate to ingestion; Step 2 starts the DAG when analyze-prd runs.
      // Step 2 analyze-prd reads attachment bytes from the wizard store, so it must not block on DB.
      if (projectExists && scopeCreepSession && effectiveProjectId) {
        const reprocessWithNewDocs = hasNewUnprocessedDoc;
        const persistPayload = reprocessWithNewDocs
          ? { ...projectPayload, pipelineStatus: 'idle' as const, currentStep: 2 }
          : projectPayload;

        if (reprocessWithNewDocs) {
          queryClient.setQueryData<Project>(['/api/projects', effectiveProjectId], (old) =>
            old
              ? {
                  ...old,
                  ...persistPayload,
                  pipelineStatus: 'idle',
                  currentStep: 2,
                }
              : old,
          );
        }

        advanceToIngestion(effectiveProjectId);
        setIsProcessing(false);

        // Defer DB persist — analyze-prd saves results; avoids heavy full-project write racing ingestion.
        if (!reprocessWithNewDocs) {
          updateProject.mutate(persistPayload, {
            onError: (error: unknown) => {
              console.error('Failed to persist scope creep project update:', error);
              const msg =
                error instanceof Error
                  ? error.message
                  : 'Failed to save project updates. Analysis will continue with in-memory uploads.';
              setSubmitError(msg);
            },
          });
        }
        return;
      }

      if (projectExists && effectiveProjectId) {
        await updateProject.mutateAsync({
          ...projectPayload,
          currentStep: Math.max(project?.currentStep ?? 1, 2),
        });

        if (toggles.codeAwareWorkflow && configuredRepos.length > 0) {
          await runPipeline.mutateAsync({
            step: 'repo-tree',
            onProgress: (msg) => {
              if (msg) {
                setSubmitError(null);
                setIngestProgress(msg);
              }
            },
          });
        }

        if (hasNewUnprocessedDoc) snapshotNewlyProcessedDocs();
        beginOrchestrationRun();
        advanceToIngestion(effectiveProjectId);
        setIsProcessing(false);
        return;
      }

      let activeProjectId: string | null = null;

      await createProject.mutateAsync(projectPayload);
      activeProjectId = useWizardStore.getState().projectId;

      if (toggles.codeAwareWorkflow && configuredRepos.length > 0 && activeProjectId) {
        await runPipeline.mutateAsync({
          step: 'repo-tree',
          onProgress: (msg) => {
            if (msg) {
              setSubmitError(null);
              setIngestProgress(msg);
            }
          },
        });
      }

      snapshotNewlyProcessedDocs();
      beginOrchestrationRun();
      advanceToIngestion(activeProjectId);
      setIsProcessing(false);
    } catch (error: any) {
      console.error('Failed to create project:', error);
      const msg = error?.message || 'Failed to create project. Please try again.';
      if (msg.includes('413') || msg.includes('too large') || msg.includes('payload')) {
        setSubmitError('Upload payload is too large. Please reduce the number or size of attachments and try again.');
      } else {
        setSubmitError(msg);
      }
      setIsProcessing(false);
    }
  };

  // ...existing code...

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <UploadContentModal
        open={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        onSave={(atts) => {
          setAttachments(atts);
          if (isScopeCreepMode) {
            const baselineDocNames = atts
              .filter((a) => a.type === 'doc' && baselineSets.attachments.has(a.name))
              .map((a) => a.name);
            markAsProcessed(baselineDocNames);
          } else {
            markAsProcessed([]);
          }
        }}
        existing={attachments}
      />
      <AddRepoLinksModal
        open={repoModalOpen}
        onClose={() => setRepoModalOpen(false)}
        onSave={handleSaveRepos}
        existing={configuredRepos}
      />
      
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground" data-testid="text-step-title">Set up your project details and provide inputs for the AI.</p>
      </div>

      <div className="grid grid-cols-2 gap-6">
        <Card className="col-span-2">
          <CardHeader>
            <CardTitle>Core Information</CardTitle>
          </CardHeader>
          <CardContent className="min-w-0 space-y-4">
            {coreFieldsLocked && (
              <p className="text-xs text-muted-foreground rounded-md border border-border/60 bg-muted/30 px-3 py-2">
                Project name, domain, and platform are inherited from the published baseline and cannot be changed in a scope creep session.
              </p>
            )}
            <div className="step1-form-field">
              <Label htmlFor="name">Project Name <span className="text-destructive">*</span></Label>
              {showJiraAuth && !coreFieldsLocked ? (
                <JiraProjectNameField
                  enabled={showJiraAuth}
                  selectedProjectKey={projectSetup.jiraProjectKey}
                  selectedSiteUrl={projectSetup.jiraSiteUrl}
                  onSelect={(selection) =>
                    updateProjectSetup({
                      name: selection.name,
                      jiraProjectKey: selection.jiraProjectKey,
                      jiraSiteUrl: selection.jiraSiteUrl,
                      jiraProjectName: selection.jiraProjectName,
                    })
                  }
                />
              ) : (
                <Input
                  id="name"
                  data-testid="input-project-name"
                  value={effectiveSetup.name}
                  onChange={(e) => updateProjectSetup({ name: e.target.value })}
                  placeholder="e.g. NextGen E-commerce"
                  disabled={coreFieldsLocked}
                  readOnly={coreFieldsLocked}
                  className={coreFieldsLocked ? 'min-w-0 cursor-not-allowed opacity-70' : 'min-w-0'}
                />
              )}
            </div>

            <div className="step1-domain-platform-row">
              <div className="step1-form-field">
                <Label htmlFor="domain">Domain <span className="text-destructive">*</span></Label>
                <Select
                  value={effectiveSetup.domain}
                  onValueChange={(val) => updateProjectSetup({ domain: val })}
                  disabled={coreFieldsLocked}
                >
                  <SelectTrigger
                    data-testid="select-domain"
                    className={coreFieldsLocked ? 'min-w-0 cursor-not-allowed opacity-70' : 'min-w-0'}
                  >
                    <SelectValue placeholder="Select domain" />
                  </SelectTrigger>
                  <SelectContent side="bottom" align="start" avoidCollisions={false} className="max-h-[300px]">
                    {DOMAIN_OPTIONS.map((d) => (
                      <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="step1-form-field">
                <Label htmlFor="platform">Platform <span className="text-destructive">*</span></Label>
                <Select
                  value={effectiveSetup.platform}
                  onValueChange={(val) => updateProjectSetup({ platform: val })}
                  disabled={coreFieldsLocked}
                >
                  <SelectTrigger
                    data-testid="select-platform"
                    className={coreFieldsLocked ? 'min-w-0 cursor-not-allowed opacity-70' : 'min-w-0'}
                  >
                    <SelectValue placeholder="Select platform" />
                  </SelectTrigger>
                  <SelectContent>
                    {PLATFORM_OPTIONS.map((p) => (
                      <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="step1-form-field">
              <Label htmlFor="desc">Description / Context <span className="text-destructive">*</span></Label>
              <Textarea
                id="desc"
                data-testid="input-description"
                value={userDescriptionInputValue(effectiveSetup.description)}
                onChange={(e) => updateProjectSetup({ description: e.target.value })}
                className="min-h-[120px] resize-y whitespace-pre-wrap"
                placeholder="Describe what you want to build and why. e.g. 'Build a travel booking platform that lets employees request and track corporate trips with manager approvals.'"
                disabled={isDemoProject}
                readOnly={isDemoProject}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Input Sources</CardTitle>
            {isScopeCreepMode && (
              <p className="text-xs text-muted-foreground">
                Baseline files from the published project are marked <span className="font-medium">Existing</span>.
                Upload new documents to add scope — they are marked <span className="font-medium text-green-600 dark:text-green-400">New</span>.
              </p>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            <Button 
              variant="outline" 
              onClick={() => setUploadModalOpen(true)}
              disabled={isDemoProject}
            >
              <Upload className="w-4 h-4 mr-2" /> Upload Content
            </Button>
            <div className="mt-2">
              {attachments.length === 0 ? (
                <p className="text-xs text-muted-foreground">No content uploaded yet.</p>
              ) : (
                <>
                  {['doc', 'screenshot', 'link'].map(type => (
                    <div key={type} className="mb-2">
                      <div className="font-semibold text-xs mb-1">
                        {type === 'doc' && 'Documents:'}
                        {type === 'screenshot' && 'Screenshots:'}
                        {type === 'link' && 'Links:'}
                      </div>
                      <ul className="space-y-1">
                        {attachments.filter(a => a.type === type).map((a) => {
                          const globalIdx = attachments.indexOf(a);
                          return renderAttachmentRow(a, globalIdx);
                        })}
                      </ul>
                    </div>
                  ))}
                </>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Configuration</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label>Grounded Generation</Label>
                <p className="text-xs text-muted-foreground">Strictly map to inputs</p>
              </div>
              <Switch checked={toggles.grounded} onCheckedChange={() => toggleSetting('grounded')} data-testid="switch-grounded" disabled={isDemoProject} />
            </div>
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label>Auto-generate Assets</Label>
                <p className="text-xs text-muted-foreground">Diagrams & Mockups</p>
              </div>
              <Switch checked={toggles.autoGenerateAssets} onCheckedChange={() => toggleSetting('autoGenerateAssets')} data-testid="switch-outputs" disabled={isDemoProject} />
            </div>
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label>FE Stories Only</Label>
                <p className="text-xs text-muted-foreground">Only generate Front-End user stories when enabled</p>
              </div>
              <Switch checked={toggles.feStoriesOnly} onCheckedChange={() => toggleSetting('feStoriesOnly')} disabled={isDemoProject} />
            </div>
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label>UI Prompt Generation</Label>
                <p className="text-xs text-muted-foreground">Generate a UI design specification prompt from the PRD</p>
              </div>
              <Switch
                checked={toggles.generateUiPrompt}
                onCheckedChange={() => toggleSetting('generateUiPrompt')}
                className="data-[state=unchecked]:border data-[state=unchecked]:border-primary/30"
                disabled={isDemoProject}
              />
            </div>
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label>Code-aware workflow</Label>
                <p className="text-xs text-muted-foreground">Scan a GitHub repo and select files to inform PRD, epics, and stories</p>
              </div>
              <Switch
                checked={toggles.codeAwareWorkflow}
                onCheckedChange={() => toggleSetting('codeAwareWorkflow')}
                data-testid="switch-code-aware"
                disabled={isDemoProject}
              />
            </div>
            {toggles.codeAwareWorkflow && (
              <div className="space-y-3 pt-2 border-t border-border/50">
                <div className="flex items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <Label>Repository links</Label>
                    <p className="text-xs text-muted-foreground">
                      Add GitHub or Bitbucket repos to scan for PRD context
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="shrink-0"
                    onClick={() => setRepoModalOpen(true)}
                    data-testid="button-add-repos"
                    disabled={isDemoProject}
                  >
                    Add
                  </Button>
                </div>
                <ul className="space-y-2">
                  {configuredRepos.length === 0 && (
                    <li className="text-xs text-muted-foreground">No repository links added yet.</li>
                  )}
                  {configuredRepos.map((repo) => (
                    <li
                      key={repo.id}
                      className="flex items-center gap-2 text-sm border rounded p-2 min-w-0 overflow-hidden"
                    >
                      <LinkIcon className="w-4 h-4 shrink-0 text-[#E8B867]" />
                      <a
                        href={repo.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 min-w-0 truncate hover:underline text-[#E8B867]"
                        title={repo.url}
                      >
                        {repoDisplayLabel(repo)}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Error Display ──────────────────────────────────────────────── */}
      {submitError && (
        <div className="p-3 rounded bg-red-500/10 border border-red-500/20 text-red-500 text-sm flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{submitError}</span>
        </div>
      )}

      {/* ── Bottom Action Area ─────────────────────────────────────────────── */}
      <div className="pt-4 flex flex-col items-end gap-2">
        {!canStart && startBlockedReason && !isDemoProject && (
          <p className="text-xs text-muted-foreground text-right max-w-md">{startBlockedReason}</p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-3">
        {ingestProgress && (
          <p className="text-xs text-muted-foreground text-right w-full">{ingestProgress}</p>
        )}
        <Button
          size="lg"
          onClick={handleStart}
          disabled={!canStart && !isDemoProject}
          className="gap-2"
          data-testid="button-start"
        >
          {isProcessing ? (
            <>
              <RefreshCw className="w-4 h-4 animate-spin" />
              {toggles.codeAwareWorkflow && configuredRepos.length > 0
                ? 'Loading repository trees…'
                : 'Initializing Agents…'}
            </>
          ) : isDemoProject ? (
            <>Continue to Ingestion <ArrowRight className="w-4 h-4" /></>
          ) : (
            <>{startButtonLabel} <Rocket className="w-4 h-4" /></>
          )}
        </Button>
        </div>
      </div>
    </div>
  );
}