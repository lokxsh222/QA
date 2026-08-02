import React, { useState, useMemo } from 'react';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useUserStore } from '@/core-api/redux/userStore';
import { useProject } from '@/core-ui/hooks/useProject';
import { useWorkflowStepBusy } from '@/core-ui/hooks/useWorkflowStepBusy';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Card } from '@/core-ui/components/atoms/ui/card';
import { Download, Lock, Loader2 } from 'lucide-react';
import { useToast } from '@/core-ui/hooks/use-toast';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import MermaidDiagram from '@/core-ui/components/molecules/MermaidDiagram';
import {
  getMermaidPreviewKindLabel,
  parseContentWithMermaidSegments,
  renderAllPrdDiagrams,
} from '@/core-ui/utils/mermaidPrdExport';
import { applyDocumentHeaderUiDefaults } from '@/core-ui/constants/documentHeaderDefaults';
import { orderPrdSectionsForDisplay } from '@shared/codeContext';
import { orderSectionsForDisplay, mergeMandatorySections, HLD_MANDATORY_SECTIONS } from '@shared/documentSections';
import { Tabs, TabsList, TabsTrigger } from '@/core-ui/components/atoms/ui/tabs';
import { apiFetchInit } from '@/core-api/api/axiosInstance';

/**
 * Split content into text and table segments.
 * A pipe‑table line starts and ends with | and has ≥ 2 columns.
 * Separator rows (|---|---|) are optional — LLM output often omits them.
 */
function splitIntoSegments(content: string): Array<{ type: 'text' | 'table'; content: string }> {
  const parts: Array<{ type: 'text' | 'table'; content: string }> = [];
  const lines = content.split('\n');
  let buf: string[] = [];
  let inTable = false;

  const isTableLine = (l: string) => {
    const t = l.trim();
    return t.startsWith('|') && t.endsWith('|') && t.split('|').length > 2;
  };

  for (const line of lines) {
    const tbl = isTableLine(line);
    if (tbl !== inTable) {
      if (buf.length) parts.push({ type: inTable ? 'table' : 'text', content: buf.join('\n') });
      buf = [];
      inTable = tbl;
    }
    buf.push(line);
  }
  if (buf.length) parts.push({ type: inTable ? 'table' : 'text', content: buf.join('\n') });
  return parts;
}

/** Parse a pipe‑table block into headers + rows. Separator rows are skipped automatically. */
function parseTable(tableLines: string): { headers: string[]; rows: string[][] } {
  const isSep = (l: string) => /^[\|\s\-:]+$/.test(l.trim());
  const parseRow = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());

  const lines = tableLines.split('\n').map(l => l.trim()).filter(Boolean);
  const headers = parseRow(lines[0]);
  const startIdx = lines.length > 1 && isSep(lines[1]) ? 2 : 1;
  const rows = lines.slice(startIdx).filter(l => !isSep(l) && l.includes('|')).map(parseRow);
  return { headers, rows };
}

/** Tables + prose inside one text block (between mermaid fences). */
function renderTextBlockSegments(textBlock: string, keyPrefix: string) {
  const segments = splitIntoSegments(textBlock);
  return segments.map((seg, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (seg.type === 'table') {
      const { headers, rows } = parseTable(seg.content);
      return (
        <div key={key} className="overflow-x-auto my-4">
          <table className="min-w-full border border-gray-300 text-sm">
            {headers.length > 0 && (
              <thead className="bg-gray-100">
                <tr>
                  {headers.map((header, hIdx) => (
                    <th key={hIdx} className="border border-gray-300 px-3 py-2 text-left font-semibold text-gray-700">
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className={rIdx % 2 === 0 ? 'bg-white' : 'bg-gray-50'}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="border border-gray-300 px-3 py-2 text-gray-800">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    if (!seg.content.trim()) return null;
    const flowMarker = '[Flow Diagram]';
    if (!seg.content.includes(flowMarker)) {
      return (
        <div key={key} className="whitespace-pre-line text-sm leading-relaxed">
          {seg.content}
        </div>
      );
    }
    const fi = seg.content.indexOf(flowMarker);
    const before = seg.content.slice(0, fi).trim();
    const flow = seg.content.slice(fi).trim();
    return (
      <div key={key} className="space-y-2">
        {before ? (
          <div className="whitespace-pre-line text-sm leading-relaxed">{before}</div>
        ) : null}
        <pre className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs font-mono text-gray-900 overflow-x-auto whitespace-pre-wrap leading-relaxed">
          {flow}
        </pre>
      </div>
    );
  });
}

function PreviewSectionContent({ content }: { content: string }) {
  const ordered = parseContentWithMermaidSegments(content);

  return (
    <div className="space-y-4">
      {ordered.map((item, segIdx) => {
        if (item.type === 'mermaid') {
          const label = getMermaidPreviewKindLabel(item.content);
          return (
            <div key={`m-${segIdx}`} className="my-4 w-full p-3 bg-gray-50 rounded-lg border border-gray-200">
              <div className="text-xs font-semibold text-gray-600 mb-2">{label}</div>
              <div className="w-full flex justify-center overflow-x-auto min-w-0">
                <div className="w-full max-w-[min(100%,56rem)] flex justify-center">
                  <MermaidDiagram chart={item.content} appearance="light" className="bg-white w-full" />
                </div>
              </div>
            </div>
          );
        }
        return (
          <React.Fragment key={`t-${segIdx}`}>{renderTextBlockSegments(item.content, `t-${segIdx}`)}</React.Fragment>
        );
      })}
    </div>
  );
}

export default function Step3_5_PRDPreview() {
  const setStep = useWizardStore(state => state.setStep);
  const resetWizard = useWizardStore(state => state.resetWizard);
  const projectId = useWizardStore(state => state.projectId);
  const setLoadingOperation = useWizardStore(state => state.setLoadingOperation);
  const isLocking = useWizardStore(state => state.loadingOperations['lock-baseline'] || false);
  const { project, runPipeline } = useProject();
  const { toast } = useToast();
  const firstName = useUserStore((s) => s.firstName);
  const lastName = useUserStore((s) => s.lastName);
  const displayName = useUserStore((s) => s.displayName);
  /** For the document header Author: use project.createdBy from DB if available, else current user profile. */
  const documentHeaderAuthor = useMemo(() => {
    if (project?.createdBy?.trim()) return project.createdBy.trim();
    const combined = `${String(firstName ?? '').trim()} ${String(lastName ?? '').trim()}`.trim();
    return combined || (displayName?.trim() || 'User');
  }, [project?.createdBy, firstName, lastName, displayName]);

  const [previewTab, setPreviewTab] = useState<'prd' | 'hld'>('prd');

  const prdSections = useMemo(
    () => orderPrdSectionsForDisplay(project?.prdSections || []),
    [project?.prdSections],
  );
  const hldSections = useMemo(
    () => orderSectionsForDisplay(mergeMandatorySections(project?.hldSections, HLD_MANDATORY_SECTIONS), 'hld'),
    [project?.hldSections],
  );
  const sections = previewTab === 'hld' ? hldSections : prdSections;
  const [downloadingFormat, setDownloadingFormat] = useState<null | 'pdf' | 'docx'>(null);

  useWorkflowStepBusy(!!downloadingFormat || isLocking || runPipeline.isPending);

  const handleDownload = async (format: 'PDF' | 'DOCX') => {
    if (!project?.id) {
      toast({
        title: 'Download Failed',
        description: 'Project is not loaded yet. Please try again.',
        variant: 'destructive',
      });
      return;
    }

    const fmt = format === 'PDF' ? 'pdf' : 'docx';
    setDownloadingFormat(fmt);
    toast({ title: 'Preparing Download', description: 'Rendering diagrams for export...' });

    try {
      // Render all mermaid diagrams to PNG images on the client
      const diagrams = await renderAllPrdDiagrams(sections);

      const response = await fetch(`/api/projects/${project.id}/download/prd`, apiFetchInit({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format: format.toLowerCase(), diagrams, document: previewTab }),
      }));

      if (!response.ok) {
        throw new Error(`Download failed: ${response.statusText}`);
      }

      // Download the response as a file
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const ext = format.toLowerCase();
      a.download = `${project.name.replace(/[^a-zA-Z0-9._-]+/g, '_')}_${previewTab === 'hld' ? 'HLD' : 'PRD'}.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      toast({ title: 'Download Complete', description: `${format} generated successfully.` });
    } catch (err: any) {
      console.error('[Download]', err);
      toast({
        title: 'Download Failed',
        description: err?.message || 'An error occurred during download.',
        variant: 'destructive',
      });
    } finally {
      setDownloadingFormat(null);
    }
  };

  const handleLock = async () => {
    if (!projectId || !project?.id) {
      toast({
        title: 'Cannot proceed',
        description: 'Project is not loaded. Please refresh the page or start a new project.',
        variant: 'destructive',
      });
      return;
    }
    setLoadingOperation('lock-baseline', true);
    try {
      // Pre-flight: verify project still exists (handles server restart / lost project)
      const checkRes = await fetch(`/api/projects/${projectId}`, apiFetchInit());
      if (checkRes.status === 404) {
        resetWizard();
        setStep(1);
        toast({
          title: 'Project not found',
          description: 'The server may have restarted and your project data was lost. Please start a new project from Step 1.',
          variant: 'destructive',
        });
        return;
      }
      if (!checkRes.ok) {
        const err = await checkRes.json().catch(() => ({}));
        toast({ title: 'Check failed', description: err?.message || 'Could not verify project. Please try again.', variant: 'destructive' });
        return;
      }

      const store = useOrchestrationStore.getState();
      const runId = store.ensureRun();
      
      store.addEvent({ runId, type: 'AGENT_STARTED', agentId: 'decomp', timestamp: new Date().toISOString(), message: 'Decomposing into epics...' });
      await runPipeline.mutateAsync({ step: 'decompose' });
      store.addEvent({ runId, type: 'AGENT_COMPLETED', agentId: 'decomp', timestamp: new Date().toISOString(), message: 'Decomposition complete.' });
      
      toast({
        title: "Baseline Locked",
        description: "PRD v1.0 has been frozen.",
      });
      setStep(4);
    } catch (err: any) {
      const isNotFound = err?.status === 404 || err?.message?.toLowerCase().includes('not found');
      if (isNotFound) {
        resetWizard();
        setStep(1);
        toast({
          title: 'Project not found',
          description: 'The server may have restarted and your project data was lost. Please start a new project from Step 1.',
          variant: 'destructive',
        });
      } else {
        const msg = err?.message || 'Please try again.';
        toast({ title: 'Lock failed', description: msg, variant: 'destructive' });
        console.error('[Lock Baseline]', err);
      }
    } finally {
      setLoadingOperation('lock-baseline', false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground" data-testid="text-step-title">Review and download PRD or HLD before locking the baseline.</p>
      </div>

      <Tabs value={previewTab} onValueChange={(v) => setPreviewTab(v as 'prd' | 'hld')} className="w-full max-w-xs">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="prd">PRD</TabsTrigger>
          <TabsTrigger value="hld">HLD</TabsTrigger>
        </TabsList>
      </Tabs>

      <Card className="grid h-[500px] min-h-0 grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-muted/10 border-muted">
        <div className="p-4 border-b flex justify-between items-center bg-card rounded-t-lg">
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleDownload('PDF')}
              disabled={downloadingFormat !== null}
              data-testid="button-download-pdf"
            >
              {downloadingFormat === 'pdf' ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Download className="w-4 h-4 mr-2" />
              )}
              PDF
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleDownload('DOCX')}
              disabled={downloadingFormat !== null}
              data-testid="button-download-docx"
            >
              {downloadingFormat === 'docx' ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Download className="w-4 h-4 mr-2" />
              )}
              DOCX
            </Button>
          </div>
          <div className="text-xs font-mono text-muted-foreground">
            {project?.name || 'Untitled Project'}
          </div>
        </div>
        <div
          className="prd-preview-scroll h-full min-h-0 max-h-full overflow-y-scroll overflow-x-hidden overscroll-y-contain bg-white p-8 text-black font-serif shadow-inner [scrollbar-gutter:stable] touch-pan-y"
          style={{ minHeight: 0, height: '100%' }}
          data-testid="prd-preview-scroll"
          tabIndex={0}
          role="region"
          aria-label="PRD document preview"
        >
          <div className="max-w-4xl mx-auto space-y-6 w-full">
            <h1 className="text-3xl font-bold border-b pb-4">
              {previewTab === 'hld' ? 'High-Level Design Document' : 'Product Requirements Document'}
            </h1>
            <div className="space-y-4">
              {sections.map((section) => (
                <div key={section.id}>
                  <h2 className="text-xl font-semibold">{section.title}</h2>
                  <PreviewSectionContent
                    content={
                      section.id === 's1'
                        ? applyDocumentHeaderUiDefaults(section.content ?? '', documentHeaderAuthor, project?.createdAt)
                        : (section.content ?? '')
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </Card>

      <div className="flex justify-end pt-4">
        <Button size="lg" onClick={handleLock} disabled={isLocking} className="gap-2" data-testid="button-lock">
          {isLocking ? (
            <><Loader2 className="w-4 h-4 animate-spin" /> Locking Baseline...</>
          ) : (
            <><Lock className="w-4 h-4" /> Lock Baseline & Proceed</>
          )}
        </Button>
      </div>
    </div>
  );
}
