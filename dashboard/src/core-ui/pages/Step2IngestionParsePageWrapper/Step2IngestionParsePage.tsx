import React, { useEffect, useMemo, useRef, useState } from 'react';
import { applyAnalyzePrdProgressToDag } from '@/core-ui/utils/orchestrationDagUtils';
import { useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { useUserStore } from '@/core-api/redux/userStore';
import { getPrdAuthorDisplayName } from '@/core-ui/utils/prdAuthor';
import { useProject } from '@/core-ui/hooks/useProject';
import { useScopeCreepContext } from '@/core-ui/hooks/useScopeCreepContext';
import { useWorkflowStepBusy } from '@/core-ui/hooks/useWorkflowStepBusy';
import { computeIncrementalExtractedText, isBaselineAttachment, isScopeCreepIngestionComplete } from '@/core-ui/utils/scopeCreepUtils';
import { IncrementalBadge } from '@/core-ui/components/molecules/scope-creep/IncrementalBadge';
import { BaselineBadge } from '@/core-ui/components/molecules/scope-creep/BaselineBadge';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/core-ui/components/atoms/ui/card';
import { Progress } from '@/core-ui/components/atoms/ui/progress';
import { FileText, Image as ImageIcon, Link as LinkIcon, AlertCircle, ArrowRight, Loader2, X, ChevronDown, ChevronRight, FolderGit2 } from 'lucide-react';
import type { Attachment } from '@/core-api/redux/wizardStore';
import type { Project } from '@shared/schema';
import { buildCodeContextDisplayBlock } from '@shared/codeContext';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/core-ui/components/atoms/ui/collapsible';
import Step2_CodeFileBrowser from '@/pages/Step2_CodeFileBrowser';
import { isScopeCreepWorkflowPath } from '@/core-ui/routes';

function formatIngestionError(message: string): string {
  if (/query read timeout/i.test(message)) {
    return 'Database read timed out while saving the project. The server is retrying with a longer limit — please click Retry. If this persists, wait a moment and try again.';
  }
  return message;
}

export default function Step2_IngestionParse() {
  const [location] = useLocation();
  const onScopeCreepRoute = isScopeCreepWorkflowPath(location);
  const queryClient = useQueryClient();
  const setStep = useWizardStore((state) => state.setStep);
  const attachments = useWizardStore((state) => state.attachments);
  const setAttachments = useWizardStore((state) => state.setAttachments);
  const { project, runPipeline, updateProject } = useProject();
  const { isScopeCreepMode, baseline, baselineSets, incrementalExtractedText: scopeCreepIncrementalText } = useScopeCreepContext();
  const firstName = useUserStore((s) => s.firstName);
  const lastName = useUserStore((s) => s.lastName);
  const displayName = useUserStore((s) => s.displayName);
  const [extractedTextTab, setExtractedTextTab] = useState<'new' | 'baseline'>('baseline');
  const prdAuthor = useMemo(
    () => getPrdAuthorDisplayName({ firstName, lastName, displayName }),
    [firstName, lastName, displayName]
  );
  const [progress, setProgress] = useState(0);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisComplete, setAnalysisComplete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codeScanDone, setCodeScanDone] = useState(false);
  const [codeContextOpen, setCodeContextOpen] = useState(false);

  const codeContext = project?.codeWorkspace?.codeContext;
  const codeContextSummary = useMemo(() => {
    if (!codeContext) return '';
    const fileCount =
      project?.codeWorkspace?.selectedRepoFiles?.length ??
      codeContext.selected_files?.length ??
      0;
    const repoLabel = codeContext.code_scan_repo
      ? `${codeContext.code_scan_repo.owner}/${codeContext.code_scan_repo.repo}`
      : 'repository';
    return `${fileCount} file(s) from ${repoLabel}`;
  }, [codeContext, project?.codeWorkspace?.selectedRepoFiles?.length]);
  const codeContextPreview = useMemo(
    () => (codeContext ? buildCodeContextDisplayBlock(codeContext) : ''),
    [codeContext],
  );
  const codeAware = Boolean(project?.config?.codeAwareWorkflow);
  const needsCodeFileSelect =
    codeAware && !project?.codeWorkspace?.codeContext && !codeScanDone;

  useEffect(() => {
    if (project?.codeWorkspace?.codeContext) {
      setCodeScanDone(true);
    }
  }, [project?.codeWorkspace?.codeContext]);

  useWorkflowStepBusy(isAnalyzing || runPipeline.isPending || (needsCodeFileSelect ?? false));

  // Avoid parallel full-project DB reads while ingestion runs (scope creep baselines are large).
  useEffect(() => {
    if (!isAnalyzing && !runPipeline.isPending) return;
    void queryClient.cancelQueries({ queryKey: ['/api/projects', project?.id] });
    void queryClient.cancelQueries({ queryKey: ['/api/projects', project?.id, 'scope-creep-context'] });
  }, [isAnalyzing, runPipeline.isPending, project?.id, queryClient]);

  const ingestionStats = (project as any)?.ingestionStats;
  const qualityData = (project as any)?.qualityData;
  const inScopeCreep = onScopeCreepRoute && (isScopeCreepMode || Boolean(project?.isScopeCreepSession));
  const clarificationsLen = Array.isArray(qualityData?.clarifications) ? qualityData.clarifications.length : 0;
  const suggestionsLen = Array.isArray(qualityData?.suggestions) ? qualityData.suggestions.length : 0;
  const ambiguitiesSuggestionsTotal =
    clarificationsLen + suggestionsLen > 0
      ? clarificationsLen + suggestionsLen
      : (ingestionStats?.ambiguities ?? 0);
  const docs = attachments.filter((a) => a.type === 'doc');
  const images = attachments.filter((a) => a.type === 'screenshot');
  const links = attachments.filter((a) => a.type === 'link');

  const incrementalExtractedText = useMemo(
    () =>
      isScopeCreepMode
        ? scopeCreepIncrementalText ||
          computeIncrementalExtractedText(project?.extractedText, baseline?.extractedText)
        : project?.extractedText ?? '',
    [isScopeCreepMode, scopeCreepIncrementalText, project?.extractedText, baseline?.extractedText],
  );

  useEffect(() => {
    if (!inScopeCreep || incrementalExtractedText.trim()) return;
    setExtractedTextTab('baseline');
  }, [inScopeCreep, incrementalExtractedText]);

  const showScopeCreepUi = isScopeCreepMode;

  const markIngestionComplete = (p: Project) => {
    setProgress(100);
    setAnalysisComplete(true);
    const orch = useOrchestrationStore.getState();
    const wizardStep = useWizardStore.getState().currentStep;
    const scopeCreep = onScopeCreepRoute && Boolean(p.isScopeCreepSession);
    if (scopeCreep) {
      orch.restoreFromProject(p, { scopeCreepSession: true, visibleWizardStep: wizardStep });
      return;
    }
    const liveRunActive =
      orch.currentRunId != null ||
      orch.statusByAgentId.docreader === 'running' ||
      orch.statusByAgentId.struct === 'running' ||
      orch.statusByAgentId.quality === 'running' ||
      orch.statusByAgentId.export === 'running';
    if (liveRunActive) {
      const orchState = orch.statusByAgentId;
      if (orchState.docreader === 'running') {
        orch.setAgentStatus('docreader', 'success');
      }
      if (orchState.struct === 'running') {
        orch.setAgentStatus('struct', 'success');
      }
      if (orchState.quality === 'running') {
        orch.setAgentStatus('quality', 'success');
      }
      if (orchState.export === 'running') {
        orch.setAgentStatus('export', 'success');
      }
      useOrchestrationStore.setState({ currentRunId: null, activeAgentId: null });
      orch.syncToWizardStep(p, wizardStep);
      return;
    }
    orch.syncToWizardStep(p, wizardStep);
  };

  const renderAttachmentList = (
    items: Attachment[],
    icon: React.ReactNode,
    allowRemove: boolean,
  ) => {
    if (items.length === 0) {
      return <li className="text-xs text-muted-foreground">None</li>;
    }
    return items.map((a) => {
      const globalIdx = attachments.indexOf(a);
      const isBaselineGroup = showScopeCreepUi && isBaselineAttachment(a.name, baselineSets.attachments);
      return (
        <li
          key={`${a.name}-${globalIdx}`}
          className={`flex items-center gap-2 text-sm border rounded p-1.5 ${
            showScopeCreepUi && !isBaselineGroup ? 'border-green-500/30 bg-green-500/5' : ''
          }`}
        >
          {icon}
          <span className="flex-1 truncate">{a.name}</span>
          {showScopeCreepUi && (isBaselineGroup ? <BaselineBadge /> : <IncrementalBadge />)}
          {allowRemove && !isBaselineGroup && (
            <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0" onClick={() => removeAttachment(globalIdx)}>
              <X className="w-3 h-3" />
            </Button>
          )}
        </li>
      );
    });
  };

  const removeAttachment = (index: number) => {
    const next = attachments.filter((_, i) => i !== index);
    setAttachments(next);
    // Sync to backend so Step 1 and other views see the updated list
    if (project?.id) {
      updateProject.mutate({ attachments: next });
    }
  };

  // Warmup all agents on mount so containers wake up before user clicks Analyze
  useEffect(() => {
    fetch('/api/agents/warmup', { method: 'POST' }).catch(() => {});
  }, []);

  // Auto-run analysis when step loads (skip until code file selection completes)
  useEffect(() => {
    if (!project) return;
    if (needsCodeFileSelect) return;

    const stepNum = typeof project.currentStep === 'number' ? project.currentStep : Number(project.currentStep);
    const processedDocNames = useWizardStore.getState().processedDocNames;
    const hasNewUnprocessedDoc =
      inScopeCreep &&
      attachments
        .filter((a) => a.type === 'doc')
        .some(
          (a) =>
            !isBaselineAttachment(a.name, baselineSets.attachments) &&
            !processedDocNames.includes(a.name),
        );

    const ingestionAlreadyDone = inScopeCreep
      ? isScopeCreepIngestionComplete(project)
      : project.pipelineStatus === 'prd_analyzed' ||
        (Number.isFinite(stepNum) && stepNum >= 3);

    if (ingestionAlreadyDone) {
      markIngestionComplete(project);
      return;
    }

    // Cloned baseline only — show published ingestion data without re-running agents.
    if (inScopeCreep && project.pipelineStatus === 'idle') {
      const hasClonedBaseline =
        (Array.isArray(project.prdSections) && project.prdSections.length > 0) ||
        (Array.isArray(project.stories) && project.stories.length > 0) ||
        Boolean(baseline?.extractedText);

      const processedDocNames = useWizardStore.getState().processedDocNames;
      const hasNewUnprocessedDoc = attachments
        .filter((a) => a.type === 'doc')
        .some(
          (a) =>
            !isBaselineAttachment(a.name, baselineSets.attachments) &&
            !processedDocNames.includes(a.name),
        );

      if (hasClonedBaseline && !hasNewUnprocessedDoc && !isAnalyzing && !analysisComplete) {
        markIngestionComplete(project);
        return;
      }
    }

    // Stopped mid-flow before ingestion finished — don't show cloned baseline DAG as complete.
    if (inScopeCreep && project.pipelineStatus === 'idle' && !isAnalyzing && !analysisComplete) {
      const processedDocNames = useWizardStore.getState().processedDocNames;
      const hasNewUnprocessedDoc = attachments
        .filter((a) => a.type === 'doc')
        .some(
          (a) =>
            !isBaselineAttachment(a.name, baselineSets.attachments) &&
            !processedDocNames.includes(a.name),
        );
      const orch = useOrchestrationStore.getState();
      if (hasNewUnprocessedDoc || !orch.currentRunId) {
        orch.resetRun();
      }
    }

    // Don't auto-start if the server is still processing (navigated away and back mid-run)
    if (project.pipelineStatus === 'analyzing') {
      return;
    }

    if (!isAnalyzing && !analysisComplete) {
      runAnalysis();
    }
  }, [project?.id, project?.pipelineStatus, project?.currentStep, needsCodeFileSelect, codeScanDone]);

  const [progressMessage, setProgressMessage] = useState<string>('');
  const analyzeDagRef = useRef({
    docReaderDone: false,
    structStarted: false,
    qualityStarted: false,
    exportStarted: false,
  });

  const runAnalysis = async () => {
    setIsAnalyzing(true);
    setError(null);
    setProgress(5);
    setProgressMessage('Initializing analysis...');

    const wizardAttachments = useWizardStore.getState().attachments;
    const newDocsWithoutContent = wizardAttachments.filter(
      (a) =>
        a.type === 'doc' &&
        !isBaselineAttachment(a.name, baselineSets.attachments) &&
        !(a.content?.length),
    );
    if (newDocsWithoutContent.length > 0) {
      const names = newDocsWithoutContent.map((a) => a.name).join(', ');
      setError(
        `Could not read file content for: ${names}. Go back to Session Setup, re-upload the document(s), and start again.`,
      );
      setIsAnalyzing(false);
      return;
    }

    try {
      const store = useOrchestrationStore.getState();
      const codeReaderCompleted =
        Boolean(project?.codeWorkspace?.codeContext) || codeScanDone;
      store.resetRun();
      if (codeReaderCompleted) {
        store.setAgentStatus('codereader', 'success');
      }
      const runId = store.ensureRun();
      analyzeDagRef.current = {
        docReaderDone: false,
        structStarted: false,
        qualityStarted: false,
        exportStarted: false,
      };
      store.addEvent({ runId, type: 'RUN_STARTED', timestamp: new Date().toISOString(), message: 'Starting PRD analysis...' });
      store.addEvent({ runId, type: 'AGENT_STARTED', agentId: 'docreader', timestamp: new Date().toISOString(), message: 'Reading uploaded documents...' });
      store.addEvent({ runId, type: 'AGENT_STARTED', agentId: 'struct', timestamp: new Date().toISOString(), message: 'Structuring raw PRD text...' });
      analyzeDagRef.current.structStarted = true;

      const updatedProject = await runPipeline.mutateAsync({
        step: 'analyze-prd',
        createdBy: prdAuthor,
        onProgress: (msg, pct) => {
          if (msg) setProgressMessage(msg);
          if (pct > 0) setProgress(pct);
          if (!msg && pct <= 0) return;

          const rid = useOrchestrationStore.getState().currentRunId;
          if (!rid) return;

          analyzeDagRef.current = applyAnalyzePrdProgressToDag(
            msg || '',
            pct,
            rid,
            (event) => useOrchestrationStore.getState().addEvent(event),
            (id) => useOrchestrationStore.getState().statusByAgentId[id],
            analyzeDagRef.current,
            {
              deferStructComplete: (complete) => {
                window.setTimeout(complete, 350);
              },
            },
          );
        },
      });

      const finalizeAgent = (agentId: 'docreader' | 'struct' | 'quality' | 'export', message: string) => {
        if (useOrchestrationStore.getState().statusByAgentId[agentId] === 'running') {
          store.addEvent({
            runId,
            type: 'AGENT_COMPLETED',
            agentId,
            timestamp: new Date().toISOString(),
            message,
          });
        }
      };

      finalizeAgent('docreader', 'Document reading complete.');
      if (!analyzeDagRef.current.structStarted) {
        store.addEvent({
          runId,
          type: 'AGENT_STARTED',
          agentId: 'struct',
          timestamp: new Date().toISOString(),
          message: 'Structuring raw PRD text...',
        });
      }
      finalizeAgent('struct', 'Structuring complete.');
      if (!analyzeDagRef.current.qualityStarted) {
        store.addEvent({
          runId,
          type: 'AGENT_STARTED',
          agentId: 'quality',
          timestamp: new Date().toISOString(),
          message: 'Checking PRD quality...',
        });
      }
      finalizeAgent('quality', 'Quality check complete.');
      if (!analyzeDagRef.current.exportStarted) {
        store.addEvent({
          runId,
          type: 'AGENT_STARTED',
          agentId: 'export',
          timestamp: new Date().toISOString(),
          message: 'Preparing PRD export...',
        });
      }
      finalizeAgent('export', 'PRD export packaging complete.');
      store.clearActiveHandoff();
      store.addEvent({ runId, type: 'RUN_COMPLETED', timestamp: new Date().toISOString(), message: 'PRD analysis complete.' });

      if (updatedProject) {
        markIngestionComplete(updatedProject);
      } else {
        setProgressMessage('Analysis complete!');
        setProgress(100);
        setAnalysisComplete(true);
      }

      const projectId = useWizardStore.getState().projectId;
      if (projectId && onScopeCreepRoute) {
        const processedDocNames = useWizardStore.getState().processedDocNames;
        const newDocNames = attachments
          .filter((a) => a.type === 'doc' && !isBaselineAttachment(a.name, baselineSets.attachments))
          .map((a) => a.name);
        if (newDocNames.length) {
          useWizardStore.getState().markAsProcessed(
            [...new Set([...processedDocNames, ...newDocNames])],
          );
        }
        queryClient.invalidateQueries({ queryKey: ['/api/projects', projectId, 'scope-creep-context'] });
      }
    } catch (e: any) {
      setError(formatIngestionError(e.message || 'Agent analysis failed. Please ensure agents are running.'));
      setProgress(0);
      const store = useOrchestrationStore.getState();
      const runId = store.currentRunId;
      if (runId) {
        // Mark active agents as failed
        if (store.activeAgentId) {
          store.setAgentStatus(store.activeAgentId, 'failed');
          store.addEvent({ runId, type: 'RUN_FAILED', agentId: store.activeAgentId, timestamp: new Date().toISOString(), message: `Agent failed: ${e.message || 'Unknown error'}` });
        }
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleContinue = () => {
    const wizardStep = 3;
    if (project) {
      useOrchestrationStore.getState().syncToWizardStep(project, wizardStep);
    }
    setStep(wizardStep);
  };

  if (needsCodeFileSelect) {
    return (
      <Step2_CodeFileBrowser
        onComplete={() => {
          setCodeScanDone(true);
        }}
      />
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground" data-testid="text-step-title">
          {showScopeCreepUi
            ? 'Upload new requirements only — existing documents from the published project are shown for reference.'
            : 'Review extracted content from your uploaded files.'}
        </p>
      </div>

      <Card className="border-primary/20 bg-primary/5 max-w-4xl mx-auto min-w-0 overflow-hidden">
        <CardHeader className="min-w-0">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <span className="min-w-0">Processing Status</span>
            <span className="text-sm font-mono shrink-0" data-testid="text-progress">
              {isAnalyzing ? <Loader2 className="w-4 h-4 animate-spin inline mr-1" /> : null}
              {progress}%
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6 min-w-0 overflow-hidden">
          <Progress value={progress} className="h-2" />
          {progressMessage && isAnalyzing && (
            <p className="text-xs text-muted-foreground animate-pulse">{progressMessage}</p>
          )}
          
          {error && (
            <div className="p-3 rounded bg-red-500/10 border border-red-500/20 text-red-500 text-sm">
              {error}
              <Button variant="outline" size="sm" className="ml-4" onClick={runAnalysis}>Retry</Button>
            </div>
          )}

          {/* minmax(0,1fr) prevents grid blow-out when label text is long (default min-width:auto) */}
          <div className="grid min-w-0 w-full gap-2 sm:gap-3 lg:gap-4 [grid-template-columns:repeat(2,minmax(0,1fr))] sm:[grid-template-columns:repeat(2,minmax(0,1fr))] lg:[grid-template-columns:repeat(4,minmax(0,1fr))]">
            <div className="col-span-1 flex min-w-0 max-w-full flex-col items-center justify-center overflow-hidden p-2.5 sm:p-3 bg-card rounded-lg border shadow-sm text-center">
              <FileText className="w-8 h-8 text-[#E8B867] mb-2 shrink-0" />
              <span className="text-2xl font-bold tabular-nums">{docs.length}</span>
              <span className="text-xs text-muted-foreground leading-snug px-0.5 break-words hyphens-auto max-w-full [overflow-wrap:anywhere]">Documents Received</span>
            </div>
            <div className="col-span-1 flex min-w-0 max-w-full flex-col items-center justify-center overflow-hidden p-2.5 sm:p-3 bg-card rounded-lg border shadow-sm text-center">
              <ImageIcon className="w-8 h-8 text-[#E8B867] mb-2 shrink-0" />
              <span className="text-2xl font-bold tabular-nums">{images.length}</span>
              <span className="text-xs text-muted-foreground leading-snug px-0.5 break-words hyphens-auto max-w-full [overflow-wrap:anywhere]">Images Received</span>
            </div>
            <div className="col-span-1 flex min-w-0 max-w-full flex-col items-center justify-center overflow-hidden p-2.5 sm:p-3 bg-card rounded-lg border shadow-sm text-center">
              <LinkIcon className="w-8 h-8 text-[#E8B867] mb-2 shrink-0" />
              <span className="text-2xl font-bold tabular-nums">{links.length}</span>
              <span className="text-xs text-muted-foreground leading-snug px-0.5 break-words hyphens-auto max-w-full [overflow-wrap:anywhere]">Links Received</span>
            </div>
            <div className="col-span-1 flex min-w-0 max-w-full flex-col items-center justify-center overflow-hidden p-2.5 sm:p-3 bg-card rounded-lg border shadow-sm text-center">
              <AlertCircle className="w-8 h-8 text-[#E8B867] mb-2 shrink-0" />
              <span className="text-2xl font-bold tabular-nums" data-testid="text-ambiguities-suggestions">{ambiguitiesSuggestionsTotal}</span>
              <span className="text-[10px] sm:text-[11px] lg:text-xs text-muted-foreground leading-tight px-0.5 w-full max-w-full text-center break-words hyphens-auto [overflow-wrap:anywhere]">
                Ambiguities / suggestions
              </span>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4">
        {showScopeCreepUi ? (
          <>
            <div className="p-4 rounded-lg border bg-card">
              <p className="text-sm font-semibold mb-3">Uploaded content</p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <div className="font-semibold text-xs mb-1">Documents</div>
                  <ul className="space-y-1">
                    {docs.length === 0 ? (
                      <li className="text-xs text-muted-foreground">None</li>
                    ) : (
                      renderAttachmentList(docs, <FileText className="w-4 h-4 shrink-0 text-[#E8B867]" />, true)
                    )}
                  </ul>
                </div>
                <div>
                  <div className="font-semibold text-xs mb-1">Screenshots</div>
                  <ul className="space-y-1">
                    {renderAttachmentList(images, <ImageIcon className="w-4 h-4 shrink-0 text-[#E8B867]" />, true)}
                  </ul>
                </div>
                <div>
                  <div className="font-semibold text-xs mb-1">Links</div>
                  <ul className="space-y-1">
                    {renderAttachmentList(links, <LinkIcon className="w-4 h-4 shrink-0 text-[#E8B867]" />, true)}
                  </ul>
                </div>
              </div>
            </div>

            <Card className="border-green-500/20">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Extracted text</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={extractedTextTab === 'new' ? 'default' : 'outline'}
                    onClick={() => setExtractedTextTab('new')}
                  >
                    New content
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={extractedTextTab === 'baseline' ? 'default' : 'outline'}
                    onClick={() => setExtractedTextTab('baseline')}
                  >
                    Baseline
                  </Button>
                </div>
                <div className="rounded-md border bg-background p-3 max-h-48 overflow-y-auto text-sm whitespace-pre-wrap">
                  {extractedTextTab === 'new'
                    ? incrementalExtractedText || 'No new extracted content yet — upload and run analysis on new documents.'
                    : baseline?.extractedText || 'No baseline extracted text stored.'}
                </div>
              </CardContent>
            </Card>
          </>
        ) : (
        <div className="p-4 rounded-lg border bg-card">
          <div className="grid grid-cols-3 gap-4">
            <div>
              <div className="font-semibold text-xs mb-1">Documents</div>
              <ul className="space-y-1">
                {docs.length === 0 ? <li className="text-xs text-muted-foreground">None</li> : docs.map((a) => {
                  const globalIdx = attachments.indexOf(a);
                  return (
                    <li key={globalIdx} className="flex items-center gap-2 text-sm border rounded p-1.5">
                      <FileText className="w-4 h-4 shrink-0 text-[#E8B867]" />
                      <span className="flex-1 truncate">{a.name}</span>

                      <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0" onClick={() => removeAttachment(globalIdx)}><X className="w-3 h-3" /></Button>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div>
              <div className="font-semibold text-xs mb-1">Screenshots</div>
              <ul className="space-y-1">
                {images.length === 0 ? <li className="text-xs text-muted-foreground">None</li> : images.map((a) => {
                  const globalIdx = attachments.indexOf(a);
                  return (
                    <li key={globalIdx} className="flex items-center gap-2 text-sm border rounded p-1.5">
                      <ImageIcon className="w-4 h-4 shrink-0 text-[#E8B867]" />
                      <span className="flex-1 truncate">{a.name}</span>
                      <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0" onClick={() => removeAttachment(globalIdx)}><X className="w-3 h-3" /></Button>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div>
              <div className="font-semibold text-xs mb-1">Links</div>
              <ul className="space-y-1">
                {links.length === 0 ? <li className="text-xs text-muted-foreground">None</li> : links.map((a) => {
                  const globalIdx = attachments.indexOf(a);
                  return (
                    <li key={globalIdx} className="flex items-center gap-2 text-sm border rounded p-1.5 min-w-0 overflow-hidden">
                      <LinkIcon className="w-4 h-4 shrink-0 text-[#E8B867]" />
                      <a
                        href={a.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 min-w-0 block truncate hover:underline text-[#E8B867]"
                        title={a.name}
                      >
                        {a.name}
                      </a>
                      <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0" onClick={() => removeAttachment(globalIdx)}><X className="w-3 h-3" /></Button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </div>
        )}
      </div>

      <div className="flex flex-col gap-4 pt-4">
        {codeAware && codeContext && (
          <Collapsible
            open={codeContextOpen}
            onOpenChange={setCodeContextOpen}
            className="border border-[#E8B867]/30 rounded-lg bg-[#E8B867]/5"
            data-testid="card-code-context"
          >
            <div className="flex items-center justify-between gap-3 p-4">
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  aria-expanded={codeContextOpen}
                >
                  {codeContextOpen ? (
                    <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  )}
                  <FolderGit2 className="h-5 w-5 shrink-0 text-[#E8B867]" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">Code context</p>
                    <p className="text-xs text-muted-foreground truncate">{codeContextSummary}</p>
                  </div>
                </button>
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent>
              <div className="space-y-3 border-t border-[#E8B867]/20 px-4 pb-4 pt-3 text-sm text-muted-foreground">
                <p>{codeContextSummary}</p>
                {codeContext.scan_notes?.length ? (
                  <p className="text-xs">{codeContext.scan_notes.join(' · ')}</p>
                ) : null}
                {codeContextPreview ? (
                  <div className="rounded-md border bg-background p-3 max-h-64 overflow-y-auto text-xs whitespace-pre-wrap font-mono text-foreground/90">
                    {codeContextPreview}
                  </div>
                ) : (
                  <p className="text-xs">No code scan summary available.</p>
                )}
              </div>
            </CollapsibleContent>
          </Collapsible>
        )}

        <div className="flex justify-end gap-2">
          {showScopeCreepUi &&
            analysisComplete &&
            attachments.some(
              (a) => a.type === 'doc' && !isBaselineAttachment(a.name, baselineSets.attachments),
            ) && (
              <Button
                variant="outline"
                size="lg"
                onClick={() => {
                  setAnalysisComplete(false);
                  void runAnalysis();
                }}
                disabled={isAnalyzing}
                className="gap-2"
              >
                {isAnalyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                Re-analyze new uploads
              </Button>
            )}
          <Button size="lg" onClick={handleContinue} disabled={!analysisComplete} className="gap-2" data-testid="button-continue">
            Continue to Structuring <ArrowRight className="w-4 h-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
