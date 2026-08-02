import express, { type Express, type Response } from "express";
import type { Server } from "http";
import { storage } from "./storage";
import type { UpdateProjectOptions } from "./storage";
import { DatabaseStorage } from "./databaseStorage";
import { insertProjectSchema, type PrdSection, type Project } from "@shared/schema";
import { createAuthRouter } from "./authRoutes";
import { createSettingsRouter } from "./settingsRoutes";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import {
  BorderStyle,
  convertInchesToTwip,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import {
  runAnalyzePrd,
  runExtractContent,
  runDecompose,
  runStories,
  runRefineQuality,
  runRefineSectionWithPrompt,
  runRefineEpic,
  runRefineStory,
  runRegeneratePrd,
  runGenerateFeatureTitle,
  checkAgentHealth,
  warmupAllAgents,
  pushToJira,
  runJiraSync,
  streamUSQAAssessment,
  runUSQARefineStory,
} from "./agentClient";
import { withAgentObservationContextAsync } from "./agentObservation";
import { db } from "./db";
import { computeDashboardMetrics, saveDashboardSettingsUserFeedback } from "./dashboardMetrics";
import { resolveUsqaPrdPayload } from "./usqaPrdUtils";
import { storyAcToPair } from "../src/core/usqaJiraExcel";

function parseCommaListParam(q: unknown): string[] {
  if (typeof q !== "string" || !q.trim()) return [];
  return q
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** From client `createdBy` — PRD author (structuring page / user profile). */
function sanitizeCreatedBy(body: unknown): string | undefined {
  if (body !== null && typeof body === "object" && "createdBy" in body) {
    const v = (body as { createdBy?: unknown }).createdBy;
    if (typeof v === "string") {
      const t = v.trim();
      if (t) return t.slice(0, 512);
    }
  }
  return undefined;
}

const PRD_EDIT_HISTORY_FIELDS = ["prdSections", "qualityData"] as const;
const EPIC_EDIT_HISTORY_FIELDS = ["epics", "capabilities"] as const;
const US_EDIT_HISTORY_FIELDS = ["stories", "usGovernance"] as const;

/** Audit PRD structuring AI actions for Dashboard HIL PRD Edits. */
function prdAiEditHistoryOptions(): UpdateProjectOptions {
  return {
    editSource: "ai",
    recordEditHistory: true,
    editHistoryFields: [...PRD_EDIT_HISTORY_FIELDS],
  };
}

/** Audit epic AI refine for Dashboard HIL Epic Edits. */
function epicAiEditHistoryOptions(): UpdateProjectOptions {
  return {
    editSource: "ai",
    recordEditHistory: true,
    editHistoryFields: [...EPIC_EDIT_HISTORY_FIELDS],
  };
}

/** Audit user-story AI refine for Dashboard HIL US Edits. */
function usAiEditHistoryOptions(): UpdateProjectOptions {
  return {
    editSource: "ai",
    recordEditHistory: true,
    editHistoryFields: [...US_EDIT_HISTORY_FIELDS],
  };
}

function manualEditHistoryOptions(body: Record<string, unknown>): UpdateProjectOptions {
  const fields = [
    ...PRD_EDIT_HISTORY_FIELDS,
    "extractedText",
    "uiPrompt",
    ...EPIC_EDIT_HISTORY_FIELDS,
    ...US_EDIT_HISTORY_FIELDS,
  ].filter((k) => k in body);
  if (fields.length === 0) return { editSource: "manual" };
  return {
    editSource: "manual",
    recordEditHistory: true,
    editHistoryFields: fields,
  };
}

/**
 * Strip large server-only blobs before sending a project to the browser.
 * - extractedText: used only server-side for pipeline prompts; not rendered in the UI.
 * - attachments[].content: base64 file bytes; the UI only needs name/type/size for display,
 *   and analyze-prd always re-receives content from the in-memory wizard store.
 * This keeps each project response under ~50 KB, preventing Azure Container Apps hangs.
 */
function toClientProject(p: Project): Project {
  return {
    ...p,
    extractedText: null,
    attachments: (p.attachments ?? []).map(({ content: _c, ...rest }) => rest as Project['attachments'][0]),
  };
}

/** Map pg / Drizzle errors to HTTP responses so clients fail fast instead of hanging. */
function respondStorageError(
  res: Response,
  e: unknown,
  context: string,
  fallbackMessage = "Database error"
): void {
  const err = e as NodeJS.ErrnoException & { code?: string };
  const msg = e instanceof Error ? e.message : String(e);
  const code = err.code;
  const isUnreachable =
    code === "ETIMEDOUT" ||
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "EHOSTUNREACH" ||
    /timeout/i.test(msg) ||
    /Connection terminated/i.test(msg) ||
    /connection.*closed/i.test(msg);
  console.error(`[routes] ${context}`, e);
  if (isUnreachable) {
    res.status(503).json({
      message:
        "Database unreachable. Check DATABASE_URL, firewall (allow your IP for cloud Postgres), and SSL settings.",
    });
    return;
  }
  if (/relation .* does not exist/i.test(msg) || /no such table/i.test(msg)) {
    res.status(503).json({
      message: "Database schema missing. Run npm run db:push from the project root.",
    });
    return;
  }
  res.status(500).json({ message: fallbackMessage });
}

type JiraPushAgentResult = Awaited<ReturnType<typeof pushToJira>>;

/** Merge fields for Jira /push (story + test case keys only; no epic map / browse base). */
function buildJiraPushProjectPatch(
  project: Project,
  result: JiraPushAgentResult,
  pipelineStatus: string
): Record<string, unknown> {
  const epicKeyMap: Record<string, string> = {};
  const storyJiraMap: Record<string, string> = {};

  for (const issue of result.createdIssues) {
    if (issue.status !== "created" || !issue.key) continue;
    const localId = (issue as { localId?: string }).localId || "";
    if (issue.type === "Epic" && localId) epicKeyMap[localId] = issue.key;
    if (issue.type === "Story" && localId) storyJiraMap[localId] = issue.key;
  }

  const jiraPayload = {
    projectKey: result.projectKey,
    issues: result.createdIssues.map((i) => ({
      type: i.type,
      summary: i.summary,
      description: "",
      priority: "Medium",
      labels: ["phtnai-generated"],
      jiraKey: i.key,
      status: i.status,
      localId: (i as { localId?: string }).localId || "",
    })),
    syncStatus:
      result.syncStatus === "complete" || result.syncStatus === "partial"
        ? ("synced" as const)
        : ("failed" as const),
  };

  return {
    jiraPayload,
    jiraIdMaps: {
      epics: epicKeyMap,
      stories: storyJiraMap,
    },
    pipelineStatus,
    projectPublished: project.projectPublished ?? new Date(),
  };
}

// ─── SSE Keep-Alive Helper ────────────────────────────────────────────────────
// Azure Container Apps kills idle HTTP connections after 240s.
// This helper sends a heartbeat ping every 15s to keep the connection alive,
// then sends result or error as the final SSE event.
function runWithSSE(res: any, task: (emitProgress: (message: string, percent: number) => void) => Promise<unknown>): void {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();
  const hb = setInterval(() => res.write('data: {"type":"heartbeat"}\n\n'), 15_000);
  const emitProgress = (message: string, percent: number) => {
    try { res.write(`data: ${JSON.stringify({ type: "progress", message, percent })}\n\n`); } catch {}
  };
  task(emitProgress)
    .then((data) => { clearInterval(hb); res.write(`data: ${JSON.stringify({ type: "result", data: toClientProject(data as Project) })}\n\n`); res.end(); })
    .catch((err: any) => { clearInterval(hb); res.write(`data: ${JSON.stringify({ type: "error", message: err.message })}\n\n`); res.end(); });
}

type UploadAttachment = {
  name: string;
  size?: number;
  url?: string;
  type: "doc" | "screenshot" | "link";
  content?: string;
};

function normalizeAttachments(payload: any): UploadAttachment[] {
  if (Array.isArray(payload?.attachments)) {
    return payload.attachments;
  }

  const screenshots = Array.isArray(payload?.screenshots)
    ? payload.screenshots.map((item: any) => ({
        name: item?.name || String(item),
        size: item?.size,
        type: "screenshot" as const,
      }))
    : [];

  const links = Array.isArray(payload?.links)
    ? payload.links.map((item: any) => {
        const raw = item?.url || item?.name || String(item);
        const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
        return {
          name: url,
          url,
          type: "link" as const,
        };
      })
    : [];

  return [...screenshots, ...links];
}

/**
 * Prefer attachment bytes from the pipeline request body when the DB copy lost `content`
 * (e.g. wizard localStorage strips base64; PATCH saved metadata-only).
 */
function mergeAttachmentsForExtraction(
  stored: UploadAttachment[],
  bodyAtts: unknown
): UploadAttachment[] {
  if (!Array.isArray(bodyAtts) || bodyAtts.length === 0) {
    return stored;
  }
  const incoming = bodyAtts as UploadAttachment[];
  if (!stored.length) {
    return incoming;
  }
  const merged = stored.map((att) => {
    const alt = incoming.find((x) => x.name === att.name && x.type === att.type);
    if (!alt) return att;
    const sl = att.content?.length ?? 0;
    const bl = alt.content?.length ?? 0;
    if (bl > sl) {
      return { ...att, ...alt, content: alt.content };
    }
    return att;
  });
  for (const att of incoming) {
    const known = merged.some((x) => x.name === att.name && x.type === att.type);
    if (!known) merged.push(att);
  }
  return merged;
}

function countWords(text: string): number {
  return (text.match(/\b\w+\b/g) || []).length;
}

async function buildAnalyzeInput(
  project: any,
  emitProgress?: (message: string, percent: number) => void
): Promise<{ content: string; docWordCount: number; extractedWordCount: number; extractionWarnings: string[]; pdfEmbeddedImages: string[] }> {
  const attachments: UploadAttachment[] = Array.isArray(project?.attachments) ? project.attachments : [];
  const extractionWarnings: string[] = [];

  // Use the Structuring Agent's /extract endpoint for Map-Reduce extraction.
  // Each document is summarized individually by the agent, avoiding the 10MB
  // OpenAI content limit and producing better quality extraction.
  emitProgress?.("Extracting content from uploaded files via AI agent...", 10);

  let extractResult;
  try {
    const projectContext = `Project: ${project?.name || "Unknown"}, Domain: ${project?.domain || "General"}, Platform: ${project?.platform || "General"}`;
    extractResult = await runExtractContent(attachments, projectContext);
  } catch (err: any) {
    console.error(`[buildAnalyzeInput] Agent extraction failed: ${err.message}`);
    throw new Error(`Content extraction failed: ${err.message}`);
  }

  if (extractResult.warnings.length > 0) {
    extractionWarnings.push(...extractResult.warnings);
  }

  emitProgress?.("Building analysis input...", 25);

  // Combine project description with extracted content.
  // Safety: cap description at 50K chars — the real content comes from /extract.
  // Old projects may have raw doc text stuffed into description (legacy bug).
  const safeDescription = (project?.description || "").slice(0, 50_000);
  const sections = [
    safeDescription,
    extractResult.combinedText,
  ].filter(Boolean);

  const content = sections.join("\n\n");
  const extractedWordCount = extractResult.totalWordCount;
  const docWordCount = extractedWordCount; // Agent handles all types

  console.log(`[buildAnalyzeInput] description.length=${(project?.description || "").length} (capped to ${safeDescription.length}), combinedText.length=${extractResult.combinedText.length}, final content.length=${content.length}`);

  return { content, docWordCount, extractedWordCount, extractionWarnings, pdfEmbeddedImages: extractResult.pdfEmbeddedImages || [] };
}

// Extract the s15 table into clean CSS-variable-ready key:value pairs.
// The s15 "Extracted" column contains full prose sentences, not just values.
// This function strips the prose and extracts only the concrete token values:
// hex codes, pixel values, font names, numeric values, keywords.
function extractDesignSpec(s15Content: string): string {
  if (!s15Content) return '';

  // ── Helpers ──────────────────────────────────────────────────────────────
  const HEX_RE    = /#[0-9A-Fa-f]{3,8}\b/g;
  const PX_RE     = /\b\d+(?:\.\d+)?px\b/gi;
  const REM_RE    = /\b\d+(?:\.\d+)?rem\b/gi;
  const RGBA_RE   = /rgba?\([^)]+\)/gi;
  const FONT_RE   = /\b(?:Inter|Poppins|Roboto|Open Sans|Lato|Nunito|Montserrat|Helvetica|Arial|Georgia|Merriweather|DM Sans|Manrope|Plus Jakarta Sans)\b/gi;
  const KEYWORD_RE = /\b(?:Light|Dark|Both|light mode|dark mode|desktop-first|mobile-first|Light mode|Dark mode)\b/gi;

  // For fields that are known to carry text values rather than tokens,
  // keep the full cleaned value rather than extracting sub-tokens.
  const TEXT_FIELDS = new Set([
    'brand name', 'logo', 'brand wordmark', 'tagline', 'design system',
    'component library', 'target devices', 'style guides', 'figma assets',
    'overall design language', 'navigation style', 'shadow / elevation style',
    'additional ui notes', 'icon library',
  ]);

  const isEmpty = (v: string) =>
    !v || v === '-' || v === '—' ||
    /^(not specified|to be|n\/a|tbd|infer|see above|not provided)/i.test(v.trim());

  function extractTokens(raw: string, fieldLower: string): string {
    if (!raw) return '';

    // For text-fields, clean backticks and return the first ~100 chars of the recommended value
    if (TEXT_FIELDS.has(fieldLower)) {
      return raw.replace(/`/g, '').replace(/\s{2,}/g, ' ').trim().substring(0, 120);
    }

    const tokens: string[] = [];

    // 1. RGBA / HSLA first (so #hex inside rgba isn't double-extracted)
    const rgbas = raw.match(RGBA_RE) || [];
    tokens.push(...rgbas);
    const withoutRgba = raw.replace(RGBA_RE, ' ');

    // 2. Hex colors
    const hexes = withoutRgba.match(HEX_RE) || [];
    tokens.push(...hexes);

    // 3. px values
    const pxVals = raw.match(PX_RE) || [];
    tokens.push(...pxVals);

    // 4. rem values
    const remVals = raw.match(REM_RE) || [];
    tokens.push(...remVals);

    // 5. Named fonts
    const fonts = raw.match(FONT_RE) || [];
    tokens.push(...[...new Set(fonts)]);  // dedupe fonts

    // 6. Light/Dark/Both keywords (for theme mode field)
    const keywords = raw.match(KEYWORD_RE) || [];
    tokens.push(...[...new Set(keywords)]);

    // Deduplicate while preserving order
    const seen = new Set<string>();
    const unique = tokens.filter(t => { const k = t.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });

    return unique.length > 0 ? unique.join(', ') : '';
  }

  const lines: string[] = [];
  const rows = s15Content.split('\n');
  for (const row of rows) {
    if (!row.startsWith('|')) continue;
    const cols = row.split('|').map(c => c.trim()).filter(Boolean);
    if (cols.length < 2) continue;
    if (cols[0].toLowerCase() === 'field' || cols[0].startsWith('---') || cols[0].startsWith(':---')) continue;

    const field = cols[0];
    const extracted   = cols[1] || '';
    const recommended = cols[2] || '';
    const fieldLower  = field.toLowerCase();

    // Use "Extracted" column first; fall back to "Recommended" if empty/generic
    const rawValue = !isEmpty(extracted) ? extracted : (!isEmpty(recommended) ? recommended : '');
    if (!rawValue) continue;

    const value = extractTokens(rawValue, fieldLower);
    if (field && value) lines.push(`${field}: ${value}`);
  }
  return lines.join('\n');
}

// ─── Build UI Design Prompt from PRD Sections ───────────────────────────────
function buildUiPrompt(sections: PrdSection[], projectName: string, domain: string, platform: string): string {
  const sectionMap = new Map(sections.map(s => [s.id, s]));
  const get = (id: string): string => sectionMap.get(id)?.content?.trim() || '';

  const header = get('s1');
  const solution = get('s4');
  const personas = get('s7');
  const funcReqs = get('s8');
  const nfReqs = get('s9');
  const backend = get('s10');
  const userFlows = get('s11');
  const deps = get('s12');
  const risks = get('s13');
  const compliance = get('s14');
  const uiFoundation = get('s15');   // ← now captured
  const scope = get('s6');
  const goals = get('s5');
  const problem = get('s3');
  const execSummary = get('s2');

  const lines: string[] = [];
  const hr = '\n---\n';

  lines.push('# UI Design Specification Prompt');
  lines.push(`**Project:** ${projectName}`);
  lines.push(`**Domain:** ${domain}`);
  lines.push(`**Platform:** ${platform}`);
  lines.push(`**Generated:** ${new Date().toISOString().split('T')[0]}`);
  lines.push('');
  lines.push('> This prompt is auto-generated from the PRD. Use it in Figma, Replit, or any AI-powered UI tool to generate production-ready UI.');
  lines.push(hr);

  // ── MANDATORY DESIGN CONSTRAINTS (first thing the AI sees) ──────────────────
  const designSpec = extractDesignSpec(uiFoundation);
  lines.push('## ⚠️ MANDATORY DESIGN CONSTRAINTS — DO NOT DEVIATE\n');
  lines.push('> The following values were extracted from the actual reference screenshots and source documents.');
  lines.push('> You MUST use these EXACT values. Do NOT substitute with generic defaults, guesses, or theme presets.\n');
  if (designSpec) {
    lines.push('```design-spec');
    lines.push(designSpec);
    lines.push('```');
  } else if (uiFoundation) {
    lines.push('```design-spec');
    lines.push(uiFoundation.substring(0, 3000));
    lines.push('```');
  } else {
    lines.push('*(No reference screenshots provided — use domain-appropriate defaults for ' + domain + ')*');
  }
  lines.push('\nCritical Rules:');
  lines.push('1. Every color must match the hex codes listed above exactly.');
  lines.push('2. Every font family must match the Typography values above exactly.');
  lines.push('3. Layout structure must match the Layout section above.');
  lines.push('4. If any value says "not specified", THEN you may infer a domain-appropriate default.');
  lines.push(hr);

  lines.push('## SYSTEM / TOOL INSTRUCTION');
  lines.push('');
  lines.push('You are a Senior Frontend Engineer and UI Designer.');
  lines.push('Generate a complete, production-ready frontend UI based on the inputs provided below.');
  lines.push('');
  lines.push('Output Requirements:');
  lines.push('- Clean, scalable, and reusable component-based UI');
  lines.push('- Follow modern design system principles');
  lines.push('- Ensure responsiveness across devices');
  lines.push('- Include all UI states (loading, empty, error, success)');
  lines.push('- Maintain consistency in spacing, typography, and color usage');
  lines.push('- Use best practices for accessibility and usability');
  lines.push(hr);

  // Layer 1 — Foundation
  lines.push('## 1. FOUNDATION LAYER');
  lines.push('');
  lines.push(`Platform: ${platform || 'Web'}`);
  lines.push(`Framework: Infer from project context`);
  lines.push(`UI Library / Design System: Infer from project context`);
  lines.push(`Rendering Strategy: SPA`);
  if (solution) { lines.push(''); lines.push('**Solution Context:**'); lines.push(solution); }
  lines.push(hr);

  // Layer 2 — Brand & Visual Identity (now shows s15 if available)
  lines.push('## 2. BRAND & VISUAL IDENTITY');
  lines.push('');
  if (uiFoundation) {
    lines.push('**UI Design Foundation (from PRD Section 15 — use these values, they override all defaults):**');
    lines.push(uiFoundation);
  } else {
    lines.push('Primary Color: Infer from domain or use sensible defaults');
    lines.push('Theme Mode: Both (Light / Dark)');
    lines.push('Typography: System default or domain-appropriate');
    lines.push('Border Radius: Medium');
    lines.push('Elevation: Material');
    if (header) { lines.push(''); lines.push('**Product Identity:**'); lines.push(header); }
  }
  lines.push(hr);

  // Layer 3 — Design System & Component Standards
  lines.push('## 3. DESIGN SYSTEM & COMPONENT STANDARDS');
  lines.push('');
  lines.push('Buttons: Primary, Secondary, Ghost, Danger');
  lines.push('Inputs: Text, Dropdown, Date, Autocomplete');
  lines.push('Tables: Pagination=Yes, Sorting=Yes, Filtering=Yes');
  lines.push('');
  lines.push('Component States (MANDATORY): Default, Hover, Focus, Disabled, Error, Success');
  lines.push(hr);

  // Layer 4 — Layout, Navigation & Responsiveness
  lines.push('## 4. LAYOUT, NAVIGATION & RESPONSIVENESS');
  lines.push('');
  lines.push('Navigation Type: Infer from user flows');
  lines.push('Layout Density: Standard');
  lines.push('Grid System: 8pt');
  lines.push('Devices: Mobile, Tablet, Desktop');
  lines.push('Breakpoints: Standard');
  lines.push('Sidebar Behavior: Collapses to hamburger on mobile');
  lines.push('Table Behavior: Card view on mobile');
  if (userFlows) { lines.push(''); lines.push('**User Flows & Wireframes (from PRD):**'); lines.push(userFlows); }
  lines.push(hr);

  // Layer 5 — Screen-Level Configuration
  lines.push('## 5. SCREEN-LEVEL FUNCTIONAL MAPPING');
  lines.push('');
  lines.push('Generate screens based on the functional requirements and user flows below.');
  lines.push('For each screen include: Screen Name, Type, Components, Key Actions, Data Density, and all states (Loading, Empty, Error, Success).');
  lines.push('');
  if (funcReqs) { lines.push('**Functional Requirements:**'); lines.push(funcReqs); lines.push(''); }
  if (scope) { lines.push('**Scope:**'); lines.push(scope); lines.push(''); }
  if (goals) { lines.push('**Goals & Success Metrics:**'); lines.push(goals); }
  lines.push(hr);

  // Layer 6 — Data & API Interaction
  lines.push('## 6. DATA & API INTERACTION LAYER');
  lines.push('');
  lines.push('Data Source: API-driven');
  lines.push('API Behavior: Async');
  lines.push('Pagination Type: Offset');
  lines.push('Error Handling: Inline errors=Yes, Global error UI=Yes, Retry=Yes');
  if (backend) { lines.push(''); lines.push('**Backend & API Context (from PRD):**'); lines.push(backend); }
  lines.push(hr);

  // Layer 7 — User Roles & Permissions
  lines.push('## 7. USER ROLES & PERMISSIONS');
  lines.push('');
  lines.push('Restricted Actions: Disable (show but gray out)');
  lines.push('Conditional Rendering: Yes');
  if (personas) { lines.push(''); lines.push('**User Personas (from PRD):**'); lines.push(personas); }
  lines.push(hr);

  // Layer 8 — Workflow & State Transitions
  lines.push('## 8. WORKFLOW & STATE TRANSITIONS');
  lines.push('');
  lines.push('Derive workflow states and transitions from the user flows and functional requirements.');
  lines.push('UI Representation: Status badges, progress bars, timeline view as appropriate.');
  if (userFlows) { lines.push(''); lines.push('**Flows Reference:**'); lines.push(userFlows); }
  lines.push(hr);

  // Layer 9 — Interaction & Experience
  lines.push('## 9. INTERACTION & EXPERIENCE LAYER');
  lines.push('');
  lines.push('Button Style: Primary emphasis');
  lines.push('Form Behavior: Inline validation');
  lines.push('Feedback: Toast notifications');
  lines.push('Micro-interactions: Subtle hover and click feedback');
  lines.push('Animation Level: Subtle');
  lines.push(hr);

  // Layer 10 — Accessibility & Internationalization
  lines.push('## 10. ACCESSIBILITY & INTERNATIONALIZATION');
  lines.push('');
  lines.push('Accessibility: WCAG compliant');
  lines.push('Keyboard Navigation: Yes');
  lines.push('Screen Reader Support: Yes');
  lines.push('Focus Indicators: Yes');
  lines.push('Multi-language: No (unless PRD specifies)');
  lines.push('RTL Support: No (unless PRD specifies)');
  if (nfReqs) { lines.push(''); lines.push('**Non-Functional Requirements (from PRD):**'); lines.push(nfReqs); }
  lines.push(hr);

  // Layer 11 — Domain-Specific & Security UI
  lines.push('## 11. DOMAIN-SPECIFIC & SECURITY UI');
  lines.push('');
  lines.push(`Domain: ${domain}`);
  lines.push('Data Sensitivity: Infer from domain');
  lines.push('Masking: Toggle (user can show/hide)');
  lines.push('Session Timeout Warning: Yes');
  lines.push('Auto Logout: Yes');
  if (compliance) { lines.push(''); lines.push('**Compliance & Legal (from PRD):**'); lines.push(compliance); }
  if (risks) { lines.push(''); lines.push('**Risks & Mitigation (from PRD):**'); lines.push(risks); }
  lines.push(hr);

  // Layer 12 — Performance & Scalability
  lines.push('## 12. PERFORMANCE & SCALABILITY');
  lines.push('');
  lines.push('Lazy Loading: Yes');
  lines.push('Scrolling: Pagination');
  lines.push('Large Data Handling: Virtualization=Yes');
  if (nfReqs) { lines.push(''); lines.push('**Performance Requirements (from PRD):**'); lines.push(nfReqs); }
  lines.push(hr);

  // Layer 13 — Content & UX Writing
  lines.push('## 13. CONTENT & UX WRITING');
  lines.push('');
  lines.push('Tone: Professional');
  lines.push('Labels: Descriptive');
  lines.push('Error Messages: User-friendly');
  lines.push(hr);

  // Layer 14 — Theming & Customization
  lines.push('## 14. THEMING & CUSTOMIZATION');
  lines.push('');
  lines.push('Theme Switching: Yes (Light/Dark)');
  lines.push('Multi-brand Support: No (unless required)');
  lines.push('Design Tokens: Spacing, Colors, Typography defined via design system');
  lines.push(hr);

  // Layer 15 — Component Reusability
  lines.push('## 15. COMPONENT REUSABILITY');
  lines.push('');
  lines.push('Global Components: Header, Footer, Navigation, Sidebar');
  lines.push('Shared Components: Tables, Forms, Modals, Cards, Alerts');
  lines.push('Feature Components: Derive from functional requirements above');
  if (deps) { lines.push(''); lines.push('**Dependencies (from PRD):**'); lines.push(deps); }
  lines.push(hr);

  // Final Output Expectation
  lines.push('## FINAL OUTPUT EXPECTATION');
  lines.push('');
  lines.push('Generate:');
  lines.push('1. Full UI Screens (All states included)');
  lines.push('2. Reusable Component Structure');
  lines.push('3. Responsive Layouts');
  lines.push('4. Consistent Design System Implementation');
  lines.push('');
  lines.push('If code is generated:');
  lines.push('- Follow clean architecture');
  lines.push('- Use modular components');
  lines.push('- Maintain naming consistency');
  lines.push('');
  lines.push('If design is generated:');
  lines.push('- Follow spacing system');
  lines.push('- Maintain visual hierarchy');
  lines.push('- Use consistent typography and colors');

  return lines.join('\n');
}

// ─── Build Full UI Prompt from ALL pipeline artifacts ───────────────────────
// Called at Step 9.5 — includes Epics, Stories, ACs, Gherkin, Test Cases, QA
// ─── Parse per-persona flow sections from s11 Mermaid content ───────────────
// s11 has headings like "### 11.2 Admin — User Flow" followed by ```mermaid blocks
// Returns array of { personaName, flowText, mermaid }
function parsePersonaFlows(s11Content: string): { personaName: string; mermaid: string; summary: string }[] {
  if (!s11Content) return [];
  const flows: { personaName: string; mermaid: string; summary: string }[] = [];
  // Split by "### 11." sub-sections
  const sections = s11Content.split(/###?\s*11\.\d+\s*/);
  for (const sec of sections) {
    if (!sec.trim()) continue;
    // First line is the heading (e.g. "Admin — User Flow")
    const firstLine = sec.split('\n')[0].trim();
    if (!firstLine || firstLine.toLowerCase().includes('system-level')) {
      // Skip system-level or empty; still extract its mermaid for context
      continue;
    }
    // Extract persona name (before " — " or " - ")
    const personaName = firstLine.split(/\s*[—\-]\s*/)[0].trim();
    // Extract mermaid block
    const mermaidMatch = sec.match(/```mermaid\s*([\s\S]*?)```/);
    const mermaid = mermaidMatch ? mermaidMatch[1].trim() : '';
    // Build human-readable summary from mermaid nodes
    const nodes = (mermaid.match(/\[([^\]]+)\]/g) || []).map(n => n.replace(/[\[\]]/g, '').trim()).slice(0, 12);
    const summary = nodes.length > 0 ? nodes.join(' → ') : '';
    if (personaName) flows.push({ personaName, mermaid, summary });
  }
  return flows;
}

// ─── Extract exact button labels and interactions from Gherkin ──────────────
// Returns per-feature map: { feature: string, steps: string[] }[]
function parseGherkinInteractions(gherkin: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (!gherkin) return map;
  let currentFeature = 'General';
  for (const line of gherkin.split('\n')) {
    const t = line.trim();
    if (t.startsWith('Feature:')) { currentFeature = t.replace('Feature:', '').trim(); }
    else if (/^(When|Then|And)\s/i.test(t)) {
      if (!map.has(currentFeature)) map.set(currentFeature, []);
      map.get(currentFeature)!.push(t);
    }
  }
  return map;
}

// ─── Build the full production-ready UI prompt ──────────────────────────────
// Philosophy: structure this EXACTLY like instructions to a UI building tool.
// Every section is imperative ("Build X"), not descriptive ("Screens should have Y").
// A tool reading this must be able to build the app without asking any questions.
function buildFullUiPrompt(project: any): string {
  const prdSections: PrdSection[] = project.prdSections || [];
  const epics: any[] = project.epics || [];
  const stories: any[] = project.stories || [];
  const gherkinScenarios: string = (project as any).gherkinScenarios || '';
  const projectName: string = project.name || 'Unnamed Project';
  const domain: string = project.domain || 'General';
  const platform: string = project.platform || 'Web';

  const sectionMap = new Map(prdSections.map((s: PrdSection) => [s.id, s]));
  const get = (id: string): string => sectionMap.get(id)?.content?.trim() || '';

  const uiFoundation = get('s15');
  const personas     = get('s7');
  const userFlows    = get('s11');
  const backend      = get('s10');
  const nfReqs       = get('s9');
  const compliance   = get('s14');
  const risks        = get('s13');
  const header       = get('s1');
  const solution     = get('s4');

  const lines: string[] = [];
  const HR = '\n---\n';

  // ── Parse all the structured data we'll use throughout ─────────────────────
  const designSpec   = extractDesignSpec(uiFoundation);
  const personaFlows = parsePersonaFlows(userFlows);
  const gherkinMap   = parseGherkinInteractions(gherkinScenarios);

  // Extract roles from persona text (lines starting with bold or heading-style names)
  const personaNames: string[] = [];
  if (personas) {
    const roleMatches = personas.match(/\*\*([^*]+?)\*\*|^###\s+(.+)$/gm) || [];
    roleMatches.forEach(m => {
      const name = m.replace(/\*\*/g, '').replace(/^###\s*/, '').trim();
      if (name.length < 50 && !personaNames.includes(name)) personaNames.push(name);
    });
  }
  // Fallback: derive roles from story actors
  if (personaNames.length === 0) {
    stories.forEach((s: any) => { if (s.asA && !personaNames.includes(s.asA)) personaNames.push(s.asA); });
  }

  // ── HEADER ─────────────────────────────────────────────────────────────────
  lines.push(`# BUILD THIS APP: ${projectName}`);
  lines.push(`\nPlatform: ${platform} | Domain: ${domain} | Generated: ${new Date().toISOString().split('T')[0]}`);
  lines.push(`Artifacts: ${epics.length} Epics · ${stories.length} Screens · ${personaNames.length > 0 ? personaNames.length + ' User Roles' : 'User Roles from PRD'}`);
  lines.push(HR);

  // ══════════════════════════════════════════════════════════════════════════════
  // SECTION 1: VISUAL IDENTITY — these are CSS variables, not suggestions
  // ══════════════════════════════════════════════════════════════════════════════
  lines.push('## SECTION 1 — VISUAL IDENTITY (NON-NEGOTIABLE)\n');
  lines.push('> These values come from the actual reference screenshots. Apply them as CSS variables/design tokens.');
  lines.push('> DO NOT use any default theme, preset, or color palette from your framework. Use ONLY what is below.\n');

  if (designSpec) {
    // Map human-readable field names from s15 → semantic CSS variable names
    // so Replit / Tailwind can consume them directly without interpreting prose.
    const TOKEN_MAP: Record<string, string> = {
      'primary brand colors':       '--color-primary',
      'secondary / supporting colors': '--color-secondary',
      'background colors':          '--color-background',
      'text colors':                '--color-text',
      'border / divider colors':    '--color-border',
      'status / semantic colors':   '--color-status',
      'interactive state colors':   '--color-interactive',
      'button styles':              '--component-button',
      'font family':                '--font-family',
      'heading style':              '--font-heading',
      'body text style':            '--font-body',
      'label / caption style':      '--font-label',
      'overall layout pattern':     '--layout-pattern',
      'spacing scale':              '--spacing',
      'top navigation bar':         '--nav-top',
      'sidebar / left nav':         '--nav-sidebar',
      'card / panel style':         '--component-card',
      'form / input style':         '--component-input',
      'data table style':           '--component-table',
      'badges / status chips':      '--component-badge',
      'icon library':               '--icon-style',
      'component corner radius':    '--radius',
      'shadow / elevation style':   '--shadow',
      'theme mode':                 '--theme-mode',
      'design system or component library': '--design-system',
    };

    lines.push('```css');
    lines.push('/* === Design Tokens — extracted from reference screenshots === */');
    lines.push('/* Copy these into your :root {} block or tailwind.config.js theme.extend */\n');
    designSpec.split('\n').forEach(line => {
      if (!line.trim()) return;
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) return;
      const fieldRaw = line.substring(0, colonIdx).trim();
      const val      = line.substring(colonIdx + 1).trim();
      if (!val) return;
      // Look up semantic name, fall back to slugified field name
      const fieldLower = fieldRaw.toLowerCase();
      const cssKey = TOKEN_MAP[fieldLower]
        || `--${fieldRaw.toLowerCase().replace(/[\s\/()&,]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')}`;
      lines.push(`${cssKey}: ${val};`);
    });
    lines.push('```');

    // Also emit a Tailwind theme block so it's immediately copy-pasteable
    lines.push('\n**Tailwind `theme.extend.colors` mapping (use these token names throughout):**');
    lines.push('```js');
    lines.push('// tailwind.config.js → theme.extend.colors');
    const tailwindColors: string[] = [];
    designSpec.split('\n').forEach(line => {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) return;
      const field = line.substring(0, colonIdx).trim().toLowerCase();
      const val   = line.substring(colonIdx + 1).trim();
      // Only emit lines that contain a hex code
      const firstHex = val.match(/#[0-9A-Fa-f]{3,8}/)?.[0];
      if (!firstHex) return;
      const twKey = field.replace(/primary brand colors?/, 'primary')
                         .replace(/secondary.*colors?/, 'secondary')
                         .replace(/background colors?/, 'background')
                         .replace(/text colors?/, 'text')
                         .replace(/border.*colors?/, 'border')
                         .replace(/\s+/g, '-').replace(/-+/g, '-').substring(0, 30);
      tailwindColors.push(`  '${twKey}': '${firstHex}',  // ${val.substring(0, 60)}`);
    });
    if (tailwindColors.length > 0) tailwindColors.forEach(l => lines.push(l));
    lines.push('```');
  } else if (uiFoundation) {
    lines.push('```design-spec');
    lines.push(uiFoundation.substring(0, 3000));
    lines.push('```');
  } else {
    lines.push(`*(No reference screenshots provided — use sensible ${domain}-domain defaults)*`);
  }
  lines.push(HR);

  // ══════════════════════════════════════════════════════════════════════════════
  // SECTION 2: TECH STACK
  // ══════════════════════════════════════════════════════════════════════════════
  lines.push('## SECTION 2 — TECH STACK\n');
  lines.push(`Platform: ${platform}`);
  // Infer framework from platform
  const isMobile = /mobile|android|ios/i.test(platform);
  const isWeb = !isMobile;
  lines.push(`Framework: ${isWeb ? 'React + TypeScript + Tailwind CSS' : 'React Native + TypeScript'}`);
  lines.push(`State Management: React Context or Zustand`);
  lines.push(`Routing: ${isWeb ? 'React Router v6 (URL-based navigation)' : 'React Navigation'}`);
  lines.push(`API Layer: Axios with async/await, error boundary per request`);
  lines.push(`Authentication: JWT tokens, stored in httpOnly cookies or secure storage`);
  if (backend) {
    lines.push(`\nBackend context (for API integration):\n${backend.substring(0, 600)}`);
  }
  lines.push(HR);

  // ══════════════════════════════════════════════════════════════════════════════
  // SECTION 3: APP ARCHITECTURE & NAVIGATION
  // ══════════════════════════════════════════════════════════════════════════════
  lines.push('## SECTION 3 — APP ARCHITECTURE & NAVIGATION\n');
  lines.push('Entry point: `/login` — all unauthenticated users land here first.');
  lines.push('After login, route user based on their role to their specific dashboard.\n');

  if (personaNames.length > 0) {
    lines.push('**Role-based routing after login:**');
    personaNames.forEach((name, i) => {
      const slug = name.toLowerCase().replace(/\s+/g, '-');
      lines.push(`- ${name} → /${slug}/dashboard`);
    });
    lines.push('');
  }

  // Navigation structure from epics
  if (epics.length > 0) {
    lines.push('**Navigation structure (derive sidebar/tab items from these epics):**\n');
    epics.forEach((epic: any, i: number) => {
      const epicStories = stories.filter((s: any) => s.epicId === epic.id);
      const storyNames = epicStories.slice(0, 5).map((s: any) => s.title || s.id).join(', ');
      lines.push(`${i + 1}. **${epic.name}** — ${epicStories.length} screens: ${storyNames}${epicStories.length > 5 ? ', ...' : ''}`);
    });
    lines.push('');
  }

  lines.push('**Global layout for all authenticated screens:**');
  lines.push('- Top navigation bar: [Logo] [App name] [Breadcrumb] ... [Notifications icon] [User avatar + name + role]');
  lines.push('- Left sidebar: Navigation items from epics above. Collapsible on mobile (hamburger icon).');
  lines.push('- Main content area: Full-width below top nav, right of sidebar.');
  lines.push('- Footer: Minimal — version number and copyright.');
  lines.push(HR);

  // ══════════════════════════════════════════════════════════════════════════════
  // SECTION 4: USER ROLES & PERMISSIONS
  // ══════════════════════════════════════════════════════════════════════════════
  lines.push('## SECTION 4 — USER ROLES & WHAT EACH ROLE SEES\n');
  lines.push('Apply role-based conditional rendering. Never hide UI entirely — show restricted actions as disabled/greyed-out.\n');
  if (personas) {
    lines.push(personas.substring(0, 2000));
  } else if (personaNames.length > 0) {
    personaNames.forEach(name => lines.push(`- **${name}**: access derived from user stories below`));
  }
  lines.push(HR);

  // ══════════════════════════════════════════════════════════════════════════════
  // SECTION 5: PER-PERSONA USER FLOWS (Navigation Paths)
  // ══════════════════════════════════════════════════════════════════════════════
  lines.push('## SECTION 5 — USER FLOWS (How Each Persona Navigates)\n');
  lines.push('These are the step-by-step paths each user role takes through the app.');
  lines.push('Use these to build the correct navigation guards, redirects, and screen access per role.\n');

  if (personaFlows.length > 0) {
    personaFlows.forEach(({ personaName, mermaid, summary }) => {
      lines.push(`### ${personaName} Flow`);
      if (summary) lines.push(`Path: ${summary}\n`);
      if (mermaid) {
        lines.push('```mermaid');
        lines.push(mermaid);
        lines.push('```');
      }
      lines.push('');
    });
  } else if (userFlows) {
    // No parsed flows — dump the full s11 (it has Mermaid diagrams)
    lines.push(userFlows);
  } else if (personaNames.length > 0) {
    // Generate basic flows from persona + epic structure
    personaNames.forEach(name => {
      const slug = name.toLowerCase().replace(/\s+/g, '-');
      const accessibleEpics = epics.slice(0, 4).map((e: any) => e.name).join(' → ');
      lines.push(`**${name}:** Login → /${slug}/dashboard → ${accessibleEpics}`);
    });
  }
  lines.push(HR);

  // ══════════════════════════════════════════════════════════════════════════════
  // SECTION 6: SCREENS — BUILD EACH ONE EXACTLY
  // ══════════════════════════════════════════════════════════════════════════════
  lines.push('## SECTION 6 — SCREENS (Build Every Screen Exactly As Specified)\n');
  lines.push('Each screen below is derived from a User Story. Build ALL of them.');
  lines.push('For every screen apply: Loading state (skeleton/spinner), Empty state (message + CTA), Error state (inline message), Success state.\n');

  // ── Login Screen (always first) ─────────────────────────────────────────────
  lines.push('### SCREEN: Login');
  lines.push('**Route:** `/login`');
  lines.push('**Accessible by:** All users (unauthenticated)');
  lines.push('**Layout:** Centered card on full-page background. No sidebar. No top nav.');
  lines.push('**Components:**');
  lines.push('  - Logo: top-center of card');
  lines.push('  - Heading (H1): "Sign In"');
  lines.push('  - Subtext: "Enter your credentials to continue"');
  lines.push('  - Input: Email — type=email, placeholder="Email address", label="Email"');
  lines.push('  - Input: Password — type=password, placeholder="Password", label="Password", right-side show/hide toggle icon');
  lines.push('  - Row: Checkbox "Remember me" (left) + Link "Forgot Password?" (right, primary color)');
  lines.push('  - Button: "Log In" — primary color, full-width, bold');
  lines.push('  - Divider + Link: "Don\'t have an account? Sign Up" (if registration is required)');
  lines.push('**States:**');
  lines.push('  - Default: empty form, Log In button enabled');
  lines.push('  - Loading: Log In button shows spinner, all inputs disabled');
  lines.push('  - Error: red inline alert below button: "Invalid email or password. Please try again."');
  lines.push('  - Locked account: amber alert: "Account locked. Too many failed attempts. Contact support."');
  lines.push('  - Success: redirect to role-specific dashboard (see Section 3 routing)');
  lines.push('');

  // ── Screens from User Stories ────────────────────────────────────────────────
  if (stories.length > 0) {
    epics.forEach((epic: any) => {
      const epicStories = stories.filter((s: any) => s.epicId === epic.id);
      if (epicStories.length === 0) return;

      lines.push(`\n---\n### EPIC MODULE: ${epic.name}`);
      if (epic.epic_definition) lines.push(`*${epic.epic_definition.substring(0, 200)}*`);
      lines.push(`Screens in this module: ${epicStories.length}\n`);

      epicStories.forEach((story: any) => {
        const acs = Array.isArray(story.ac) ? story.ac : [];
        const negTCs: any[] = [];
        const edgeTCs: any[] = [];
        const route = '/' + (story.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

        // Find Gherkin steps for this story (match by title keywords)
        const titleWords = (story.title || '').split(' ').slice(0, 3).join('').toLowerCase();
        let storyGherkin: string[] = [];
        gherkinMap.forEach((steps, feature) => {
          if (feature.toLowerCase().includes(titleWords.substring(0, 10)) ||
              titleWords.includes(feature.toLowerCase().substring(0, 10))) {
            storyGherkin = steps;
          }
        });

        lines.push(`\n### SCREEN: ${story.title}`);
        lines.push(`**Route:** \`${route}\``);
        lines.push(`**Accessible by:** ${story.asA || 'Authenticated user'}`);
        lines.push(`**Purpose:** ${story.iWant || ''}${story.soThat ? ' — so that ' + story.soThat : ''}`);

        lines.push('**Layout:**');
        lines.push('  - Top nav (logo, breadcrumb, notifications, avatar)');
        lines.push('  - Left sidebar with epic navigation');
        lines.push('  - Page header: screen title + primary action button (if applicable)');
        lines.push('  - Main content: see Components below');

        lines.push('**Components on this screen:**');
        // Derive components from ACs
        acs.forEach((ac: any) => {
          if (typeof ac === 'string') {
            lines.push(`  - Component for: ${ac.substring(0, 120)}`);
          } else if (ac && ac.title) {
            const type = ac.type === 'negative' ? '✗ Error state' : ac.type === 'edge' ? '△ Edge case' : '✓';
            lines.push(`  - ${type} ${ac.title.substring(0, 120)}`);
          }
        });

        // Gherkin → Interactions (exact button labels)
        if (storyGherkin.length > 0) {
          lines.push('**Interactions (exact labels from Gherkin scenarios):**');
          storyGherkin.slice(0, 12).forEach(step => lines.push(`  - ${step}`));
        }

        // States
        lines.push('**UI States:**');
        lines.push('  - Loading: Show skeleton loader for main content, spinner on buttons');
        lines.push('  - Empty: "No data yet" message with a primary-color CTA button');

        // Positive ACs → success states
        const positiveAcs = acs.filter((ac: any) => typeof ac === 'string' || ac?.type === 'positive');
        if (positiveAcs.length > 0) {
          lines.push('  - Success states:');
          positiveAcs.slice(0, 5).forEach((ac: any) => {
            const label = typeof ac === 'string' ? ac : (ac.then || ac.title);
            if (label) lines.push(`    · ${label.substring(0, 120)}`);
          });
        }

        // Negative ACs → error / edge UI states (test-case artifacts omitted)
        const negAcs = acs.filter((ac: any) => ac?.type === 'negative');
        const allErrors = [
          ...negAcs.map((ac: any) => ({
            source: "ac" as const,
            title: ac.title || "",
            expected: ac.then || "",
            rawType: ac.type,
          })),
          ...negTCs.map((tc: any) => ({ source: "tc" as const, ...tc })),
          ...edgeTCs.map((tc: any) => ({ source: "tc" as const, ...tc })),
        ];
        if (allErrors.length > 0) {
          lines.push('  - Error / edge case states (UI must show these exact messages):');
          allErrors.slice(0, 8).forEach((tc: any) => {
            const msg = tc.expected || tc.then || "";
            const lbl =
              tc.source === "ac" ? "VALIDATION" : (tc.rawType ?? tc.type ?? "ERROR").toString().toUpperCase();
            lines.push(
              `    · [${lbl}] ${tc.title?.substring(0, 100)}: ${msg ? 'Show "' + msg.substring(0, 80) + '"' : ""}`
            );
          });
        }

        lines.push('');
      });
    });

    // Unmapped stories
    const unmapped = stories.filter((s: any) => !epics.find((e: any) => e.id === s.epicId));
    if (unmapped.length > 0) {
      lines.push('\n### Additional Screens (no epic group)\n');
      unmapped.forEach((story: any) => {
        const route = '/' + (story.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
        lines.push(`### SCREEN: ${story.title}`);
        lines.push(`**Route:** \`${route}\``);
        lines.push(`**Purpose:** ${story.iWant || ''}`);
        lines.push('');
      });
    }
  }
  lines.push(HR);

  // ══════════════════════════════════════════════════════════════════════════════
  // SECTION 7: SHARED / REUSABLE COMPONENTS
  // ══════════════════════════════════════════════════════════════════════════════
  lines.push('## SECTION 7 — SHARED COMPONENTS (Build Once, Use Everywhere)\n');
  lines.push('Build these as standalone reusable components:');
  lines.push('- `<TopNav>`: Logo, app name, breadcrumb, notifications bell, user avatar + role dropdown');
  lines.push('- `<Sidebar>`: Navigation items from epics. Active item highlighted. Collapsible.');
  lines.push('- `<DataTable>`: Columns, pagination, sort, filter, row hover, empty state, loading skeleton');
  lines.push('- `<FormModal>`: Title, form fields, Cancel + Submit buttons, loading state on submit');
  lines.push('- `<StatusBadge>`: Color-coded chip — success (green), warning (amber), error (red), pending (grey)');
  lines.push('- `<ConfirmDialog>`: "Are you sure?" modal for all destructive actions');
  lines.push('- `<EmptyState>`: Icon + message + optional CTA button');
  lines.push('- `<LoadingSkeleton>`: Mimics the shape of the content it replaces');
  lines.push('- `<ToastNotification>`: Top-right, auto-dismiss 5s, variants: success/error/warning/info');
  if (epics.length > 0) {
    lines.push('\nFeature-specific shared components (one per epic module):');
    epics.forEach((epic: any) => lines.push(`- \`<${(epic.name || 'Epic').replace(/\s+/g, '')}Module>\`: components shared within the ${epic.name} section`));
  }
  lines.push(HR);

  // ══════════════════════════════════════════════════════════════════════════════
  // SECTION 8: NON-FUNCTIONAL CONSTRAINTS (former Section 9)
  // ══════════════════════════════════════════════════════════════════════════════
  lines.push('## SECTION 8 — NON-FUNCTIONAL CONSTRAINTS\n');
  lines.push('- **Responsive**: All screens must work on 320px (mobile) → 1440px+ (desktop)');
  lines.push('- **Accessibility**: WCAG 2.1 AA — keyboard navigable, screen reader labels, focus rings');
  lines.push('- **Performance**: Lazy-load all routes. Paginate or virtualize any list > 50 items.');
  lines.push('- **Authentication guard**: Every route except /login and /signup must redirect to /login if no valid session.');
  if (nfReqs) { lines.push('\nAdditional non-functional requirements from PRD:'); lines.push(nfReqs.substring(0, 600)); }
  if (compliance) { lines.push('\nCompliance constraints:'); lines.push(compliance.substring(0, 400)); }
  lines.push(HR);

  // ══════════════════════════════════════════════════════════════════════════════
  // FINAL DELIVERY CHECKLIST
  // ══════════════════════════════════════════════════════════════════════════════
  lines.push('## FINAL DELIVERY CHECKLIST\n');
  lines.push('When done, verify every item below is present:');
  lines.push(`- [ ] Login screen with all 4 states (default, loading, error, locked)`);
  lines.push(`- [ ] ${epics.length} epic modules in sidebar navigation`);
  lines.push(`- [ ] ${stories.length} screens, one per user story`);
  lines.push(`- [ ] Every screen has: loading, empty, error, success state`);
  lines.push(`- [ ] All colors match the design tokens in Section 1 exactly`);
  lines.push(`- [ ] ${personaNames.length > 0 ? personaNames.length + ' user roles with separate routing and access control' : 'Role-based access control'}`);
  lines.push(`- [ ] Shared components: TopNav, Sidebar, DataTable, FormModal, StatusBadge, ToastNotification, ConfirmDialog`);
  lines.push(`- [ ] Responsive on mobile, tablet, and desktop`);
  lines.push(`- [ ] No hardcoded colors — all use CSS variables from Section 1`);

  return lines.join('\n');
}


export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  /** Dedicated router so `/api/dashboard/*` is not shadowed by SPA or other middleware. */
  const dashboardRouter = express.Router();
  dashboardRouter.get("/metrics", async (req, res) => {
    if (!db) {
      return res.status(503).json({
        message: "Database required for dashboard metrics. Set DATABASE_URL and run db:push.",
      });
    }
    try {
      const domains = parseCommaListParam(req.query.domains);
      const platforms = parseCommaListParam(req.query.platforms);
      const projectIds = parseCommaListParam(req.query.projectIds);
      const presetRaw = typeof req.query.preset === "string" ? req.query.preset : "7d";
      const preset =
        presetRaw === "30d" || presetRaw === "90d" || presetRaw === "all" ? presetRaw : "7d";
      const payload = await computeDashboardMetrics({
        domains,
        platforms,
        projectIds,
        preset,
      });
      res.json(payload);
    } catch (e) {
      if (!res.headersSent) {
        respondStorageError(res, e, "/api/dashboard/metrics", "Failed to compute dashboard metrics");
      }
    }
  });
  app.use("/api/dashboard", dashboardRouter);

  // ── Auth routes (signup, login, logout, forgot-password) ──────────────────
  app.use("/api/auth", createAuthRouter());

  // ── Settings routes (user settings, jira auth settings) ───────────────────
  app.use("/api/settings", createSettingsRouter());

  app.post("/api/projects", async (req, res) => {
    try {
      const normalizedAttachments = normalizeAttachments(req.body);
      const fallbackName = String(req.body?.name || "New AI Project").trim() || "New AI Project";
      const fallbackDomain = String(req.body?.domain || "General").trim() || "General";
      const fallbackPlatform = String(req.body?.platform || "General").trim() || "General";
      const rawDescription = String(req.body?.description || "").trim();
      const fallbackDescription = `Project: ${fallbackName}\nDomain: ${fallbackDomain}\nPlatform: ${fallbackPlatform}`;

      const normalizedBody = {
        ...req.body,
        name: fallbackName,
        domain: fallbackDomain,
        platform: fallbackPlatform,
        description: rawDescription || fallbackDescription,
        attachments: normalizedAttachments.length > 0
          ? normalizedAttachments
          : req.body?.attachments,
      };

      const parsed = insertProjectSchema.safeParse(normalizedBody);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.message });
      }
      const project = await storage.createProject(parsed.data);
      res.status(201).json(toClientProject(project));
    } catch (e) {
      respondStorageError(res, e, "POST /api/projects");
    }
  });

  app.get("/api/projects", async (_req, res) => {
    try {
      const projects = await storage.listProjects();
      res.json(projects);
    } catch (e) {
      respondStorageError(res, e, "GET /api/projects");
    }
  });

  app.get("/api/projects/:id", async (req, res) => {
    try {
      const project = await storage.getProject(req.params.id);
      if (!project) return res.status(404).json({ message: "Project not found" });
      res.json(toClientProject(project));
    } catch (e) {
      respondStorageError(res, e, "GET /api/projects/:id");
    }
  });

  app.patch("/api/projects/:id", async (req, res) => {
    try {
      const body =
        req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
      const project = await storage.updateProject(req.params.id, req.body, manualEditHistoryOptions(body));
      if (!project) return res.status(404).json({ message: "Project not found" });
      if (
        db &&
        req.body &&
        typeof req.body === "object" &&
        typeof (req.body as { userFeedbackRating?: unknown }).userFeedbackRating === "number"
      ) {
        const b = req.body as { userFeedbackRating: number; userFeedbackComment?: string | null };
        // Only propagate to dashboard metrics when the project is fully Jira-pushed.
        // Feedback from projects where the push failed is still saved on the project record
        // (so the user can see it), but should not skew dashboard averages.
        const isCompletedProject =
          project.pipelineStatus === "jira_pushed" ||
          project.pipelineStatus === "jira_synced";
        if (isCompletedProject) {
          try {
            await saveDashboardSettingsUserFeedback({
              projectId: req.params.id,
              rating: b.userFeedbackRating,
              comment: typeof b.userFeedbackComment === "string" ? b.userFeedbackComment : null,
            });
          } catch (e) {
            console.warn("[routes] dashboard_settings feedback sync failed:", e);
          }
        }
      }
      res.json(toClientProject(project));
    } catch (e) {
      respondStorageError(res, e, "PATCH /api/projects/:id");
    }
  });

  app.delete("/api/projects/:id", async (req, res) => {
    try {
      const deleted = await storage.deleteProject(req.params.id);
      if (!deleted) return res.status(404).json({ message: "Project not found" });
      res.status(204).send();
    } catch (e) {
      respondStorageError(res, e, "DELETE /api/projects/:id");
    }
  });

  app.post("/api/projects/:id/pipeline/:step", async (req, res) => {
    const project = await storage.getProject(req.params.id);
    if (!project) {
      const projects = await storage.listProjects();
      console.warn(`[routes] Project not found: id=${req.params.id}, pipeline step=${req.params.step}, stored project count=${projects.length}`);
      return res.status(404).json({ message: "Project not found" });
    }

    const step = req.params.step;
    const config = (project as any).config || { grounded: true, feStoriesOnly: false, autoGenerateAssets: true };
    const pipelineCreatedBy = sanitizeCreatedBy(req.body);

    const executeStep = async (emitProgress: (message: string, percent: number) => void): Promise<unknown> => {
      let updates: Record<string, any> = {};
      switch (step) {
        case "analyze-prd": {
          // Mark as in-progress immediately so if client navigates away and returns,
          // Step2 doesn't re-trigger a duplicate run while the server is still working.
          if (storage instanceof DatabaseStorage) {
            await storage.patchProjectPipelineStatus(project.id, "analyzing");
          } else {
            await storage.updateProject(project.id, { pipelineStatus: "analyzing" });
          }
          const mergedAttachments = mergeAttachmentsForExtraction(
            Array.isArray(project.attachments) ? project.attachments : [],
            req.body?.attachments
          );
          const projectForAnalyze = { ...project, attachments: mergedAttachments };
          const { content: analyzeInput, extractedWordCount, extractionWarnings, pdfEmbeddedImages } = await buildAnalyzeInput(projectForAnalyze, emitProgress);
          if (extractionWarnings.length > 0) {
            console.warn(`[analyze-prd] Extraction warnings: ${extractionWarnings.join('; ')}`);
          }
          const result = await runAnalyzePrd(
            analyzeInput,
            { name: project.name, domain: project.domain || "", platform: project.platform || "" },
            config,
            emitProgress
          );
          const entitiesFound = extractedWordCount;
          updates = {
            prdSections: result.prdSections,
            ingestionStats: { ...result.ingestionStats, entitiesFound, extractionWarnings },
            qualityData: result.qualityData,
            extractedText: analyzeInput,
            pdfEmbeddedImages: pdfEmbeddedImages,
            currentStep: 3,
            pipelineStatus: "prd_analyzed",
            ...(pipelineCreatedBy ? { createdBy: pipelineCreatedBy } : {}),
          };
          emitProgress("Saving PRD and running optional follow-up steps...", 75);
          if (config.generateUiPrompt && result.prdSections) {
            try {
              const directScreenshots: string[] = (Array.isArray(projectForAnalyze.attachments) ? projectForAnalyze.attachments : [])
                .filter((a: any) => a.type === 'screenshot' && a.content)
                .map((a: any) => a.content as string);
              const screenshotDataUrls: string[] = [...directScreenshots, ...pdfEmbeddedImages];
              if (pdfEmbeddedImages.length > 0) {
                console.log(`[s15] Including ${pdfEmbeddedImages.length} embedded image(s) extracted from PDF/DOCX alongside ${directScreenshots.length} direct screenshot(s)`);
              }
              const s15Res = await runRefineSectionWithPrompt(
                result.prdSections,
                's15',
                'Generate the UI Design Foundation for this project. Extract branding, colors, typography, design system, and target devices from the source documents. Where information is not explicitly stated, infer domain-appropriate defaults (e.g. for Travel: blues/greens, sans-serif, light mode; for FinTech: navy/gold, Inter, dark mode). Never leave a field blank.',
                project.domain || '',
                analyzeInput,
                screenshotDataUrls
              );
              updates.prdSections = s15Res.prdSections;
            } catch (e) {
              console.warn('[s15] Auto-generation skipped:', e);
              updates.prdSections = result.prdSections;
            }
            updates.uiPrompt = buildFullUiPrompt({ ...project, prdSections: updates.prdSections });
            console.log(`[uiPrompt] Built ${updates.uiPrompt.length} char prompt with s15 design tokens`);
          }
          if (storage instanceof DatabaseStorage) {
            const bodyAtts = Array.isArray(req.body?.attachments) ? req.body.attachments : undefined;
            const attachmentMeta = bodyAtts?.length
              ? mergeAttachmentsForExtraction(
                  Array.isArray(project.attachments) ? project.attachments : [],
                  bodyAtts,
                ).map(({ content: _c, ...meta }) => meta)
              : undefined;
            await storage.saveAnalyzePrdResults(project.id, {
              prdSections: updates.prdSections as PrdSection[],
              qualityData: updates.qualityData,
              ingestionStats: updates.ingestionStats,
              extractedText: updates.extractedText as string,
              currentStep: updates.currentStep as number,
              pipelineStatus: updates.pipelineStatus as string,
              createdBy: updates.createdBy as string | undefined,
              uiPrompt: updates.uiPrompt as string | null | undefined,
              attachments: attachmentMeta,
            });
            return storage.getProject(project.id);
          }
          break;
        }

        case "decompose": {
          emitProgress("Decomposing PRD into epics and features...", 30);
          const result = await runDecompose(project.prdSections || [], project.domain || "", config);
          updates = {
            epics: result.epics,
            capabilities: result.capabilities,
            currentStep: 4,
            pipelineStatus: "decomposed",
          };
          break;
        }

        case "stories": {
          emitProgress("Generating user stories...", 20);
          const allEpics = project.epics || [];
          const result = await runStories(allEpics, config, project.prdSections || null);
          const ug = result.usGovernance;
          updates = {
            stories: result.stories,
            usGovernance: ug,
            currentStep: 5,
            pipelineStatus: "stories_generated",
          };
          break;
        }


        case "jira-sync": {
          const { jiraPayload } = await runJiraSync(project.name, project.epics || [], project.stories || []);
          updates = {
            jiraPayload,
            currentStep: 7,
            pipelineStatus: "jira_synced",
            projectPublished: project.projectPublished ?? new Date(),
          };
          break;
        }

        default:
          throw new Error(`Unknown pipeline step: ${step}`);
      }
      return storage.updateProject(project.id, updates);
    };

    const executeStepObserved = (emitProgress: (message: string, percent: number) => void) =>
      withAgentObservationContextAsync(project.id, () => executeStep(emitProgress));

    // Slow steps use SSE heartbeat to prevent Azure 240s idle timeout
    const SSE_STEPS = new Set(["analyze-prd", "decompose", "stories"]);
    if (SSE_STEPS.has(step)) {
      runWithSSE(res, executeStepObserved);
    } else {
      try {
        const updated = await withAgentObservationContextAsync(project.id, () => executeStep(() => {}));
        res.json(updated);
      } catch (err: any) {
        if (err.message.startsWith("Unknown pipeline step:")) return res.status(400).json({ message: err.message });
        return res.status(500).json({ message: `Pipeline error: ${err.message}` });
      }
    }
  });

  app.post("/api/projects/:id/refine-quality", async (req, res) => {
    const project = await storage.getProject(req.params.id);
    if (!project) return res.status(404).json({ message: "Project not found" });

    try {
      const { clarification } = req.body;
      const refinedBy = sanitizeCreatedBy(req.body);
      // Pass previous quality score so the agent can use it as a floor
      const previousScore = (project as any)?.qualityData?.qualityScore;
      // Track how many clarification rounds have been completed
      const clarificationRound: number = ((project as any)?.qualityData?.clarificationRound ?? 0) + 1;
      // Respect the autoGenerateAssets config flag so Mermaid diagrams aren't injected when disabled
      const autoGenerateAssets: boolean = ((project as any)?.config?.autoGenerateAssets) !== false;

      // Identify which existing clarifications were NOT answered in this submission.
      // These must be carried forward so unanswered questions persist across partial submissions.
      const existingClarifications: any[] = (project as any)?.qualityData?.clarifications ?? [];
      const answeredIssues = new Set<string>();
      if (clarification) {
        for (const line of clarification.split('\n')) {
          // Lines look like: - Question: "The Non-Functional Requirements section..."
          const m = line.match(/^- Question:\s*"(.+?)"/);
          if (m) answeredIssues.add(m[1].trim());
        }
      }
      const pendingClarifications = existingClarifications.filter((c: any) => {
        const issue = (typeof c === 'string' ? c : (c?.issue || '')).trim();
        return issue && !answeredIssues.has(issue);
      });

      const result = await withAgentObservationContextAsync(project.id, () =>
        runRefineQuality(project.prdSections || [], clarification || "", project.domain || "", (project as any).extractedText || "", previousScore, clarificationRound, autoGenerateAssets, pendingClarifications)
      );
      
      // Update both PRD sections (if they were modified) and quality data
      const updatePayload: any = {
        qualityData: { ...result.qualityData, clarificationRound },
        ...(refinedBy ? { createdBy: refinedBy } : {}),
      };
      
      // Update sections if they were modified (clarification answers or accepted suggestions)
      if (clarification && (clarification.includes("Answer:") || clarification.includes("USER ACCEPTED SUGGESTIONS")) && result.prdSections) {
        updatePayload.prdSections = result.prdSections;
      }
      
      const updated = await storage.updateProject(project.id, updatePayload, prdAiEditHistoryOptions());
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ message: `Refine error: ${err.message}` });
    }
  });

  app.post("/api/projects/:id/regenerate-prd", async (req, res) => {
    const project = await storage.getProject(req.params.id);
    if (!project) return res.status(404).json({ message: "Project not found" });

    try {
      const { requirements } = req.body;
      const regeneratedBy = sanitizeCreatedBy(req.body);
      if (!requirements || !requirements.trim()) {
        return res.status(400).json({ message: "Requirements are required" });
      }
      
      const projectContext = {
        name: project.name,
        domain: project.domain,
        platform: project.platform,
      };
      
      runWithSSE(res, async (_emitProgress) => {
        return withAgentObservationContextAsync(project.id, async () => {
          const result = await runRegeneratePrd(
            project.prdSections || [],
            requirements,
            projectContext
          );
          return storage.updateProject(project.id, {
            prdSections: result.prdSections,
            epics: [],
            stories: [],
            usGovernance: null,
            ...({ qualityData: result.qualityData } as any),
            ...(regeneratedBy ? { createdBy: regeneratedBy } : {}),
          }, prdAiEditHistoryOptions());
        });
      });
    } catch (err: any) {
      res.status(500).json({ message: `Regenerate error: ${err.message}` });
    }
  });

  app.post("/api/projects/:id/refine-section", async (req, res) => {
    const project = await storage.getProject(req.params.id);
    if (!project) return res.status(404).json({ message: "Project not found" });

    try {
      const { sectionId, prompt } = req.body;
      const sectionBy = sanitizeCreatedBy(req.body);
      if (!sectionId || !prompt) {
        return res.status(400).json({ message: "sectionId and prompt are required" });
      }
      // Pass screenshot data URLs for s15 vision-based design extraction
      // Include directly uploaded screenshots AND images extracted from PDFs/DOCX
      const screenshotUrls: string[] = sectionId === 's15'
        ? [
            ...(Array.isArray(project.attachments) ? project.attachments : [])
              .filter((a: any) => a.type === 'screenshot' && a.content)
              .map((a: any) => a.content as string),
            ...((project as any).pdfEmbeddedImages || []),
          ]
        : [];
      const result = await withAgentObservationContextAsync(project.id, () =>
        runRefineSectionWithPrompt(
          project.prdSections || [],
          sectionId,
          prompt,
          project.domain || "",
          (project as any).extractedText || "",
          screenshotUrls
        )
      );
      const updated = await storage.updateProject(project.id, {
        prdSections: result.prdSections,
        ...({ qualityData: result.qualityData } as any),
        ...(sectionBy ? { createdBy: sectionBy } : {}),
      }, prdAiEditHistoryOptions());
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ message: `Section refinement error: ${err.message}` });
    }
  });

  app.post("/api/projects/:id/generate-feature-title", async (req, res) => {
    const project = await storage.getProject(req.params.id);
    if (!project) return res.status(404).json({ message: "Project not found" });

    try {
      const { epicId, userDescription } = req.body;
      if (!epicId || !userDescription?.trim()) {
        return res.status(400).json({ message: "epicId and userDescription are required" });
      }
      const epic = (project.epics || []).find((e: any) => e.id === epicId);
      if (!epic) return res.status(404).json({ message: "Epic not found" });

      const result = await withAgentObservationContextAsync(project.id, () =>
        runGenerateFeatureTitle(
          { name: epic.name, features: epic.features || [] },
          userDescription.trim()
        )
      );
      res.json({ featureTitle: result.featureTitle });
    } catch (err: any) {
      res.status(500).json({ message: `Feature title generation error: ${err.message}` });
    }
  });

  app.post("/api/projects/:id/refine-epic", async (req, res) => {
    const project = await storage.getProject(req.params.id);
    if (!project) return res.status(404).json({ message: "Project not found" });

    try {
      const { epicId, prompt } = req.body;
      if (!epicId || !prompt) {
        return res.status(400).json({ message: "epicId and prompt are required" });
      }
      const result = await withAgentObservationContextAsync(project.id, () =>
        runRefineEpic(project.epics || [], epicId, prompt)
      );
      const updated = await storage.updateProject(project.id, { epics: result.epics }, epicAiEditHistoryOptions());
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ message: `Epic refinement error: ${err.message}` });
    }
  });

  app.post("/api/projects/:id/refine-story", async (req, res) => {
    const project = await storage.getProject(req.params.id);
    if (!project) return res.status(404).json({ message: "Project not found" });

    try {
      const { storyId, prompt } = req.body;
      if (!storyId || !prompt) {
        return res.status(400).json({ message: "storyId and prompt are required" });
      }
      const result = await withAgentObservationContextAsync(project.id, () =>
        runRefineStory(project.stories || [], storyId, prompt)
      );
      const updated = await storage.updateProject(project.id, { stories: result.stories }, usAiEditHistoryOptions());
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ message: `Story refinement error: ${err.message}` });
    }
  });


  // ─── Real Jira Push ────────────────────────────────────────
  app.post("/api/projects/:id/jira-push", async (req, res) => {
    const project = await storage.getProject(req.params.id);
    if (!project) return res.status(404).json({ message: "Project not found" });

    try {
      const body = (req.body || {}) as { jiraProjectKey?: string; jiraSiteUrl?: string };

      const resolvedJiraProjectKey =
        body.jiraProjectKey?.trim().toUpperCase() ||
        project.jiraProjectKey?.trim().toUpperCase() ||
        project.jiraPayload?.projectKey?.trim().toUpperCase() ||
        undefined;
      const resolvedJiraSiteUrl =
        body.jiraSiteUrl?.trim().replace(/\/$/, "") ||
        project.jiraSiteUrl?.trim().replace(/\/$/, "") ||
        undefined;

      // Build smart-retry maps from any previous push stored in jiraIdMaps.
      // Items whose localId appears here are skipped in the agent (no duplicate API call).
      const existingMaps = (project as any).jiraIdMaps || {};
      const previouslyPushedEpics: Record<string, string> = existingMaps.epics || {};
      const previouslyPushedStories: Record<string, string> = existingMaps.stories || {};
      const previouslyPushedTestCases: Record<string, string> = existingMaps.testCases || {};

      const result = await pushToJira(
        project.name,
        project.description || "",
        project.epics || [],
        project.stories || [],
        resolvedJiraProjectKey,
        previouslyPushedEpics,
        previouslyPushedStories,
        previouslyPushedTestCases,
        resolvedJiraSiteUrl,
      );

      const updated = await storage.updateProject(project.id, {
        ...buildJiraPushProjectPatch(project, result, "jira_pushed", resolvedJiraSiteUrl),
      } as any);

      res.json({
        ...updated,
        jiraPushResult: {
          projectKey: result.projectKey,
          projectUrl: result.projectUrl,
          epicCount: result.epicCount,
          storyCount: result.storyCount,
          testCaseCount: result.testCaseCount || 0,
          failedCount: result.failedCount,
          syncStatus: result.syncStatus,
        },
      });
    } catch (err: any) {
      res.status(500).json({ message: `Jira push error: ${err.message}` });
    }
  });

  // ─── Download Bundle: Excel ────────────────────────────────
  app.get("/api/projects/:id/download/excel", async (req, res) => {
    const project = await storage.getProject(req.params.id);
    if (!project) return res.status(404).json({ message: "Project not found" });

    try {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet("Project Artifacts");

      sheet.columns = [
        { header: "Project", key: "project", width: 20 },
        { header: "Epic", key: "epic", width: 25 },
        { header: "User Story", key: "userStory", width: 30 },
        { header: "US Description", key: "usDescription", width: 45 },
        { header: "AC ID", key: "acId", width: 10 },
        { header: "Acceptance Criteria", key: "ac", width: 50 },
        { header: "Story Jira ID", key: "jiraId", width: 15 },
      ];

      // Style header row
      sheet.getRow(1).font = { bold: true, size: 11 };
      sheet.getRow(1).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF1A1A2E" },
      };
      sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };

      const jiraIdMaps = (project as any).jiraIdMaps || { stories: {}, epics: {} };
      const epics = project.epics || [];
      const stories = project.stories || [];

      const formatUsDescription = (story: { asA?: string; iWant?: string; soThat?: string }): string => {
        const lines: string[] = [];
        const asA = story.asA?.trim();
        const iWant = story.iWant?.trim();
        const soThat = story.soThat?.trim();
        if (asA) lines.push(`As a ${asA}`);
        if (iWant) lines.push(`I want ${iWant}`);
        if (soThat) lines.push(`So that ${soThat}`);
        return lines.join('\n');
      };

      const storiesByEpic = new Map<string, typeof stories>();
      for (const story of stories) {
        const eid = story.epicId || 'unmapped';
        if (!storiesByEpic.has(eid)) storiesByEpic.set(eid, []);
        storiesByEpic.get(eid)!.push(story);
      }

      const mergeGroupedStoryCells = (startRow: number, endRow: number) => {
        if (endRow <= startRow) return;
        for (const col of [1, 2, 3, 4, 7]) {
          sheet.mergeCells(startRow, col, endRow, col);
          const cell = sheet.getCell(startRow, col);
          cell.alignment = { wrapText: true, vertical: "top" };
        }
      };

      const emitStoryRows = (epicLabel: string, story: (typeof stories)[0]) => {
        const storyJiraId = jiraIdMaps.stories?.[story.id] || "";
        const usDescription = formatUsDescription(story);
        const acList = story.ac || [];

        if (acList.length > 0) {
          const pairs = acList.map((ac, index) => storyAcToPair(ac, index));
          const startRow = sheet.rowCount + 1;
          pairs.forEach((pair, index) => {
            const isFirst = index === 0;
            sheet.addRow({
              project: isFirst ? project.name : "",
              epic: isFirst ? epicLabel : "",
              userStory: isFirst ? story.title : "",
              usDescription: isFirst ? usDescription : "",
              acId: pair.acId,
              ac: pair.acText,
              jiraId: isFirst ? storyJiraId : "",
            });
          });
          mergeGroupedStoryCells(startRow, sheet.rowCount);
        } else {
          sheet.addRow({
            project: project.name,
            epic: epicLabel,
            userStory: story.title,
            usDescription,
            acId: "",
            ac: "",
            jiraId: storyJiraId,
          });
        }
      };

      for (const epic of epics) {
        const epicStories = storiesByEpic.get(epic.id) || [];
        for (const story of epicStories) emitStoryRows(epic.name, story);
      }

      const unmapped = storiesByEpic.get('unmapped') || [];
      for (const story of unmapped) emitStoryRows("(Unmapped)", story);
      sheet.eachRow((row) => {
        row.alignment = { wrapText: true, vertical: "top" };
      });

      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      );
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${project.name.replace(/\s+/g, "_")}_artifacts.xlsx"`
      );

      await workbook.xlsx.write(res);
      res.end();
    } catch (err: any) {
      res.status(500).json({ message: `Excel generation error: ${err.message}` });
    }
  });

  // ─── Download Bundle: PRD Document ────────────────────────
  // Helper to separate mermaid blocks from regular content
  // ─── Helpers for pipe‑table detection in section content ─────────────────
  type ContentSegment = { type: 'text'; text: string } | { type: 'table'; headers: string[]; rows: string[][] };
  /** Same order as client `renderAllPrdDiagrams` keys `${sectionId}_${index}` */
  type PrdExportSegment = ContentSegment | { type: 'mermaid'; index: number; code: string };

  function isTableLine(l: string): boolean {
    const t = l.trim();
    return t.startsWith('|') && t.endsWith('|') && t.split('|').length > 2;
  }

  function isSepLine(l: string): boolean { return /^[\|\s\-:]+$/.test(l.trim()); }

  function parseTableBlock(block: string): { headers: string[]; rows: string[][] } {
    const parseRow = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    const headers = parseRow(lines[0]);
    const startIdx = lines.length > 1 && isSepLine(lines[1]) ? 2 : 1;
    const rows = lines.slice(startIdx).filter(l => !isSepLine(l) && l.includes('|')).map(parseRow);
    return { headers, rows };
  }

  /** Pipe tables + prose from plain text (no mermaid fences). */
  function parsePlainTextIntoTableSegments(text: string): ContentSegment[] {
    const segments: ContentSegment[] = [];
    const lines = text.split('\n');
    let buf: string[] = [];
    let inTable = false;

    for (const line of lines) {
      const tbl = isTableLine(line);
      if (tbl !== inTable) {
        if (buf.length) {
          if (inTable) {
            const { headers, rows } = parseTableBlock(buf.join('\n'));
            segments.push({ type: 'table', headers, rows });
          } else {
            const t = buf.join('\n').trim();
            if (t) segments.push({ type: 'text', text: t });
          }
        }
        buf = [];
        inTable = tbl;
      }
      buf.push(line);
    }
    if (buf.length) {
      if (inTable) {
        const { headers, rows } = parseTableBlock(buf.join('\n'));
        segments.push({ type: 'table', headers, rows });
      } else {
        const t = buf.join('\n').trim();
        if (t) segments.push({ type: 'text', text: t });
      }
    }

    return segments;
  }

  /**
   * Interleave text/tables with mermaid blocks in source order so headings stay with the right diagram.
   * Indices match client PNG keys (non-empty ```mermaid``` blocks only).
   */
  function parseSectionExportSegments(content: string): PrdExportSegment[] {
    const mermaidRegex = /```\s*mermaid\s*([\s\S]*?)```/gi;
    const ordered: PrdExportSegment[] = [];
    let lastIndex = 0;
    let m: RegExpExecArray | null;
    let mermaidIndex = 0;
    while ((m = mermaidRegex.exec(content)) !== null) {
      if (m.index > lastIndex) {
        const t = content.slice(lastIndex, m.index);
        if (t.trim()) ordered.push(...parsePlainTextIntoTableSegments(t));
      }
      const code = (m[1] ?? "").trim();
      if (code) ordered.push({ type: "mermaid", index: mermaidIndex++, code });
      lastIndex = m.index + m[0].length;
    }
    if (lastIndex < content.length) {
      const t = content.slice(lastIndex);
      if (t.trim()) ordered.push(...parsePlainTextIntoTableSegments(t));
    }
    if (ordered.length === 0 && content.trim()) {
      ordered.push(...parsePlainTextIntoTableSegments(content));
    }
    return ordered;
  }

  /** Strip HTML tags from LLM/PRD content so PDF/DOCX render visible body text (not white-on-white). */
  function stripMarkupForExport(s: string): string {
    if (!s) return "";
    return s.replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").trim();
  }

  const FLOW_DIAGRAM_MARKER = "[Flow Diagram]";

  /** Plain text with an optional `[Flow Diagram]` block: monospace block reads clearly in PDF exports. */
  function renderPdfTextSegment(pdf: InstanceType<typeof PDFDocument>, segmentText: string, ink: string): void {
    const pageInnerW = (pdf.page.width ?? 595) - 96;
    const pageH = pdf.page.height ?? 842;
    const marginPdf = 48;
    const ensureTextPage = () => {
      if (pdf.y > pageH - marginPdf - 36) {
        pdf.addPage();
        pdf.x = marginPdf;
      }
    };
    if (!segmentText.includes(FLOW_DIAGRAM_MARKER)) {
      for (const para of segmentText.split(/\r?\n+/).filter(Boolean)) {
        const line = stripMarkupForExport(para);
        if (!line) continue;
        ensureTextPage();
        pdf.fillColor(ink).font("Helvetica").fontSize(11).text(line, { align: "left" });
        pdf.moveDown(0.3);
      }
      return;
    }
    const idx = segmentText.indexOf(FLOW_DIAGRAM_MARKER);
    const before = segmentText.slice(0, idx).trim();
    const fromMarker = segmentText.slice(idx).trim();
    if (before) {
      for (const para of before.split(/\r?\n+/).filter(Boolean)) {
        const line = stripMarkupForExport(para);
        if (!line) continue;
        ensureTextPage();
        pdf.fillColor(ink).font("Helvetica").fontSize(11).text(line, { align: "left" });
        pdf.moveDown(0.3);
      }
    }
    pdf.moveDown(0.15);
    pdf.fillColor(ink).font("Courier").fontSize(8.5);
    for (const line of fromMarker.split(/\r?\n/)) {
      const ln = stripMarkupForExport(line);
      ensureTextPage();
      pdf.text(ln.length ? ln : " ", { align: "left", width: pageInnerW });
      pdf.moveDown(0.14);
    }
    pdf.font("Helvetica");
    pdf.moveDown(0.2);
  }

  /** When client PNG is missing, show Mermaid source in monospace (readable vs broken “readable” transform). */
  function renderPdfMermaidFallback(pdf: InstanceType<typeof PDFDocument>, code: string, ink: string): void {
    const pageInnerW = (pdf.page.width ?? 595) - 96;
    pdf.moveDown(0.25);
    pdf.fillColor(ink).font("Courier").fontSize(8.5);
    pdf.text("[Flow Diagram — chart source]", { align: "left" });
    pdf.moveDown(0.12);
    for (const line of code.split("\n")) {
      const ln = stripMarkupForExport(line);
      pdf.text(ln.length ? ln : " ", { align: "left", width: pageInnerW });
      pdf.moveDown(0.12);
    }
    pdf.font("Helvetica");
    pdf.moveDown(0.25);
  }

  app.post("/api/projects/:id/download/prd", async (req, res) => {
    const project = await storage.getProject(req.params.id);
    if (!project) return res.status(404).json({ message: "Project not found" });

    try {
      const { format: rawFormat, diagrams } = req.body as {
        format?: string;
        diagrams?: Record<string, { base64: string; width: number; height: number }>;
      };
      const format = rawFormat === "pdf" || rawFormat === "docx" || rawFormat === "md"
        ? rawFormat
        : "pdf";

      const sections: PrdSection[] = project.prdSections || [];
      const safeProjectName = project.name.replace(/[^a-zA-Z0-9._-]+/g, "_");
      const generatedDate = new Date().toISOString().split("T")[0];

      const qualityData = (project as any)?.qualityData as
        | {
            qualityScore?: number;
            clarity?: string;
            completeness?: string;
          }
        | undefined;

      if (format === "pdf") {
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${safeProjectName}_PRD.pdf"`
        );

        const pdf = new PDFDocument({ size: "A4", margin: 48 });
        pdf.pipe(res);

        const ink = "#111111";
        pdf.fillColor(ink).strokeColor("#333333");
        pdf.fontSize(22).font("Helvetica-Bold").text("Product Requirements Document");
        pdf.moveDown(0.5);
        pdf.fillColor(ink).fontSize(15).font("Helvetica-Bold").text(stripMarkupForExport(project.name));
        pdf.moveDown(0.4);
        pdf.fillColor(ink).font("Helvetica").fontSize(10).text(`Domain: ${stripMarkupForExport(String(project.domain))}`);
        pdf.fillColor(ink).fontSize(10).text(`Platform: ${stripMarkupForExport(String(project.platform))}`);
        pdf.fillColor(ink).fontSize(10).text(`Generated: ${generatedDate}`);

        for (const section of sections) {
          pdf.moveDown(1);
          pdf.fillColor(ink).font("Helvetica-Bold").fontSize(14).text(stripMarkupForExport(section.title), { underline: true });
          pdf.moveDown(0.4);

          const exportSegments = parseSectionExportSegments(section.content || "");
          const pageHeight = pdf.page.height ?? 842;
          const marginPdf = 48;
          const startX = 48;

          const ensurePdfRowSpace = (minH: number) => {
            if (pdf.y + minH > pageHeight - marginPdf) {
              pdf.addPage();
              pdf.x = marginPdf;
              pdf.y = marginPdf;
            }
          };

          if (exportSegments.length === 0) {
            pdf.fillColor(ink).font("Helvetica").fontSize(11).text("-");
          } else {
            for (const seg of exportSegments) {
              if (seg.type === "text") {
                renderPdfTextSegment(pdf, seg.text, ink);
              } else if (seg.type === "table") {
                const colCount = seg.headers.length || (seg.rows[0]?.length ?? 0);
                if (colCount === 0) continue;
                const pageWidth = (pdf.page.width ?? 595) - 96;
                const colWidth = Math.floor(pageWidth / colCount);
                const cellPad = 4;

                const drawRow = (cells: string[], bold: boolean, bg?: string) => {
                  const heights = cells.map((cell) => {
                    const w = colWidth - cellPad * 2;
                    const t = stripMarkupForExport(cell || "");
                    return pdf.heightOfString(t, { width: w > 10 ? w : 10 }) + cellPad * 2;
                  });
                  const maxH = Math.max(...heights, 14);
                  ensurePdfRowSpace(maxH + 4);
                  const x0 = startX;
                  const y0 = pdf.y;
                  for (let ci = 0; ci < colCount; ci++) {
                    const cx = x0 + ci * colWidth;
                    if (bg) { pdf.save().rect(cx, y0, colWidth, maxH).fill(bg).restore(); }
                    pdf.rect(cx, y0, colWidth, maxH).stroke("#cccccc");
                    pdf.fillColor(ink).fontSize(9).font(bold ? "Helvetica-Bold" : "Helvetica")
                      .text(stripMarkupForExport(cells[ci] || ""), cx + cellPad, y0 + cellPad, { width: colWidth - cellPad * 2, height: maxH - cellPad * 2 });
                  }
                  pdf.y = y0 + maxH;
                  pdf.x = startX;
                };

                drawRow(seg.headers, true, "#f0f0f0");
                for (const row of seg.rows) {
                  drawRow(row, false);
                }
                pdf.moveDown(0.5);
              } else {
                const diagramKey = `${section.id}_${seg.index}`;
                const diagramData = diagrams?.[diagramKey];
                if (diagramData?.base64) {
                  pdf.moveDown(0.3);
                  const imgBuffer = Buffer.from(diagramData.base64, "base64");
                  const pageW = pdf.page.width ?? 595;
                  const pageInnerW = pageW - marginPdf * 2;
                  const pageInnerH = pageHeight - marginPdf * 2;
                  const w0 = Math.max(diagramData.width, 1);
                  const h0 = Math.max(diagramData.height, 1);
                  const scale = Math.min(1, pageInnerW / w0, pageInnerH / h0);
                  const w = Math.round(w0 * scale);
                  const h = Math.round(h0 * scale);
                  let yDraw = pdf.y;
                  if (yDraw + h > pageHeight - marginPdf) {
                    pdf.addPage();
                    yDraw = marginPdf;
                    pdf.y = yDraw;
                  }
                  const xDraw = marginPdf + Math.max(0, (pageInnerW - w) / 2);
                  pdf.image(imgBuffer, xDraw, yDraw, { width: w, height: h });
                  pdf.y = yDraw + h + 14;
                  pdf.x = marginPdf;
                  pdf.moveDown(0.2);
                } else {
                  renderPdfMermaidFallback(pdf, seg.code, ink);
                }
              }
            }
          }
        }

        if (qualityData) {
          pdf.moveDown(1);
          pdf.fillColor(ink).font("Helvetica-Bold").fontSize(14).text("Quality Assessment", { underline: true });
          if (qualityData.qualityScore !== undefined) {
            pdf.fillColor(ink).font("Helvetica").fontSize(11).text(`Quality Score: ${qualityData.qualityScore}/100`);
          }
          if (qualityData.clarity) {
            pdf.fillColor(ink).fontSize(11).text(`Clarity: ${stripMarkupForExport(String(qualityData.clarity))}`);
          }
          if (qualityData.completeness) {
            pdf.fillColor(ink).fontSize(11).text(`Completeness: ${stripMarkupForExport(String(qualityData.completeness))}`);
          }
        }

        pdf.end();
        return;
      }

      if (format === "docx") {
        const docxInk = "000000";
        /** Sum of column widths (twips). Without explicit widths + FIXED layout, Word/Pages often shrink columns to ~0 (vertical letter stack). */
        const DOCX_TABLE_GRID_TWIP = 9000;
        const docxColumnWidths = (colCount: number): number[] => {
          const n = Math.max(1, colCount);
          const base = Math.floor(DOCX_TABLE_GRID_TWIP / n);
          const widths = Array.from({ length: n }, () => base);
          widths[n - 1] = DOCX_TABLE_GRID_TWIP - base * (n - 1);
          return widths;
        };

        const docChildren: (Paragraph | Table)[] = [
          new Paragraph({
            heading: HeadingLevel.TITLE,
            children: [new TextRun({ text: "Product Requirements Document", color: docxInk, bold: true })],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            children: [new TextRun({ text: stripMarkupForExport(project.name), color: docxInk })],
          }),
          new Paragraph({ children: [new TextRun({ text: `Domain: ${stripMarkupForExport(String(project.domain))}`, color: docxInk, size: 22 })] }),
          new Paragraph({ children: [new TextRun({ text: `Platform: ${stripMarkupForExport(String(project.platform))}`, color: docxInk, size: 22 })] }),
          new Paragraph({ children: [new TextRun({ text: `Generated: ${generatedDate}`, color: docxInk, size: 22 })] }),
          new Paragraph({ text: "" }),
        ];

        const appendDocxTextSegment = (segmentText: string): void => {
          if (!segmentText.includes(FLOW_DIAGRAM_MARKER)) {
            for (const para of segmentText.split(/\r?\n+/).filter(Boolean)) {
              const line = stripMarkupForExport(para);
              if (!line) continue;
              docChildren.push(
                new Paragraph({ children: [new TextRun({ text: line, color: docxInk, size: 22 })] })
              );
            }
            return;
          }
          const ix = segmentText.indexOf(FLOW_DIAGRAM_MARKER);
          const before = segmentText.slice(0, ix).trim();
          const fromMarker = segmentText.slice(ix).trim();
          if (before) {
            for (const para of before.split(/\r?\n+/).filter(Boolean)) {
              const line = stripMarkupForExport(para);
              if (!line) continue;
              docChildren.push(
                new Paragraph({ children: [new TextRun({ text: line, color: docxInk, size: 22 })] })
              );
            }
          }
          for (const line of fromMarker.split(/\r?\n/)) {
            const ln = stripMarkupForExport(line);
            docChildren.push(
              new Paragraph({
                children: [new TextRun({ text: ln.length ? ln : " ", font: "Courier New", size: 18, color: docxInk })],
              })
            );
          }
        };

        const appendDocxMermaidFallback = (code: string): void => {
          docChildren.push(
            new Paragraph({
              children: [
                new TextRun({ text: "[Flow Diagram — chart source]", font: "Courier New", size: 18, color: docxInk }),
              ],
            })
          );
          for (const line of code.split("\n")) {
            const ln = stripMarkupForExport(line);
            docChildren.push(
              new Paragraph({
                children: [new TextRun({ text: ln.length ? ln : " ", font: "Courier New", size: 18, color: docxInk })],
              })
            );
          }
        };

        const thinBorder = { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" };
        const cellBorders = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

        for (const section of sections) {
          docChildren.push(
            new Paragraph({
              heading: HeadingLevel.HEADING_2,
              children: [new TextRun({ text: stripMarkupForExport(section.title), color: docxInk })],
            })
          );

          const exportSegments = parseSectionExportSegments(section.content || "");

          if (exportSegments.length === 0) {
            docChildren.push(new Paragraph({ children: [new TextRun({ text: "-", color: docxInk, size: 22 })] }));
          } else {
            for (const seg of exportSegments) {
              if (seg.type === "text") {
                appendDocxTextSegment(seg.text);
              } else if (seg.type === "table") {
                const makeRow = (cells: string[], bold: boolean, shading?: string) =>
                  new TableRow({
                    children: cells.map(cell =>
                      new TableCell({
                        borders: cellBorders,
                        shading: shading ? { fill: shading } : undefined,
                        children: [
                          new Paragraph({
                            children: [
                              new TextRun({
                                text: stripMarkupForExport(cell),
                                bold,
                                size: 20,
                                color: docxInk,
                              }),
                            ],
                          }),
                        ],
                      })
                    ),
                  });

                const tableRows = [makeRow(seg.headers, true, "F0F0F0")];
                for (const row of seg.rows) tableRows.push(makeRow(row, false));

                const colCount = seg.headers.length || seg.rows[0]?.length || 1;
                docChildren.push(
                  new Table({
                    width: { size: 100, type: WidthType.PERCENTAGE },
                    layout: TableLayoutType.FIXED,
                    columnWidths: docxColumnWidths(colCount),
                    rows: tableRows,
                  })
                );
                docChildren.push(new Paragraph({ text: "" }));
              } else {
                const diagramKey = `${section.id}_${seg.index}`;
                const diagramData = diagrams?.[diagramKey];
                if (diagramData?.base64) {
                  const imgBuffer = Buffer.from(diagramData.base64, "base64");
                  const maxWidth = 600;
                  const scale = Math.min(1, maxWidth / diagramData.width);
                  docChildren.push(
                    new Paragraph({
                      children: [
                        new ImageRun({
                          data: imgBuffer,
                          transformation: {
                            width: Math.round(diagramData.width * scale),
                            height: Math.round(diagramData.height * scale),
                          },
                          type: "png",
                        }),
                      ],
                    })
                  );
                } else {
                  appendDocxMermaidFallback(seg.code);
                }
              }
            }
          }

          docChildren.push(new Paragraph({ text: "" }));
        }

        if (qualityData) {
          docChildren.push(
            new Paragraph({
              heading: HeadingLevel.HEADING_2,
              children: [new TextRun({ text: "Quality Assessment", color: docxInk })],
            })
          );
          if (qualityData.qualityScore !== undefined) {
            docChildren.push(
              new Paragraph({
                children: [
                  new TextRun({
                    text: `Quality Score: ${qualityData.qualityScore}/100`,
                    color: docxInk,
                    size: 22,
                  }),
                ],
              })
            );
          }
          if (qualityData.clarity) {
            docChildren.push(
              new Paragraph({
                children: [
                  new TextRun({
                    text: `Clarity: ${stripMarkupForExport(String(qualityData.clarity))}`,
                    color: docxInk,
                    size: 22,
                  }),
                ],
              })
            );
          }
          if (qualityData.completeness) {
            docChildren.push(
              new Paragraph({
                children: [
                  new TextRun({
                    text: `Completeness: ${stripMarkupForExport(String(qualityData.completeness))}`,
                    color: docxInk,
                    size: 22,
                  }),
                ],
              })
            );
          }
        }

        const doc = new Document({
          sections: [
            {
              properties: {
                page: {
                  margin: {
                    top: convertInchesToTwip(1),
                    right: convertInchesToTwip(1),
                    bottom: convertInchesToTwip(1),
                    left: convertInchesToTwip(1),
                  },
                },
              },
              children: docChildren,
            },
          ],
        });

        const buffer = await Packer.toBuffer(doc);
        res.setHeader(
          "Content-Type",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        );
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${safeProjectName}_PRD.docx"`
        );
        res.send(buffer);
        return;
      }

      let prdContent = `# Product Requirements Document\n`;
      prdContent += `## ${project.name}\n\n`;
      prdContent += `**Domain:** ${project.domain}\n`;
      prdContent += `**Platform:** ${project.platform}\n`;
      prdContent += `**Generated:** ${generatedDate}\n\n`;
      prdContent += `---\n\n`;

      for (const section of sections) {
        prdContent += `## ${section.title}\n\n`;
        prdContent += `${section.content}\n\n`;
      }

      // Add quality data if available
      if (qualityData) {
        prdContent += `---\n\n## Quality Assessment\n\n`;
        prdContent += `- **Quality Score:** ${qualityData.qualityScore}/100\n`;
        prdContent += `- **Clarity:** ${qualityData.clarity}\n`;
        prdContent += `- **Completeness:** ${qualityData.completeness}\n`;
      }

      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${safeProjectName}_PRD.md"`
      );
      res.send(prdContent);
    } catch (err: any) {
      res.status(500).json({ message: `PRD generation error: ${err.message}` });
    }
  });

  // ─── Generate Full UI Prompt (deterministic; no QA agent) ───────────────────
  app.post("/api/projects/:id/generate-full-ui-prompt", async (req, res) => {
    const project = await storage.getProject(req.params.id);
    if (!project) return res.status(404).json({ message: "Project not found" });

    try {
      const uiPrompt = buildFullUiPrompt(project);
      const updated = await storage.updateProject(project.id, { uiPrompt }, { editSource: "ai" });
      res.json({ uiPrompt, input_tokens: 0, output_tokens: 0, project: updated });
    } catch (err: any) {
      res.status(500).json({ message: `UI prompt generation error: ${err.message}` });
    }
  });

  // ─── Download UI Prompt (.docx) ────────────────────────────────────────────
  // Helper: convert the markdown UI prompt into DOCX paragraphs
  function uiPromptToDocxParagraphs(markdown: string): Paragraph[] {
    const result: Paragraph[] = [];
    for (const line of markdown.split('\n')) {
      const t = line.trim();
      if (!t) {
        result.push(new Paragraph({ spacing: { after: 80 } }));
      } else if (t.startsWith('# ')) {
        result.push(new Paragraph({ text: t.slice(2), heading: HeadingLevel.HEADING_1, spacing: { before: 400, after: 200 } }));
      } else if (t.startsWith('## ')) {
        result.push(new Paragraph({ text: t.slice(3), heading: HeadingLevel.HEADING_2, spacing: { before: 320, after: 160 } }));
      } else if (t.startsWith('### ')) {
        result.push(new Paragraph({ text: t.slice(4), heading: HeadingLevel.HEADING_3, spacing: { before: 240, after: 120 } }));
      } else if (t.startsWith('- ') || t.startsWith('* ')) {
        // Bullet list item — use '•' prefix since docx numbering requires pre-registering styles
        const text = t.slice(2);
        const parts = text.split(/(\*\*[^*]+\*\*)/);
        result.push(new Paragraph({
          children: [
            new TextRun({ text: '  • ', bold: false }),
            ...parts.map(p => p.startsWith('**') && p.endsWith('**')
              ? new TextRun({ text: p.slice(2, -2), bold: true })
              : new TextRun({ text: p })
            ),
          ],
          spacing: { after: 80 },
          indent: { left: 360 },
        }));
      } else if (/^\d+\.\s/.test(t)) {
        // Numbered list item
        const text = t.replace(/^\d+\.\s/, '');
        const num = t.match(/^(\d+)\./)?.[1] || '';
        result.push(new Paragraph({
          children: [
            new TextRun({ text: `  ${num}. `, bold: false }),
            new TextRun({ text }),
          ],
          spacing: { after: 80 },
          indent: { left: 360 },
        }));
      } else {
        // Normal paragraph — parse **bold** inline
        const parts = t.split(/(\*\*[^*]+\*\*)/);
        result.push(new Paragraph({
          children: parts.map(p => p.startsWith('**') && p.endsWith('**')
            ? new TextRun({ text: p.slice(2, -2), bold: true })
            : new TextRun({ text: p })
          ),
          spacing: { after: 100 },
        }));
      }
    }
    return result;
  }

  app.get("/api/projects/:id/download/ui-prompt", async (req, res) => {
    const project = await storage.getProject(req.params.id);
    if (!project) return res.status(404).json({ message: "Project not found" });

    const uiPrompt = (project as any).uiPrompt;
    if (!uiPrompt) return res.status(404).json({ message: "UI prompt not generated for this project" });

    const safeName = project.name.replace(/[^a-zA-Z0-9._-]+/g, "_");

    const doc = new Document({
      title: `${project.name} — UI Design Specification`,
      description: `AI-generated UI Design Specification Prompt for ${project.name}`,
      styles: {
        default: {
          heading1: { run: { size: 36, bold: true, color: "1A1A1A" }, paragraph: { spacing: { before: 400, after: 200 } } },
          heading2: { run: { size: 28, bold: true, color: "2A2A2A" }, paragraph: { spacing: { before: 320, after: 160 } } },
          heading3: { run: { size: 24, bold: true, color: "3A3A3A" }, paragraph: { spacing: { before: 240, after: 120 } } },
          document: { run: { size: 22, font: "Calibri" }, paragraph: { spacing: { after: 100 } } },
        },
      },
      sections: [{
        properties: {
          page: { margin: { top: 1080, bottom: 1080, left: 1080, right: 1080 } },
        },
        children: uiPromptToDocxParagraphs(uiPrompt),
      }],
    });

    const buffer = await Packer.toBuffer(doc);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}_UI_Prompt.docx"`);
    res.send(buffer);
  });

  // ─── US Quality Assessment ─────────────────────────────────────────────────
  app.post("/api/usqa/assess", async (req, res) => {
    try {
      const body = req.body || {};
      const projectName = typeof body.projectName === "string" ? body.projectName.trim() : "";
      const excelContent = typeof body.excelContent === "string" ? body.excelContent : "";
      if (!projectName) return res.status(400).json({ message: "projectName is required" });
      if (!excelContent) return res.status(400).json({ message: "excelContent is required" });

      const projectContext = `Project: ${projectName}, Domain: ${body.domain || "General"}, Platform: ${body.platform || "General"}`;
      const prdPayload = await resolveUsqaPrdPayload(
        {
          prdAttachments: Array.isArray(body.prdAttachments) ? body.prdAttachments : undefined,
          prdContent: body.prdContent ?? null,
          prdName: body.prdName ?? null,
        },
        projectContext,
        runExtractContent,
      );

      await streamUSQAAssessment(res, {
        projectName,
        domain: body.domain ?? "",
        platform: body.platform ?? "",
        description: body.description ?? "",
        excelContent,
        excelName: body.excelName ?? "stories.xlsx",
        prdContent: prdPayload.prdContent,
        prdName: prdPayload.prdName,
      });
    } catch (err: any) {
      if (!res.headersSent) {
        res.status(500).json({ message: err.message || "USQA assessment failed" });
      }
    }
  });

  app.post("/api/usqa/refine-story", async (req, res) => {
    try {
      const body = req.body || {};
      if (!body.storyId) return res.status(400).json({ message: "storyId is required" });
      const result = await runUSQARefineStory(body);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message || "USQA refine-story failed" });
    }
  });

  // Agent health check endpoint
  app.get("/api/agents/health", async (_req, res) => {
    try {
      const health = await checkAgentHealth();
      res.json(health);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  // Warmup endpoint — triggers cold-start on all agents
  app.post("/api/agents/warmup", (_req, res) => {
    // Respond immediately; warmup runs in background
    res.json({ message: "Warmup triggered" });
    warmupAllAgents().catch(() => {});
  });

  return httpServer;
}
