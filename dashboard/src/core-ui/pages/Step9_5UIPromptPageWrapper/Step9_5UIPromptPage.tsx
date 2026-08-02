import React, { useState, useEffect } from 'react';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useProject } from '@/core-ui/hooks/useProject';
import { useWorkflowStepBusy } from '@/core-ui/hooks/useWorkflowStepBusy';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { useToast } from '@/core-ui/hooks/use-toast';
import { useAuthStore } from '@/core-api/redux/authStore';
import { projectListKey } from '@/core-api/api/queryKeys';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/core-ui/components/atoms/ui/card';
import { Badge } from '@/core-ui/components/atoms/ui/badge';
import {
  Palette, Sparkles, Download, Copy, Check, ArrowLeft,
  FileText, GitBranch, CheckSquare, Loader2, ChevronDown, ChevronUp
} from 'lucide-react';
import { downloadAuthenticatedGet, apiFetchInit } from '@/core-api/api/axiosInstance';

export default function Step9_5_UIPrompt() {
  const { setStep } = useWizardStore();
  const { project } = useProject();
  const { toast } = useToast();
  const userId = useAuthStore((s) => s.userId);
  const queryClient = useQueryClient();
  const [isGenerating, setIsGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [promptExpanded, setPromptExpanded] = useState(false);

  useWorkflowStepBusy(isGenerating);

  const uiPrompt: string = (project as any)?.uiPrompt || '';
  const epics: any[]     = project?.epics || [];
  const stories: any[]   = project?.stories || [];
  const prdSections: any[] = project?.prdSections || [];

  // Count acceptance criteria across all stories
  const acCount = stories.reduce((sum, s) => sum + (Array.isArray(s.ac) ? s.ac.length : 0), 0);
  const specSectionCount = uiPrompt ? (uiPrompt.match(/^## /gm) || []).length : 0;
  const specCharCount = uiPrompt.length;
  const specSummaryText = uiPrompt.trim()
    ? `${specSectionCount} section${specSectionCount === 1 ? '' : 's'} · ${specCharCount.toLocaleString()} chars`
    : 'Not generated yet';

  const artifactSummary = [
    { icon: FileText,    label: 'PRD Sections',                    value: prdSections.length, color: 'text-[#E8B867]',   found: prdSections.length > 0 },
    { icon: GitBranch,   label: 'Epics',                           value: epics.length,       color: 'text-[#E8B867]',   found: epics.length > 0 },
    { icon: GitBranch,   label: 'User Stories',                    value: stories.length,     color: 'text-[#E8B867]',   found: stories.length > 0 },
    { icon: CheckSquare, label: 'Acceptance Criteria',             value: acCount,            color: 'text-[#E8B867]',   found: acCount > 0 },
    { icon: Palette,     label: 'Generated UI Design Specification', value: specSummaryText,  color: 'text-[#E8B867]',   found: !!uiPrompt.trim() },
  ];

  const missingArtifacts = artifactSummary.filter(a => !a.found);
  const allGood = missingArtifacts.length === 0;

  const handleGenerate = async () => {
    if (!project?.id) return;
    setIsGenerating(true);

    const store = useOrchestrationStore.getState();
    const runId = store.ensureRun();
    store.addEvent({ runId, type: 'AGENT_STARTED', agentId: 'struct', timestamp: new Date().toISOString(), message: 'Generating full UI Design Specification prompt from all artifacts...' });

    try {
      const res = await fetch(`/api/projects/${project.id}/generate-full-ui-prompt`, apiFetchInit({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      }));
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: 'Unknown error' }));
        throw new Error(err.message || `Failed with status ${res.status}`);
      }

      store.addEvent({ runId, type: 'AGENT_COMPLETED', agentId: 'struct', timestamp: new Date().toISOString(), message: 'UI Design Specification prompt generated successfully.' });

      // Refresh project data without destroying wizard state
      if (userId) await queryClient.invalidateQueries({ queryKey: projectListKey(userId) });
    } catch (err: any) {
      store.addEvent({ runId, type: 'RUN_FAILED', agentId: 'struct', timestamp: new Date().toISOString(), message: err.message });
      toast({ title: 'Generation Failed', description: err.message, variant: 'destructive' });
    } finally {
      setIsGenerating(false);
    }
  };

  // Auto-generate on first load if no prompt exists yet
  useEffect(() => {
    if (!uiPrompt && project?.id && !isGenerating) {
      handleGenerate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);

  const handleCopy = async () => {
    if (!uiPrompt) return;
    await navigator.clipboard.writeText(uiPrompt);
    setCopied(true);
    toast({ title: 'Copied!', description: 'UI Prompt copied to clipboard.' });
    setTimeout(() => setCopied(false), 2500);
  };

  const handleDownload = async () => {
    if (!project?.id) return;
    try {
      await downloadAuthenticatedGet(
        `/api/projects/${project.id}/download/ui-prompt`,
        `${(project.name || 'UI_Prompt').replace(/[^a-zA-Z0-9._-]+/g, '_')}_ui_prompt.docx`,
      );
      toast({ title: 'Download Complete', description: 'UI prompt downloaded.' });
    } catch (e: unknown) {
      toast({
        title: 'Download Failed',
        description: e instanceof Error ? e.message : 'Please try again.',
        variant: 'destructive',
      });
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <p className="text-sm text-muted-foreground">
            Generate a comprehensive UI Design Specification prompt built from <strong>all</strong> pipeline artifacts.
          </p>
        </div>
        <Button variant="outline" onClick={() => setStep(7)} className="gap-2">
          <ArrowLeft className="w-4 h-4" /> Back to Jira Export
        </Button>
      </div>

      {/* Artifact summary */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkles className="w-5 h-5 text-[#E8B867]" />
            What will be included in your UI Prompt
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
            {artifactSummary.map(({ icon: Icon, label, value, color, found }) => (
              <div key={label} className={`flex items-center gap-3 rounded-lg border px-4 py-3 min-h-[72px] ${found ? 'border-border/40 bg-background/50' : 'border-orange-500/20 bg-orange-500/5'}`}>
                <Icon className={`w-4 h-4 shrink-0 ${color}`} strokeWidth={1.8} />
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-muted-foreground leading-snug mb-1">{label}</p>
                  <p className={`text-sm font-semibold break-words ${found ? 'text-foreground' : 'text-orange-400'}`}>{String(value)}</p>
                </div>
                <Badge variant="outline" className={`text-[10px] shrink-0 self-center ${found ? 'text-green-500 border-green-500/30' : 'text-orange-400 border-orange-500/30'}`}>
                  {found ? '✓' : '⚠'}
                </Badge>
              </div>
            ))}
          </div>

          {!allGood && (
            <div className="rounded-lg border border-orange-500/20 bg-orange-500/5 px-4 py-3 mb-4">
              <p className="text-sm font-semibold text-orange-400 mb-1">Some artifacts are missing</p>
              <p className="text-xs text-muted-foreground">
                The following artifacts weren't found and will be omitted from the prompt:{' '}
                <strong>{missingArtifacts.map(a => a.label).join(', ')}</strong>.
                You can still generate the prompt — available artifacts will be used. For a richer prompt, complete the missing pipeline steps first.
              </p>
            </div>
          )}

          {isGenerating && (
            <div className="flex items-center justify-center gap-3 py-4 text-[#E8B867]">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span className="text-sm font-medium">Generating UI Design Specification from all artifacts…</span>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Generated Prompt Output */}
      {uiPrompt && (
        <Card className="border-[#E8B867]/30 bg-[#E8B867]/5">
          <CardHeader className="py-3 bg-[#E8B867]/10 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-mono flex items-center gap-2">
              <Palette className="w-4 h-4 text-[#E8B867]" />
              Generated UI Design Specification
              <Badge variant="outline" className="text-[10px] text-[#E8B867] border-[#E8B867]/40 ml-1">
                {(uiPrompt.match(/^## /gm) || []).length} sections · {uiPrompt.length.toLocaleString()} chars
              </Badge>
            </CardTitle>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={handleCopy} className="gap-1.5 h-7 px-2 text-[#E8B867] hover:text-[#F0CA85] hover:bg-[#E8B867]/10">
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
              <Button variant="ghost" size="sm" onClick={handleDownload} className="gap-1.5 h-7 px-2 text-[#E8B867] hover:text-[#F0CA85] hover:bg-[#E8B867]/10">
                <Download className="w-3.5 h-3.5" /> Download .docx
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setPromptExpanded(v => !v)} className="gap-1 h-7 px-2 text-muted-foreground">
                {promptExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                {promptExpanded ? 'Collapse' : 'Expand'}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="py-4">
            <pre className={`text-xs text-muted-foreground whitespace-pre-wrap overflow-y-auto transition-all ${promptExpanded ? 'max-h-[800px]' : 'max-h-[300px]'}`}>
              {uiPrompt}
            </pre>
          </CardContent>
        </Card>
      )}

      {/* How to use it */}
      {uiPrompt && (
        <Card className="border-border/40">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">How to use this prompt</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-xs text-muted-foreground">Copy or download the prompt above and paste it into:</p>
            <ul className="space-y-1.5">
              {[
                ['Figma AI / Make Designs', 'Paste as the design brief to generate a full UI component library'],
                ['Replit / v0 / Bolt', 'Paste as the system prompt to generate a full React/Next.js codebase'],
                ['ChatGPT / Claude', 'Ask to generate specific screens using the Acceptance Criteria sections'],
                ['Cursor / GitHub Copilot', 'Use as context to scaffold the full frontend project structure'],
              ].map(([tool, desc]) => (
                <li key={tool} className="flex gap-2 text-xs">
                  <span className="text-[#E8B867] font-semibold shrink-0">{tool}:</span>
                  <span className="text-muted-foreground">{desc}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
