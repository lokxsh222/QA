import React, { useState, useEffect, useMemo } from 'react';
import { diffWordsWithSpace } from 'diff';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useUserStore } from '@/core-api/redux/userStore';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { useProject } from '@/core-ui/hooks/useProject';
import { useScopeCreepContext } from '@/core-ui/hooks/useScopeCreepContext';
import { useWorkflowStepBusy } from '@/core-ui/hooks/useWorkflowStepBusy';
import { isScopeCreepWorkflowPath } from '@/core-ui/routes';
import { isIncrementalPrdSection, type ScopeCreepFilter } from '@/core-ui/utils/scopeCreepUtils';
import { ScopeCreepFilterTabs } from '@/core-ui/components/molecules/scope-creep/ScopeCreepFilterTabs';
import { IncrementalBadge } from '@/core-ui/components/molecules/scope-creep/IncrementalBadge';
import { BaselineBadge } from '@/core-ui/components/molecules/scope-creep/BaselineBadge';
import { useToast } from '@/core-ui/hooks/use-toast';
import { applyDocumentHeaderUiDefaults } from '@/core-ui/constants/documentHeaderDefaults';
import { CODE_CONTEXT_SECTION_ID, HLD_CODE_CONTEXT_SECTION_ID } from '@shared/codeContext';
import { PRD_MANDATORY_SECTIONS, PRD_UI_SECTION, HLD_MANDATORY_SECTIONS, mergeMandatorySections } from '@shared/documentSections';
import { Tabs, TabsList, TabsTrigger } from '@/core-ui/components/atoms/ui/tabs';
import { apiFetchInit } from '@/core-api/api/axiosInstance';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/core-ui/components/atoms/ui/card';
import { Badge } from '@/core-ui/components/atoms/ui/badge';
import { ArrowRight, FileCheck, RefreshCw, AlertCircle, Loader2, Sparkles, Send, X, ChevronLeft, ChevronRight, Undo2, Copy, Check } from 'lucide-react';
import { Textarea } from '@/core-ui/components/atoms/ui/textarea';
import MermaidDiagram from '@/core-ui/components/molecules/MermaidDiagram';
import { parseContentWithMermaidSegments } from '@/core-ui/utils/mermaidPrdExport';
import { Input } from '@/core-ui/components/atoms/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/core-ui/components/atoms/ui/dialog";

// Helper function to extract Mermaid code blocks from text
function extractMermaidBlocks(content: string): { text: string; mermaidBlocks: string[] } {
  const mermaidRegex = /```mermaid\s*([\s\S]*?)```/g;
  const mermaidBlocks: string[] = [];
  let match;
  
  while ((match = mermaidRegex.exec(content)) !== null) {
    mermaidBlocks.push(match[1].trim());
  }
  
  // Remove mermaid blocks from text
  const text = content.replace(mermaidRegex, '').trim();
  
  return { text, mermaidBlocks };
}

// ─── Markdown Table Renderer ─────────────────────────────────────────────────
// Split raw text into table and non-table segments so pipe tables render properly
function splitTextByTables(text: string): Array<{ type: 'text' | 'table'; content: string }> {
  const parts: Array<{ type: 'text' | 'table'; content: string }> = [];
  const lines = text.split('\n');
  let currentLines: string[] = [];
  let inTable = false;
  const isTableLine = (l: string) => {
    const t = l.trim();
    return t.startsWith('|') && t.endsWith('|') && t.split('|').length > 2;
  };
  for (const line of lines) {
    const tableNow = isTableLine(line);
    if (tableNow !== inTable) {
      if (currentLines.length > 0) {
        parts.push({ type: inTable ? 'table' : 'text', content: currentLines.join('\n') });
        currentLines = [];
      }
      inTable = tableNow;
    }
    currentLines.push(line);
  }
  if (currentLines.length > 0) parts.push({ type: inTable ? 'table' : 'text', content: currentLines.join('\n') });
  return parts;
}

/** Gold accent for newly merged PRD content (clarifications, AI edit); visible on light and dark tables. */
const NEW_CONTENT_GOLD = {
  rowBg: 'bg-[#E8B867]/14',
  cellText: 'text-[#E8B867]',
  cellFont: 'font-medium',
} as const;

function MarkdownTable({ content, highlightNewRows, oldContent }: { content: string; highlightNewRows?: boolean; oldContent?: string }) {
  const lines = content.trim().split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) return null;
  const parseRow = (line: string) => line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
  const isSep = (line: string) => /^[\|\s\-:]+$/.test(line);
  const headers = parseRow(lines[0]);
  const startIdx = lines.length > 1 && isSep(lines[1]) ? 2 : 1;
  const rows = lines.slice(startIdx).filter(l => l.includes('|')).map(parseRow);
  
  // Determine which rows are new if we have old content
  let newRowIndices = new Set<number>();
  if (highlightNewRows && oldContent) {
    const oldLines = oldContent.trim().split('\n').map(l => l.trim()).filter(Boolean);
    const oldStartIdx = oldLines.length > 1 && isSep(oldLines[1]) ? 2 : 1;
    const oldRows = oldLines.slice(oldStartIdx).filter(l => l.includes('|'));
    const oldRowCount = oldRows.length;
    // Mark rows beyond the old count as new
    for (let i = oldRowCount; i < rows.length; i++) {
      newRowIndices.add(i);
    }
  }
  
  return (
    <div className="overflow-x-auto rounded-lg border border-border/50 my-1">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr>
            {headers.map((h, i) => (
              <th key={i} className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground bg-muted/40 border-b border-border/50 whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => {
            const isNewRow = newRowIndices.has(ri);
            return (
              <tr key={ri} className={isNewRow ? NEW_CONTENT_GOLD.rowBg : (ri % 2 === 1 ? 'bg-muted/10' : '')}>
                {row.map((cell, ci) => (
                  <td key={ci} className={`px-3 py-2 text-xs border-b border-border/20 align-top ${isNewRow ? `${NEW_CONTENT_GOLD.cellText} ${NEW_CONTENT_GOLD.cellFont}` : 'text-muted-foreground'}`}>
                    {cell}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function normNl(s: string): string {
  return s.replace(/\r\n/g, '\n');
}

const AI_ADDED_PARAGRAPH_CLASS =
  'text-sm text-[#E8B867] whitespace-pre-wrap [overflow-wrap:anywhere] font-medium';
const DEFAULT_PARAGRAPH_CLASS = 'text-sm text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]';

function renderTableOrParagraphs(
  rawText: string,
  paragraphClassName: string,
  keyPrefix: string
): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  splitTextByTables(rawText).forEach((part, i) => {
    if (part.type === 'table') {
      out.push(<MarkdownTable key={`${keyPrefix}-t-${i}`} content={part.content} />);
    } else if (part.content.trim()) {
      out.push(
        <p key={`${keyPrefix}-p-${i}`} className={paragraphClassName}>
          {part.content.trim()}
        </p>
      );
    }
  });
  return out;
}

/** How to emphasize AI-changed plain text (no mermaid): suffix append, or word-diff vs previous plain. */
type SectionAiPlainHighlight =
  | { kind: 'suffix'; suffix: string }
  | { kind: 'diff'; oldPlain: string; newPlain: string };

/** Highlight for section body from raw markdown before/after (same rules as AI Edit). */
function computeAiPlainHighlightForSectionContent(
  oldFull: string,
  newFull: string
): SectionAiPlainHighlight | null {
  if (newFull === oldFull) return null;
  const { text: oldPlain } = extractMermaidBlocks(oldFull);
  const { text: newPlain } = extractMermaidBlocks(newFull);
  const no = normNl(oldPlain);
  const nn = normNl(newPlain);
  
  // Check if content contains tables - if so, always use 'diff' mode to preserve table structure
  const hasTable = nn.split('\n').some(line => {
    const trimmed = line.trim();
    return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.split('|').length > 2;
  });
  
  if (!no.trim() && nn.trim()) {
    // For tables, even if old content is empty, use 'diff' to ensure proper table rendering
    if (hasTable) {
      return { kind: 'diff', oldPlain: no, newPlain: nn };
    }
    return { kind: 'suffix', suffix: nn };
  }
  if (nn.startsWith(no) && nn.length > no.length) {
    // For tables, use 'diff' instead of 'suffix' to keep table structure intact
    if (hasTable) {
      return { kind: 'diff', oldPlain: no, newPlain: nn };
    }
    return { kind: 'suffix', suffix: nn.slice(no.length) };
  }
  return { kind: 'diff', oldPlain: no, newPlain: nn };
}

function mergeQualityRefineHighlights(
  prev: Record<string, SectionAiPlainHighlight>,
  beforeSnapshot: { id: string; content: string }[],
  afterSections: { id: string; content?: string | null }[] | null | undefined
): Record<string, SectionAiPlainHighlight> {
  const next = { ...prev };
  for (const { id, content: oldFull } of beforeSnapshot) {
    const newSec = afterSections?.find((x) => x.id === id);
    const newFull = typeof newSec?.content === 'string' ? newSec.content : '';
    const h = computeAiPlainHighlightForSectionContent(oldFull, newFull);
    if (h) next[id] = h;
  }
  return next;
}

/** Renders newPlain with only inserted/changed words in theme primary (vs oldPlain). Respects table formatting. */
function renderPlainTextDiff(oldPlain: string, newPlain: string): React.ReactNode {
  const newNorm = normNl(newPlain);
  const oldNorm = normNl(oldPlain);
  
  // Check if newPlain contains tables - if so, render with table formatting instead of word-diff
  const hasTable = newNorm.split('\n').some(line => {
    const trimmed = line.trim();
    return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.split('|').length > 2;
  });
  
  if (hasTable) {
    // Per-table old content so "new rows" compare works when a section has multiple tables
    const oldTables = splitTextByTables(oldNorm).filter((p) => p.type === 'table').map((p) => p.content);
    let oldTableIdx = 0;
    return (
      <div className="space-y-4">
        {splitTextByTables(newNorm).map((part, i) => {
          if (part.type === 'table') {
            const oldTableContent = oldTables[oldTableIdx] ?? '';
            oldTableIdx += 1;
            return (
              <MarkdownTable
                key={`diff-t-${i}`}
                content={part.content}
                highlightNewRows={true}
                oldContent={oldTableContent}
              />
            );
          } else if (part.content.trim()) {
            return (
              <p key={`diff-p-${i}`} className="text-sm text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">
                {part.content.trim()}
              </p>
            );
          }
          return null;
        })}
      </div>
    );
  }
  
  // For non-table content, use word-by-word diff highlighting
  const parts = diffWordsWithSpace(oldNorm, newNorm);
  return (
    <div className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed">
      {parts.map((part, i) => {
        if (part.removed) return null;
        const key = `dw-${i}`;
        if (part.added) {
          return (
            <span
              key={key}
              className="text-[#E8B867] rounded-sm bg-[#E8B867]/12 ring-1 ring-[#E8B867]/30 px-0.5"
            >
              {part.value}
            </span>
          );
        }
        return (
          <span key={key} className="text-muted-foreground">
            {part.value}
          </span>
        );
      })}
    </div>
  );
}

// Component to render section content with Mermaid support
function SectionContent({
  content,
  sectionId,
  autoGenerateAssets,
  aiPlainHighlight,
  regenerateFullGreen,
}: {
  content: string;
  sectionId?: string;
  autoGenerateAssets?: boolean;
  aiPlainHighlight?: SectionAiPlainHighlight;
  /** After Refine & Regenerate, emphasize all section bodies briefly (theme primary / brand). */
  regenerateFullGreen?: boolean;
}) {
  const { text, mermaidBlocks } = extractMermaidBlocks(content);
  const nt = normNl(text);

  const diagramWrapClass =
    regenerateFullGreen || aiPlainHighlight
      ? 'border border-[#E8B867]/35 rounded-lg p-4 bg-[#E8B867]/8'
      : 'border border-zinc-300/80 dark:border-zinc-500/50 rounded-lg p-4 bg-white dark:bg-zinc-100 shadow-sm';

  // Special handling for Section 10 when auto-generate is disabled (count diagrams in order)
  const isSection10 = sectionId === 's10';

  // Word-diff on plain text: keep "all text then all diagrams" so diff math stays valid
  if (aiPlainHighlight?.kind === 'diff') {
    const { oldPlain, newPlain } = aiPlainHighlight;
    if (normNl(nt) === normNl(newPlain)) {
      // Check if content has tables - if so, use table-aware diff rendering
      const hasTable = newPlain.split('\n').some(line => {
        const trimmed = line.trim();
        return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.split('|').length > 2;
      });
      
      if (hasTable) {
        // For tables, render with table structure (renderPlainTextDiff handles tables properly)
        return (
          <div className="space-y-4">
            {renderPlainTextDiff(oldPlain, newPlain)}
            {mermaidBlocks.map((block, idx) => (
              <div key={idx} className={diagramWrapClass}>
                <MermaidDiagram chart={block} appearance="light" />
              </div>
            ))}
          </div>
        );
      }
      
      return (
        <div className="space-y-4">
          {renderPlainTextDiff(oldPlain, newPlain)}
          {mermaidBlocks.map((block, idx) => (
            <div key={idx} className={diagramWrapClass}>
              <MermaidDiagram chart={block} appearance="light" />
            </div>
          ))}
        </div>
      );
    }
  }

  // Suffix highlight: base/add split is plain-text only; diagrams follow the highlighted block
  if (aiPlainHighlight?.kind === 'suffix') {
    const ns = normNl(aiPlainHighlight.suffix);
    if (ns.length > 0 && nt.endsWith(ns)) {
      const baseNorm = nt.slice(0, nt.length - ns.length);
      const addedNorm = ns;
      
      // Check if the full content contains tables - if so, render the entire content as a table
      // instead of splitting it (which would break table structure)
      const hasTable = nt.split('\n').some(line => {
        const trimmed = line.trim();
        return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.split('|').length > 2;
      });
      
      if (hasTable) {
        // For tables with suffix additions, highlight the new rows (per table when multiple exist)
        const oldTables = splitTextByTables(baseNorm).filter((p) => p.type === 'table').map((p) => p.content);
        let suffixTableIdx = 0;
        return (
          <div className="space-y-4">
            {splitTextByTables(nt).map((part, i) => {
              if (part.type === 'table') {
                const oldTableContent = oldTables[suffixTableIdx] ?? '';
                suffixTableIdx += 1;
                return (
                  <MarkdownTable
                    key={`suffix-t-${i}`}
                    content={part.content}
                    highlightNewRows={true}
                    oldContent={oldTableContent}
                  />
                );
              } else if (part.content.trim()) {
                return (
                  <p key={`suffix-p-${i}`} className="text-sm text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {part.content.trim()}
                  </p>
                );
              }
              return null;
            })}
            {mermaidBlocks.map((block, idx) => (
              <div key={idx} className={diagramWrapClass}>
                <MermaidDiagram chart={block} appearance="light" />
              </div>
            ))}
          </div>
        );
      }
      
      return (
        <div className="space-y-4">
          <div className="space-y-4">
            {baseNorm.trim()
              ? renderTableOrParagraphs(baseNorm, DEFAULT_PARAGRAPH_CLASS, 'base')
              : null}
            {addedNorm.trim() ? (
              <div className="rounded-md border border-[#E8B867]/35 bg-[#E8B867]/10 px-2.5 py-2 space-y-3 mt-1">
                {renderTableOrParagraphs(addedNorm, AI_ADDED_PARAGRAPH_CLASS, 'add')}
              </div>
            ) : null}
          </div>
          {mermaidBlocks.map((block, idx) => (
            <div key={idx} className={diagramWrapClass}>
              <MermaidDiagram chart={block} appearance="light" />
            </div>
          ))}
        </div>
      );
    }
  }

  // Default: interleave text and diagrams so each ```mermaid``` sits under its preceding headings
  const segments = parseContentWithMermaidSegments(content);
  const mermaidCount = segments.filter((s) => s.type === 'mermaid').length;
  const showDisabledMessage = isSection10 && autoGenerateAssets === false && mermaidCount === 0;

  return (
    <div className="space-y-4">
      {segments.map((seg, idx) => {
        if (seg.type === 'text') {
          if (!seg.content.trim()) return null;
          const paraClass = regenerateFullGreen ? AI_ADDED_PARAGRAPH_CLASS : DEFAULT_PARAGRAPH_CLASS;
          const nodes = renderTableOrParagraphs(seg.content, paraClass, `seg-${idx}`);
          if (!nodes.length) return null;
          if (regenerateFullGreen) {
            return (
              <div key={`t-${idx}`} className="rounded-md border border-[#E8B867]/40 bg-[#E8B867]/10 px-3 py-2 space-y-4">
                {nodes}
              </div>
            );
          }
          return <React.Fragment key={`t-${idx}`}>{nodes}</React.Fragment>;
        }
        return (
          <div key={`m-${idx}`} className={diagramWrapClass}>
            <MermaidDiagram chart={seg.content} appearance="light" />
          </div>
        );
      })}
      {showDisabledMessage && (
        <div className="flex items-start gap-3 p-4 border border-primary/20 rounded-lg bg-primary/5">
          <div className="flex-shrink-0 mt-0.5">
            <svg className="w-5 h-5 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <div className="flex-1 text-sm">
            <p className="font-semibold text-primary mb-1">Auto-generate Assets is Disabled</p>
            <p className="text-primary/80">
              Visual diagrams are not generated because the "Auto-generate Assets" toggle was turned off during project setup. 
              To enable diagram generation, create a new project with the toggle enabled.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

// Compute UI-specific clarification questions when s15 has missing fields
function computeUiClarifications(s15Content: string): any[] {
  if (!s15Content || !s15Content.trim()) {
    return [
      { issue: 'No brand logo information was found in the uploaded documents. Do you have a brand logo? Please provide a URL or description, or indicate if one needs to be created.', section_id: 's15' },
      { issue: 'No brand color palette was found. What are the primary brand colors? Please provide hex codes (e.g. #FF6B00) or describe the color scheme.', section_id: 's15' },
      { issue: 'No typography specification was found. What font family should the UI use? (e.g. Inter, Poppins, Roboto, or your brand font)', section_id: 's15' },
      { issue: 'Is there an existing design system or component library to follow? (e.g. shadcn/ui, Material UI, Ant Design, or a custom system)', section_id: 's15' },
      { issue: 'Should the UI support Dark Mode, Light Mode, or both? Please specify the preferred theme mode.', section_id: 's15' },
    ];
  }
  const lower = s15Content.toLowerCase();
  const missing: any[] = [];
  if (!lower.includes('logo') && !lower.includes('brand mark') && !lower.includes('icon'))
    missing.push({ issue: 'Is a brand logo available for the UI? If yes, please provide the URL or description.', section_id: 's15' });
  if (!lower.includes('#') && !lower.includes('hex') && !lower.includes('color') && !lower.includes('colour') && !lower.includes('palette'))
    missing.push({ issue: 'No specific brand colors were identified. What are the primary brand colors? Please provide hex codes.', section_id: 's15' });
  if (!lower.includes('font') && !lower.includes('typeface') && !lower.includes('typography'))
    missing.push({ issue: 'No typography specification found. What font should be used for the UI?', section_id: 's15' });
  if (!lower.includes('design system') && !lower.includes('component library') && !lower.includes('material') && !lower.includes('shadcn'))
    missing.push({ issue: 'No design system or component library was mentioned. Is there one to follow?', section_id: 's15' });
  return missing;
}

export default function Step3_PRDStructuring() {
  const { isScopeCreepMode, baseline, baselineSets } = useScopeCreepContext();
  const showScopeCreepUi = isScopeCreepMode;
  const [prdTab, setPrdTab] = useState<ScopeCreepFilter>('all');
  const [documentTab, setDocumentTab] = useState<'prd' | 'hld'>('prd');
  const setStep = useWizardStore((state) => state.setStep);
  const generateUiPrompt = useWizardStore((state) => state.toggles.generateUiPrompt);
  const { project, refineQuality, refineSection, regeneratePrd, updateProject } = useProject();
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

  // Set createdBy only when creating a new project (no createdBy yet)
  useEffect(() => {
    if (!project?.id || !documentHeaderAuthor) return;
    if (project.createdBy) return;
    updateProject.mutate({ createdBy: documentHeaderAuthor });
  }, [project?.id, project?.createdBy, documentHeaderAuthor, updateProject]);

  // --- Clarification state ---
  const [clarificationAnswers, setClarificationAnswers] = useState<Record<number, string>>({});
  const [activeClarificationIdx, setActiveClarificationIdx] = useState(0);
  const [copiedClarifications, setCopiedClarifications] = useState(false);

  // --- Regenerate modal state ---
  const [showRegenerateModal, setShowRegenerateModal] = useState(false);
  const [regenerateRequirements, setRegenerateRequirements] = useState('');
  const [isRegenerating, setIsRegenerating] = useState(false);

  // --- Other state ---
  const [isRefining, setIsRefining] = useState(false);
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [sectionPrompt, setSectionPrompt] = useState('');
  const [refiningSectionId, setRefiningSectionId] = useState<string | null>(null);
  // Undo history: stores previous content per section (one level deep)
  const [sectionHistory, setSectionHistory] = useState<Record<string, string>>({});
  const [qualityHistory, setQualityHistory] = useState<Record<string, any>>({});
  const [undoingSectionId, setUndoingSectionId] = useState<string | null>(null);
  const [uiPromptOpen, setUiPromptOpen] = useState(false);
  const [aiPlainHighlightBySection, setAiPlainHighlightBySection] = useState<Record<string, SectionAiPlainHighlight>>({});
  /** Brief full-body primary emphasis on all sections after Refine & Regenerate. */
  const [regenerateFullGreen, setRegenerateFullGreen] = useState(false);

  useWorkflowStepBusy(
    isRefining ||
      isRegenerating ||
      refiningSectionId != null ||
      undoingSectionId != null ||
      refineQuality.isPending ||
      refineSection.isPending ||
      regeneratePrd.isPending
  );

  useEffect(() => {
    if (!regenerateFullGreen) return;
    const id = window.setTimeout(() => setRegenerateFullGreen(false), 90_000);
    return () => clearTimeout(id);
  }, [regenerateFullGreen]);

  // Keep highlights visible (don't auto-clear) so users can see what changed

  // Keep-alive: periodically ping the project endpoint to prevent stale sessions
  useEffect(() => {
    const projectId = useWizardStore.getState().projectId;
    if (!projectId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const keepAlive = async () => {
      try {
        await fetch(`/api/projects/${projectId}`, apiFetchInit());
      } catch {}
      timer = setTimeout(keepAlive, 120000);
    };
    timer = setTimeout(keepAlive, 120000);
    return () => { if (timer) clearTimeout(timer); };
  }, []);

  const rawSections = project?.prdSections || [];
  const rawHldSections = project?.hldSections || [];

  const MANDATORY_SECTIONS = [
    ...PRD_MANDATORY_SECTIONS,
    ...(generateUiPrompt ? [PRD_UI_SECTION] : []),
  ];

  const sections = mergeMandatorySections(rawSections, MANDATORY_SECTIONS);
  const hldSections = mergeMandatorySections(rawHldSections, HLD_MANDATORY_SECTIONS);

  const incrementalPrdSections = useMemo(
    () => sections.filter((s) => isIncrementalPrdSection(s, baseline?.prdSections)),
    [sections, baseline?.prdSections],
  );
  const existingPrdSections = useMemo(
    () => sections.filter((s) => !isIncrementalPrdSection(s, baseline?.prdSections)),
    [sections, baseline?.prdSections],
  );
  const visiblePrdSections = useMemo(() => {
    const withoutUiSection = sections.filter((s) => s.id !== 's15');
    if (!showScopeCreepUi) return withoutUiSection;
    if (prdTab === 'new') return incrementalPrdSections.filter((s) => s.id !== 's15');
    if (prdTab === 'existing') return existingPrdSections.filter((s) => s.id !== 's15');
    return withoutUiSection;
  }, [sections, showScopeCreepUi, prdTab, incrementalPrdSections, existingPrdSections]);

  const visibleDocumentSections = useMemo(() => {
    if (documentTab === 'hld' && !showScopeCreepUi) return hldSections;
    return visiblePrdSections;
  }, [documentTab, showScopeCreepUi, hldSections, visiblePrdSections]);

  const s15Section = sections.find((s) => s.id === 's15');
  const s15IsIncremental = Boolean(
    s15Section && isIncrementalPrdSection(s15Section, baseline?.prdSections),
  );
  const showS15Section =
    generateUiPrompt &&
    Boolean(s15Section) &&
    (!showScopeCreepUi || prdTab !== 'new' || s15IsIncremental);

  const qualityData = (project as any)?.qualityData;
  const qualityScore = qualityData?.qualityScore ?? 0;
  const clarity = qualityData?.clarity ?? 'Pending';
  const completeness = qualityData?.completeness ?? 'Pending';
  const baseClarifications = qualityData?.clarifications ?? [];
  const warnings: string[] = qualityData?.warnings ?? [];
  const suggestions = qualityData?.suggestions ?? [];

  // Agent clarifications + optional UI Foundation gaps — separate from AI Suggestions card
  const s15Content = sections.find(s => s.id === 's15')?.content || '';
  const uiClarifications = generateUiPrompt ? computeUiClarifications(s15Content) : [];
  const clarifications = [...baseClarifications, ...uiClarifications];

  useEffect(() => {
    setActiveClarificationIdx((i) => {
      if (clarifications.length === 0) return 0;
      return Math.min(i, clarifications.length - 1);
    });
  }, [clarifications.length]);

  // Get config for auto-generate assets toggle state
  const projectConfig = (project as any)?.config;
  const autoGenerateAssets = projectConfig?.autoGenerateAssets ?? true;
  const codeAwareWorkflow = projectConfig?.codeAwareWorkflow ?? false;
  const codeContextSection = rawHldSections.find((s) => s.id === HLD_CODE_CONTEXT_SECTION_ID)
    ?? rawSections.find((s) => s.id === CODE_CONTEXT_SECTION_ID);

  // Helpers
  const getClarificationIssue = (c: any): string => {
    if (typeof c === 'string') return c;
    if (typeof c === 'object' && c !== null) return c.issue || String(c);
    return String(c);
  };



  const getClarificationSection = (c: any): string | null => {
    if (typeof c === 'object' && c !== null) return c.section_id || null;
    return null;
  };

  const getClarificationSeverity = (c: any): 'critical' | 'major' | 'minor' | null => {
    if (typeof c === 'object' && c !== null && c.severity) return c.severity as 'critical' | 'major' | 'minor';
    return null;
  };

  const answeredCount = Object.keys(clarificationAnswers).filter(k => clarificationAnswers[Number(k)]?.trim()).length;

  /** True while PRD quality refine is in flight (clarifications or apply-suggestions). */
  const qualityAgentBusy = isRefining || refineQuality.isPending;
  /** Lock clarification carousel while quality is busy; suggestions card uses the same busy flag for apply. */
  const classificationPanelLocked = qualityAgentBusy;

  const handleCopyAllClarifications = () => {
    const text = clarifications
      .map((c: any, i: number) => {
        const issue = getClarificationIssue(c);
        const sectionId = getClarificationSection(c);
        return `Q${i + 1}${sectionId ? ` [${sectionId}]` : ''}: ${issue}`;
      })
      .join('\n\n');
    navigator.clipboard.writeText(text).then(() => {
      setCopiedClarifications(true);
      setTimeout(() => setCopiedClarifications(false), 2000);
    });
  };

  // Update answer for a clarification
  const updateClarificationAnswer = (idx: number, value: string) => {
    setClarificationAnswers((prev) => ({ ...prev, [idx]: value }));
  };

  // --- Handlers ---
  const handleSubmitClarifications = async () => {
    if (answeredCount === 0) return;

    setIsRefining(true);
    try {
      const store = useOrchestrationStore.getState();
      const runId = store.ensureRun();
      store.addEvent({ runId, type: 'AGENT_STARTED', agentId: 'quality', timestamp: new Date().toISOString(), message: 'Processing clarification answers...' });

      // Build clarification text with question-answer pairs
      const lines = Object.entries(clarificationAnswers)
        .filter(([_, answer]) => answer?.trim())
        .map(([idx, answer]) => {
          const c = clarifications[Number(idx)];
          const issue = getClarificationIssue(c);
          const section = getClarificationSection(c);
          return `- Question: "${issue}"${section ? ` (Section: ${section})` : ''}\n  Answer: ${answer.trim()}`;
        });

      const clarificationText = `USER CLARIFICATION ANSWERS (apply these to improve the PRD quality):\n${lines.join('\n')}\n\nPlease factor these answers into the PRD evaluation, REMOVE these clarifications from the output since they are now resolved, and INCREASE the quality score accordingly.`;

      const prdBeforeSnapshot = sections.map((s) => ({ id: s.id, content: s.content ?? '' }));
      const updatedProject = await refineQuality.mutateAsync({
        clarification: clarificationText,
        createdBy: documentHeaderAuthor,
      });
      setAiPlainHighlightBySection((prev) =>
        mergeQualityRefineHighlights(prev, prdBeforeSnapshot, updatedProject?.prdSections)
      );

      store.addEvent({ runId, type: 'AGENT_COMPLETED', agentId: 'quality', timestamp: new Date().toISOString(), message: 'Clarifications processed successfully.' });

      // Clear answered clarifications
      setClarificationAnswers({});
      setActiveClarificationIdx(0);
    } catch (e: any) {
      console.error('Submit clarifications failed:', e);
      const store = useOrchestrationStore.getState();
      const runId = store.ensureRun();
      store.addEvent({ runId, type: 'RUN_FAILED', agentId: 'quality', timestamp: new Date().toISOString(), message: e?.message || 'Clarification submission failed' });
      toast({ title: 'Clarification submission failed', description: e?.message || 'Please try again.', variant: 'destructive' });
    } finally {
      setIsRefining(false);
    }
  };

  // Handle Refine & Regenerate modal submission
  const handleRegeneratePrd = async () => {
    if (!regenerateRequirements.trim()) return;

    setIsRegenerating(true);
    try {
      const store = useOrchestrationStore.getState();
      const runId = store.ensureRun();
      store.addEvent({ runId, type: 'AGENT_STARTED', agentId: 'struct', timestamp: new Date().toISOString(), message: 'Regenerating PRD with new requirements...' });

      await regeneratePrd.mutateAsync({
        requirements: regenerateRequirements,
        createdBy: documentHeaderAuthor,
        documentType: documentTab,
      });

      store.addEvent({ runId, type: 'AGENT_COMPLETED', agentId: 'struct', timestamp: new Date().toISOString(), message: 'PRD regenerated successfully.' });

      setShowRegenerateModal(false);
      setRegenerateRequirements('');
      setClarificationAnswers({});
      setAiPlainHighlightBySection({});
      setRegenerateFullGreen(true);
      toast({ title: documentTab === 'hld' ? 'HLD regenerated' : 'PRD regenerated', description: 'All sections have been updated.' });
    } catch (e: any) {
      console.error('Regenerate PRD failed:', e);
      const store = useOrchestrationStore.getState();
      const runId = store.ensureRun();
      store.addEvent({ runId, type: 'RUN_FAILED', agentId: 'struct', timestamp: new Date().toISOString(), message: e?.message || 'Regeneration failed' });
      toast({ title: 'Regeneration failed', description: e?.message || 'Please try again.', variant: 'destructive' });
    } finally {
      setIsRegenerating(false);
    }
  };

  const handleAiEdit = (sectionId: string) => {
    setEditingSectionId(sectionId);
    setSectionPrompt('');
  };

  const handleCancelEdit = () => {
    setEditingSectionId(null);
    setSectionPrompt('');
  };

  const handleSubmitSectionPrompt = async (sectionId: string) => {
    if (!sectionPrompt.trim()) return;
    setRefiningSectionId(sectionId);
    try {
      // Save current content BEFORE refining so we can undo
      const activeSections = documentTab === 'hld' ? hldSections : sections;
      const currentSection = activeSections.find((s) => s.id === sectionId);
      if (currentSection?.content) {
        setSectionHistory((prev) => ({ ...prev, [sectionId]: currentSection.content }));
      }
      // Save current quality data so undo restores score + clarifications + suggestions
      if (qualityData) {
        setQualityHistory((prev) => ({ ...prev, [sectionId]: { ...qualityData } }));
      }

      const store = useOrchestrationStore.getState();
      const runId = store.ensureRun();
      store.addEvent({ runId, type: 'AGENT_STARTED', agentId: 'struct', timestamp: new Date().toISOString(), message: `Refining section: ${sectionId}` });

      const updatedProject = await refineSection.mutateAsync({
        sectionId,
        prompt: sectionPrompt,
        createdBy: documentHeaderAuthor,
      });

      const oldFull = currentSection?.content ?? '';
      const newFull =
        (documentTab === 'hld'
          ? updatedProject?.hldSections?.find((s: { id: string }) => s.id === sectionId)?.content
          : updatedProject?.prdSections?.find((s: { id: string }) => s.id === sectionId)?.content) ?? '';
      const highlight = computeAiPlainHighlightForSectionContent(oldFull, newFull);
      if (highlight) {
        setAiPlainHighlightBySection((prev) => ({ ...prev, [sectionId]: highlight }));
      }

      store.addEvent({ runId, type: 'AGENT_COMPLETED', agentId: 'struct', timestamp: new Date().toISOString(), message: `Section ${sectionId} refined successfully.` });
      setEditingSectionId(null);
      setSectionPrompt('');
      toast({ title: 'Section updated', description: `${activeSections.find(s => s.id === sectionId)?.title || sectionId} has been refined.` });
    } catch (e: any) {
      console.error('Section refinement failed:', e);
      const store = useOrchestrationStore.getState();
      const runId = store.ensureRun();
      store.addEvent({ runId, type: 'RUN_FAILED', agentId: 'struct', timestamp: new Date().toISOString(), message: e?.message || 'Section refinement failed' });
      toast({ title: 'AI Edit failed', description: e?.message || 'The agent could not process your request. Please try again.', variant: 'destructive' });
      // Clear history if refinement failed
      setSectionHistory((prev) => { const n = { ...prev }; delete n[sectionId]; return n; });
      setQualityHistory((prev) => { const n = { ...prev }; delete n[sectionId]; return n; });
    } finally {
      setRefiningSectionId(null);
    }
  };

  const handleUndoSection = async (sectionId: string) => {
    const previousContent = sectionHistory[sectionId];
    if (!previousContent) return;
    setUndoingSectionId(sectionId);
    try {
      const updatedSections = sections.map((s) =>
        s.id === sectionId ? { ...s, content: previousContent } : s
      );
      const updatePayload: any = { prdSections: updatedSections };
      // Restore previous quality data (score, clarifications, suggestions)
      const prevQuality = qualityHistory[sectionId];
      if (prevQuality) {
        updatePayload.qualityData = prevQuality;
      }
      await updateProject.mutateAsync(updatePayload);
      // Clear history entry after successful undo
      setSectionHistory((prev) => { const n = { ...prev }; delete n[sectionId]; return n; });
      setQualityHistory((prev) => { const n = { ...prev }; delete n[sectionId]; return n; });
      setAiPlainHighlightBySection((prev) => { const n = { ...prev }; delete n[sectionId]; return n; });
    } catch (e: any) {
      console.error('Undo failed:', e);
    } finally {
      setUndoingSectionId(null);
    }
  };

  const handleContinue = () => {
    setStep(3.5);
  };

  // 4-tier score styling: 90+ brand gold; others semantic warm/cool tiers (static classes for Tailwind)
  const scoreTierUi =
    qualityScore >= 90
      ? { card: 'border-[#E8B867]/35 bg-[#E8B867]/5', accent: 'text-[#E8B867]' }
      : qualityScore >= 80
        ? { card: 'border-yellow-500/25 bg-yellow-500/5', accent: 'text-yellow-500' }
        : qualityScore >= 70
          ? { card: 'border-orange-500/25 bg-orange-500/5', accent: 'text-orange-500' }
          : { card: 'border-red-500/25 bg-red-500/5', accent: 'text-red-400' };
  const scoreLabel = qualityScore >= 90 ? 'Excellent PRD' : qualityScore >= 80 ? 'Strong PRD' : qualityScore >= 70 ? 'Needs Improvement' : 'Weak PRD';
  const scoreHint = qualityScore >= 90 
    ? '' 
    : qualityScore >= 80 
      ? (clarifications.length > 0 ? 'Answer remaining clarifications or use AI Edit to reach 90+.' : 'Use AI Edit on sections to reach 90+.')
      : clarifications.length > 0 
        ? 'Answer the clarifications below to improve the score.' 
        : 'Use AI Edit on sections or Refine & Regenerate to add missing details.';

  /** Disable top actions and AI Edit while PRD quality / regenerate / section refine is in flight. */
  const primaryActionsDisabled =
    isRefining ||
    isRegenerating ||
    refineQuality.isPending ||
    refineSection.isPending ||
    regeneratePrd.isPending;
  const primaryActionsTitle = isRefining
    ? 'Applying clarifications or suggestions…'
    : refineQuality.isPending
      ? 'PRD quality refinement in progress…'
      : isRegenerating || regeneratePrd.isPending
        ? 'Regenerating PRD…'
        : refineSection.isPending
          ? 'Section refinement in progress…'
          : undefined;

  const sectionAiEditLocked =
    !!refiningSectionId || !!undoingSectionId || primaryActionsDisabled;

  return (
    <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500 w-full max-w-none">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <p className="text-sm text-muted-foreground" data-testid="text-step-title">
            {showScopeCreepUi
              ? 'Review PRD changes from new uploads only — baseline sections are hidden unless you switch tabs.'
              : documentTab === 'hld'
                ? 'Review and refine HLD technical sections. Quality score and clarifications apply to both PRD and HLD.'
                : 'Review PRD and HLD — use tabs to switch documents. Quality and clarifications are shared.'}
          </p>
        </div>
        <div className="flex gap-2">
          <Button 
            variant="outline" 
            onClick={() => setShowRegenerateModal(true)} 
            disabled={primaryActionsDisabled} 
            title={primaryActionsTitle}
            className="gap-2" 
            data-testid="button-refine"
          >
            <RefreshCw className="w-4 h-4" /> 
            Refine & Regenerate
          </Button>
          <Button onClick={handleContinue} disabled={primaryActionsDisabled} title={primaryActionsTitle} className="gap-2" data-testid="button-continue">
            Approve & Continue <ArrowRight className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <div className={`grid gap-4 w-full ${showScopeCreepUi ? 'grid-cols-1' : 'grid-cols-3'}`}>
        {/* Left Column - PRD Sections */}
        <div className={`space-y-3 ${showScopeCreepUi ? '' : 'col-span-2'}`} style={{ maxHeight: 'calc(100vh - 10rem)', overflowY: 'auto', scrollbarWidth: 'thin', scrollbarColor: 'rgba(255, 255, 255, 0.1) transparent' }}>
          {!showScopeCreepUi && (
            <Tabs value={documentTab} onValueChange={(v) => setDocumentTab(v as 'prd' | 'hld')} className="w-full">
              <TabsList className="grid w-full max-w-xs grid-cols-2">
                <TabsTrigger value="prd">PRD</TabsTrigger>
                <TabsTrigger value="hld">HLD</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {showScopeCreepUi && (
            <ScopeCreepFilterTabs
              value={prdTab}
              onChange={setPrdTab}
              newCount={
                incrementalPrdSections.filter((s) => s.id !== 's15').length +
                (s15IsIncremental ? 1 : 0)
              }
              existingCount={
                existingPrdSections.filter((s) => s.id !== 's15').length +
                (s15Section && !s15IsIncremental ? 1 : 0)
              }
            />
          )}
          {showScopeCreepUi && prdTab === 'new' && visiblePrdSections.length === 0 && !showS15Section && (
            <div className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground text-center">
              No PRD section changes detected from new uploads yet.
            </div>
          )}
          {visibleDocumentSections.map((section) => {
            const isEditing = editingSectionId === section.id;
            const isRefiningThis = refiningSectionId === section.id;
            const isBaselineSection = baselineSets.prdSections.has(section.id) &&
              !isIncrementalPrdSection(section, baseline?.prdSections);

            return (
              <Card key={section.id} data-testid={`card-section-${section.id}`} className={isEditing ? 'ring-1 ring-[#E8B867]/50' : ''}>
                <CardHeader className="py-3 bg-muted/20 flex flex-row items-center justify-between">
                  <CardTitle className="text-sm font-mono flex items-center gap-2 min-w-0">
                    <span className="truncate">{section.title}</span>
                    {showScopeCreepUi && (isBaselineSection ? <BaselineBadge /> : <IncrementalBadge />)}
                  </CardTitle>
                  <div className="flex items-center gap-1">
                    {/* Undo button — visible only when this section has history */}
                    {sectionHistory[section.id] && !isEditing && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleUndoSection(section.id)}
                        disabled={undoingSectionId === section.id}
                        className="gap-1.5 text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 h-7 px-2"
                        title="Undo last AI edit"
                      >
                        {undoingSectionId === section.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Undo2 className="w-3.5 h-3.5" />
                        )}
                        Undo
                      </Button>
                    )}
                    {!isEditing && section.id !== HLD_CODE_CONTEXT_SECTION_ID && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleAiEdit(section.id)}
                        disabled={sectionAiEditLocked}
                        title={sectionAiEditLocked ? primaryActionsTitle : undefined}
                        className="gap-1.5 text-[#E8B867] hover:text-[#F0CA85] hover:bg-[#E8B867]/10 h-7 px-2"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        AI Edit
                      </Button>
                    )}
                    {isEditing && !isRefiningThis && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={handleCancelEdit}
                        className="gap-1 text-muted-foreground hover:text-foreground h-7 px-2"
                      >
                        <X className="w-3.5 h-3.5" />
                        Cancel
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="py-4 space-y-3">
                  {section.content ? (
                    <SectionContent
                      content={
                        section.id === 's1'
                          ? applyDocumentHeaderUiDefaults(section.content, documentHeaderAuthor, project?.createdAt)
                          : section.content
                      }
                      sectionId={section.id}
                      autoGenerateAssets={autoGenerateAssets}
                      aiPlainHighlight={aiPlainHighlightBySection[section.id]}
                      regenerateFullGreen={regenerateFullGreen}
                    />
                  ) : (
                    <div className="flex items-center gap-2 py-2 px-3 rounded-md bg-red-500/5 border border-red-500/20">
                      <AlertCircle className="w-4 h-4 text-red-400 flex-shrink-0" />
                      <p className="text-sm text-red-400/80 italic">This section is missing — add content to improve the quality score.</p>
                    </div>
                  )}
                  {isEditing && (
                    <div className="pt-2 border-t border-border/50 space-y-2 animate-in fade-in slide-in-from-top-2 duration-300">
                      <div className="flex items-center gap-2 text-xs text-[#E8B867]">
                        <Sparkles className="w-3 h-3" />
                        <span>Describe how you want to modify this section</span>
                      </div>
                      <div className="flex gap-2">
                        <Input
                          placeholder="E.g. Add, rephrase, or shorten the details as required."
                          value={sectionPrompt}
                          onChange={(e) => setSectionPrompt(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              handleSubmitSectionPrompt(section.id);
                            }
                            if (e.key === 'Escape') handleCancelEdit();
                          }}
                          disabled={isRefiningThis}
                          className="flex-1 bg-background text-sm"
                          autoFocus
                        />
                        <Button
                          size="sm"
                          onClick={() => handleSubmitSectionPrompt(section.id)}
                          disabled={!sectionPrompt.trim() || isRefiningThis}
                          className="gap-1.5 bg-gradient-to-r from-[#E8B867] to-[#C8832A] hover:from-[#D4A854] hover:to-[#B87A28] text-[#0A0A0A] font-semibold shadow-md shadow-[#E8B867]/15"
                        >
                          {isRefiningThis ? (
                            <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Refining...</>
                          ) : (
                            <><Send className="w-3.5 h-3.5" /> Apply</>
                          )}
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
          {/* s15 UI Design Foundation — same card chrome as other sections */}
          {documentTab === 'prd' && showS15Section && (() => {
            const s15 = s15Section;
            const isEditing15 = editingSectionId === 's15';
            const isRefining15 = refiningSectionId === 's15';
            if (!s15) return null;
            return (
              <Card key="s15" data-testid="card-section-s15" className={isEditing15 ? 'ring-1 ring-[#E8B867]/50' : ''}>
                <CardHeader className="py-3 bg-muted/20 flex flex-row items-center justify-between">
                  <CardTitle className="text-sm font-mono flex items-center gap-2 min-w-0">
                    <span className="truncate">{s15.title}</span>
                    {showScopeCreepUi && (s15IsIncremental ? <IncrementalBadge /> : <BaselineBadge />)}
                  </CardTitle>
                  <div className="flex items-center gap-1">
                    {sectionHistory['s15'] && !isEditing15 && (
                      <Button variant="ghost" size="sm" onClick={() => handleUndoSection('s15')} disabled={undoingSectionId === 's15'}
                        className="gap-1.5 text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 h-7 px-2">
                        {undoingSectionId === 's15' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />}
                        Undo
                      </Button>
                    )}
                    {!isEditing15 && (
                      <Button variant="ghost" size="sm"
                        onClick={() => { setEditingSectionId('s15'); setSectionPrompt(s15.content ? '' : 'Generate the UI Design Foundation for this project. Extract or infer: brand name, logo availability, primary/secondary brand colors (with hex codes if mentioned), typography/font, existing design system or component library, target devices, theme mode preference (light/dark/both), and any style guide or Figma assets mentioned. If information is not available in the documents, mark it as TBD and note it requires clarification.'); }}
                        disabled={sectionAiEditLocked}
                        title={sectionAiEditLocked ? primaryActionsTitle : undefined}
                        className="gap-1.5 text-[#E8B867] hover:text-[#F0CA85] hover:bg-[#E8B867]/10 h-7 px-2">
                        <Sparkles className="w-3.5 h-3.5" />
                        {s15.content ? 'AI Edit' : 'Generate Foundation'}
                      </Button>
                    )}
                    {isEditing15 && !isRefining15 && (
                      <Button variant="ghost" size="sm" onClick={handleCancelEdit}
                        className="gap-1 text-muted-foreground hover:text-foreground h-7 px-2">
                        <X className="w-3.5 h-3.5" /> Cancel
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="py-4 space-y-3">
                  {s15.content ? (
                    <SectionContent
                      content={s15.content}
                      sectionId="s15"
                      aiPlainHighlight={aiPlainHighlightBySection.s15}
                      regenerateFullGreen={regenerateFullGreen}
                    />
                  ) : (
                    <div className="space-y-3">
                      <div className="flex items-start gap-3 p-3 rounded-lg border border-border/50 bg-muted/20">
                        <AlertCircle className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                        <div className="text-sm">
                          <p className="font-semibold text-foreground mb-0.5">UI Design Foundation is missing</p>
                          <p className="text-xs text-muted-foreground">Click <strong>Generate Foundation</strong> above to extract branding, colors, typography, and design system details from your uploaded documents. Missing fields will appear as clarification questions.</p>
                        </div>
                      </div>
                    </div>
                  )}
                  {isEditing15 && (
                    <div className="pt-2 border-t border-border/50 space-y-2 animate-in fade-in slide-in-from-top-2 duration-300">
                      <div className="flex items-center gap-2 text-xs text-[#E8B867]">
                        <Sparkles className="w-3 h-3" />
                        <span>{s15.content ? 'Describe how to update this section' : 'Pre-filled prompt to generate from documents — edit if needed'}</span>
                      </div>
                      <div className="flex gap-2">
                        <Input placeholder="Describe the UI foundation details to extract or refine…" value={sectionPrompt}
                          onChange={(e) => setSectionPrompt(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSubmitSectionPrompt('s15'); } if (e.key === 'Escape') handleCancelEdit(); }}
                          disabled={isRefining15} className="flex-1 bg-background text-sm" autoFocus />
                        <Button size="sm" onClick={() => handleSubmitSectionPrompt('s15')} disabled={!sectionPrompt.trim() || isRefining15}
                          className="gap-1.5 bg-gradient-to-r from-[#E8B867] to-[#C8832A] hover:from-[#D4A854] hover:to-[#B87A28] text-[#0A0A0A] font-semibold shadow-md shadow-[#E8B867]/15">
                          {isRefining15 ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Generating...</> : <><Send className="w-3.5 h-3.5" /> Apply</>}
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })()}

          {documentTab === 'hld' && codeAwareWorkflow && codeContextSection && (
            <Card key={HLD_CODE_CONTEXT_SECTION_ID} data-testid="card-section-h_code" className="border-cyan-500/30 bg-cyan-500/5">
              <CardHeader className="py-3 bg-muted/20 flex flex-row items-center justify-between">
                <CardTitle className="text-sm font-mono flex items-center gap-2 min-w-0">
                  <span className="truncate">{codeContextSection.title}</span>
                  <Badge variant="outline" className="text-[10px] font-normal border-cyan-500/40 text-cyan-600 dark:text-cyan-400">
                    Read-only · from Code Reader
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="py-4">
                <SectionContent
                  content={codeContextSection.content ?? ''}
                  sectionId={HLD_CODE_CONTEXT_SECTION_ID}
                />
              </CardContent>
            </Card>
          )}
        </div>

        {/* Right Column - Quality & Clarifications (execute workflow only) */}
        {!showScopeCreepUi && (
        <div className="space-y-4 sticky top-4 self-start" style={{ maxHeight: 'calc(100vh - 6rem)', overflowY: 'auto' }}>
          {/* Quality Score Card */}
          <Card
            className={`${scoreTierUi.card} box-border ${classificationPanelLocked ? 'pointer-events-none opacity-50' : ''}`}
            aria-busy={qualityAgentBusy}
          >
            <CardHeader className="space-y-0 pb-3 px-3 sm:px-4 box-border">
              <CardTitle className="flex items-center gap-2">
                <FileCheck className={`w-5 h-5 shrink-0 ${scoreTierUi.accent}`} />
                <span className="min-w-0 leading-tight">Quality Score</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="px-3 sm:px-4 box-border">
              <div className={`text-3xl sm:text-4xl font-bold tabular-nums ${scoreTierUi.accent} mb-1 min-w-0 max-w-full`} data-testid="text-quality-score">
                {qualityScore}/100
              </div>
              <div className={`text-xs font-medium ${scoreTierUi.accent} mb-1`}>{scoreLabel}</div>
              {scoreHint && <p className="text-xs text-muted-foreground mb-3 leading-relaxed">{scoreHint}</p>}
              <div className="space-y-2">
                <div className="flex justify-between text-xs">
                  <span>Clarity</span>
                  <span className="font-bold">{clarity}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span>Completeness</span>
                  <span className="font-bold">{completeness}</span>
                </div>
              </div>

            </CardContent>
          </Card>

          {/* Clarifications Card - Carousel */}
          {clarifications.length > 0 && (
            <Card className={`border-red-500/20 bg-red-500/5 box-border flex flex-col ${classificationPanelLocked ? 'opacity-50' : ''}`}>
              <CardHeader className="pb-2 pt-4 px-3 sm:px-4 space-y-0 box-border shrink-0">
                <div className="flex w-full flex-col gap-2">
                  <CardTitle className="flex items-center gap-2 text-red-400 text-sm">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span className="leading-snug break-words" style={{ overflowWrap: 'anywhere' }}>Clarifications Needed</span>
                    <button
                      type="button"
                      onClick={handleCopyAllClarifications}
                      title="Copy all clarification questions"
                      className="ml-auto shrink-0 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                    >
                      {copiedClarifications ? (
                        <><Check className="w-3 h-3 text-green-400" /><span className="text-green-400">Copied!</span></>
                      ) : (
                        <><Copy className="w-3 h-3" /><span>Copy all</span></>
                      )}
                    </button>
                  </CardTitle>
                  <p className="text-xs text-muted-foreground leading-snug">Ambiguities / open questions from the quality review.</p>
                  {/* Severity summary */}
                  {(() => {
                    const nC = clarifications.filter((c: any) => c?.severity === 'critical').length;
                    const nM = clarifications.filter((c: any) => c?.severity === 'major').length;
                    const nm = clarifications.filter((c: any) => c?.severity === 'minor').length;
                    if (nC + nM + nm === 0) return null;
                    return (
                      <div className="flex gap-1.5 flex-wrap">
                        {nC > 0 && <span className="text-xs font-semibold px-1.5 py-0.5 rounded border border-red-400/40 bg-red-400/10 text-red-400">{nC} Critical</span>}
                        {nM > 0 && <span className="text-xs font-semibold px-1.5 py-0.5 rounded border border-orange-400/40 bg-orange-400/10 text-orange-400">{nM} Major</span>}
                        {nm > 0 && <span className="text-xs font-semibold px-1.5 py-0.5 rounded border border-yellow-400/40 bg-yellow-400/10 text-yellow-400">{nm} Minor</span>}
                      </div>
                    );
                  })()}
                  <Badge
                    variant="outline"
                    className="!whitespace-normal inline-flex w-full justify-center text-center text-xs font-normal leading-snug py-1.5 px-2 border-red-500/30 sm:w-auto sm:self-start"
                    style={{ overflowWrap: 'anywhere', fontSize: '10px' }}
                  >
                    {answeredCount} / {clarifications.length} answered
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className={`space-y-3 px-3 sm:px-4 pb-4 box-border flex-1 min-h-0 ${classificationPanelLocked ? 'pointer-events-none' : ''}`}>
                {/* Navigation */}
                <div className="flex items-center justify-between gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setActiveClarificationIdx((prev) => Math.max(0, prev - 1))}
                    disabled={classificationPanelLocked || activeClarificationIdx === 0}
                    className="h-7 px-2 shrink-0"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </Button>
                  <span className="text-xs text-muted-foreground font-medium text-center flex-1 px-1 leading-snug" style={{ overflowWrap: 'anywhere' }}>
                    Clarification {activeClarificationIdx + 1} of {clarifications.length}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setActiveClarificationIdx((prev) => Math.min(clarifications.length - 1, prev + 1))}
                    disabled={classificationPanelLocked || activeClarificationIdx === clarifications.length - 1}
                    className="h-7 px-2 shrink-0"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>

                {/* Active Clarification */}
                {(() => {
                  const c = clarifications[activeClarificationIdx];
                  const issue = getClarificationIssue(c);
                  const sectionId = getClarificationSection(c);
                  const severity = getClarificationSeverity(c);
                  const answer = clarificationAnswers[activeClarificationIdx] || '';
                  const isAnswered = answer.trim().length > 0;

                  const severityConfig = {
                    critical: { label: 'Critical', className: 'text-red-400 border-red-400/40 bg-red-400/10' },
                    major:    { label: 'Major',    className: 'text-orange-400 border-orange-400/40 bg-orange-400/10' },
                    minor:    { label: 'Minor',    className: 'text-yellow-400 border-yellow-400/40 bg-yellow-400/10' },
                  };

                  return (
                    <div className={`rounded-lg border px-4 py-4 sm:px-5 sm:py-4 space-y-3 transition-colors ${isAnswered ? 'border-[#E8B867]/30 bg-[#E8B867]/5' : 'border-border/40 bg-background/50'}`}>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-xs font-medium shrink-0 ${isAnswered ? 'text-[#E8B867]' : 'text-red-400'}`}>
                          #{activeClarificationIdx + 1}
                        </span>
                        {severity && severityConfig[severity] && (
                          <Badge variant="outline" className={`text-xs font-semibold shrink-0 ${severityConfig[severity].className}`}>
                            {severityConfig[severity].label}
                          </Badge>
                        )}
                        {sectionId && (
                          <Badge
                            variant="outline"
                            className="text-xs font-mono shrink truncate text-blue-400 border-blue-400/40 bg-blue-400/10"
                            title="PRD section this clarification refers to"
                          >
                            {sectionId}
                          </Badge>
                        )}
                        {isAnswered && (
                          <Badge variant="outline" className="text-xs text-[#E8B867] border-[#E8B867]/30 shrink-0">
                            Answered
                          </Badge>
                        )}
                      </div>
                      <p className="text-sm text-foreground/90 leading-relaxed break-words pr-0.5" style={{ overflowWrap: 'anywhere' }}>{issue}</p>
                      <Textarea
                        placeholder="Enter your clarification..."
                        value={answer}
                        onChange={(e) => updateClarificationAnswer(activeClarificationIdx, e.target.value)}
                        disabled={classificationPanelLocked}
                        className="bg-background text-sm min-h-[72px] resize-none w-full box-border"
                        rows={3}
                      />
                    </div>
                  );
                })()}

                {/* Dot indicators */}
                <div className="flex justify-center gap-1.5 flex-wrap px-1">
                  {clarifications.map((_: any, idx: number) => {
                    const answered = clarificationAnswers[idx]?.trim();
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setActiveClarificationIdx(idx)}
                        disabled={classificationPanelLocked}
                        className={`w-2 h-2 rounded-full transition-colors shrink-0 disabled:opacity-40 ${
                          idx === activeClarificationIdx
                            ? 'bg-red-400'
                            : answered
                              ? 'bg-[#E8B867]/60'
                              : 'bg-muted-foreground/30'
                        }`}
                      />
                    );
                  })}
                </div>

                {/* Submit Button */}
                <Button
                  size="sm"
                  onClick={handleSubmitClarifications}
                  disabled={classificationPanelLocked || answeredCount === 0}
                  className="w-full bg-red-600 hover:bg-red-700"
                  data-testid="button-submit-clarification"
                >
                  {isRefining ? (
                    <><Loader2 className="w-4 h-4 animate-spin mr-2" /> Processing...</>
                  ) : (
                    `Submit Clarifications${answeredCount > 0 ? ` (${answeredCount})` : ''}`
                  )}
                </Button>
              </CardContent>
            </Card>
          )}

          {/* AI Suggestions removed — folded into Clarifications */}

        </div>
        )}
      </div>

      {/* Refine & Regenerate Modal */}
      <Dialog open={showRegenerateModal} onOpenChange={setShowRegenerateModal}>
        <DialogContent className="sm:max-w-[600px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <RefreshCw className="w-5 h-5" />
              {documentTab === 'hld' ? 'Refine & Regenerate HLD' : 'Refine & Regenerate PRD'}
            </DialogTitle>
            <DialogDescription>
              Describe what you want to update in the {documentTab === 'hld' ? 'HLD' : 'PRD'}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Textarea
                placeholder="• Add detailed security requirements (OAuth2, JWT)
• Include API rate limits
• Add mobile performance requirements
• Include GDPR/data-privacy section
• Make personas more specific with examples"
                value={regenerateRequirements}
                onChange={(e) => setRegenerateRequirements(e.target.value)}
                className="min-h-[200px] resize-none"
              />
            </div>
            <div className="text-xs text-muted-foreground">
              {documentTab === 'hld'
                ? 'Regeneration updates HLD sections only. PRD and epics/stories are unchanged.'
                : 'Regeneration will update the PRD structure. Epics and stories will be reset.'}
            </div>
          </div>
          <DialogFooter>
            <Button 
              variant="outline" 
              onClick={() => setShowRegenerateModal(false)}
              disabled={isRegenerating}
            >
              Cancel
            </Button>
            <Button
              onClick={handleRegeneratePrd}
              disabled={!regenerateRequirements.trim() || isRegenerating}
              className="gap-2"
            >
              {isRegenerating ? (
                <><Loader2 className="w-4 h-4 animate-spin" /> Regenerating...</>
              ) : (
                <><RefreshCw className="w-4 h-4" /> {documentTab === 'hld' ? 'Regenerate HLD' : 'Regenerate PRD'}</>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
