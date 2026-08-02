import express, { type Express, type Request, type Response } from "express";
import type { Server } from "http";
import crypto from "crypto";
import { storage } from "../core/storage";
import type { UpdateProjectOptions } from "../core/storage";
import { DatabaseStorage } from "../core/databaseStorage";
import { insertProjectSchema, type Epic, type PrdSection, type Project, type JiraIdMaps } from "@shared/schema";
import { createAuthRouter } from "./authRoutes";
import { createJiraOAuthRouter } from "./jiraOAuthRoutes";
import { createJiraSyncRouter } from "./jiraSyncRoutes";
import { resolveJiraAuthForRequest, resolveJiraAuthPreferringStoredUser, fetchJiraStoriesForEpicsWithAuth } from "../core/jiraSyncService";
import { accessTokenFromRequest } from "../core/jiraBearerAuth";
import { jiraUserHasConnection } from "../core/jiraCredentialAuth";
import { pushToJiraWithAuth } from "../core/jiraPushService";
import { createSettingsRouter } from "./settingsRoutes";
import { requireAuth, optionalAuth, getAuthUserId } from "./authMiddleware";
import {
  resolveExecutionAccess,
  canMutateProject,
  writeOwnerFilter,
  type ExecutionAccess,
} from "../core/executionAccess";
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
  runGenerateHld,
  runUnifiedQuality,
  runRegenerateDocument,
  runGenerateFeatureTitle,
  checkAgentHealth,
  warmupAllAgents,
  pushToJira,
  runJiraSync,
  streamUSQAAssessment,
  runUSQARefineStory,
  runCodeReaderTree,
  runCodeReaderScan,
  runCodeReaderBranches,
} from "../clients/agentClient";
import { buildCodeContextBlock, injectCodeContextHldSection, orderPrdSectionsForDisplay, orderSectionsForDisplay, migrateLegacyPrdHldSplit } from "../core/codeContext";
import type { CodeContext, CodeWorkspace } from "@shared/schema";
import { resolveRepoBranch } from "@shared/repoUrl";
import { normalizeProjectRepos, type SelectedRepoFile } from "@shared/repoConfig";
import { fetchAndWritePathsToBlob, ingestRepoTreeToBlob } from "../core/repoSnapshotIngest";
import { newRepoSnapshotId, readRepoFileContent, readPrefetchedFilesFromSnapshot } from "../core/repoBlobStore";
import { discoverPriorArtPaths, loadPriorArtFromSnapshot } from "../core/priorArtFromTree";
import { recoverRepoWorkspaceFromSnapshot } from "../core/repoSnapshotRecover";
import { withAgentObservationContextAsync } from "../observability/agentObservation";
import { db } from "../core/db";
import { computeDashboardMetrics, saveDashboardSettingsUserFeedback } from "../core/dashboardMetrics";
import { resolveUsqaPrdPayload } from "../core/usqaPrdUtils";
import { buildUsqaExcelBase64, storyAcToPair } from "../core/usqaJiraExcel";
import { AGENT_URLS, isLocalJiraSyncAgent } from "../config";
import {
  applyJiraTruthToStories,
  buildJiraKeyToLocalMap,
  fetchScopeCreepJiraLive,
  fetchScopeCreepJiraWithAuth,
  resolveScopeCreepPreferredSiteUrl,
  collectMappedJiraKeys,
  buildScopeCreepJiraFetchResult,
  buildScopeCreepStructuringInput,
  buildScopeCreepDecomposeSections,
  computeScopeCreepIncrementalExtractedText,
  mergeScopeCreepEpics,
  mergeScopeCreepPrdSections,
  mergeScopeCreepStories,
  epicsNeedingScopeCreepStories,
  resolveJiraProjectKeyFromBaseline,
  resolveJiraSiteUrlFromBaseline,
  scopeCreepJiraResultFromClientPayload,
  toScopeCreepJiraApiResponse,
  type ScopeCreepBaseline,
  type ScopeCreepJiraFetchResult,
} from "../core/scopeCreepJira";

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

function manualEditHistoryOptions(
  body: Record<string, unknown>,
  userEmail?: string | null,
): UpdateProjectOptions {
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
    editedBy: userEmail?.trim() || undefined,
  };
}

const mutateWriteOwnerByReq = new WeakMap<Request, string | undefined>();

async function executionAccessFor(req: Request): Promise<ExecutionAccess> {
  return resolveExecutionAccess(getAuthUserId(req));
}

function mutateWriteOwnerId(req: Request): string | undefined {
  if (mutateWriteOwnerByReq.has(req)) return mutateWriteOwnerByReq.get(req);
  return getAuthUserId(req);
}

async function loadProjectForRead(req: Request, id: string): Promise<Project | undefined> {
  const access = await executionAccessFor(req);
  return storage.getProjectForRead(id, access.listOwnerFilter);
}

async function loadProjectForMutate(
  req: Request,
  id: string,
  res: Response,
): Promise<Project | null> {
  const access = await executionAccessFor(req);
  const project = await storage.getProjectForRead(id, access.listOwnerFilter);
  if (!project) {
    res.status(404).json({ message: "Project not found" });
    return null;
  }
  const userId = getAuthUserId(req);
  if (!canMutateProject(project, userId, access)) {
    res.status(403).json({ message: "You do not have permission to modify this execution." });
    return null;
  }
  mutateWriteOwnerByReq.set(req, writeOwnerFilter(userId, access));
  return project;
}

function sanitizeForPostgresJson<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_key, val) =>
      typeof val === "string" ? val.replace(/\u0000/g, "") : val,
    ),
  ) as T;
}

function truncatePriorArtForStorage(
  prior: CodeContext["prior_art"],
): CodeContext["prior_art"] | undefined {
  if (!prior || typeof prior !== "object") return undefined;
  const out: Partial<Record<"requirements" | "design" | "openapi", string>> = {};
  for (const [k, v] of Object.entries(prior)) {
    if (typeof v === "string" && v.trim()) {
      out[k as keyof typeof out] = v.slice(0, 12_000);
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Strip large server-only blobs before sending a project to the browser.
 * - extractedText: used only server-side for pipeline prompts; not rendered in the UI.
 * - attachments[].content: base64 file bytes; the UI only needs name/type/size for display,
 *   and analyze-prd always re-receives content from the in-memory wizard store.
 * This keeps each project response under ~50 KB, preventing Azure Container Apps hangs.
 */
function toClientProject(p: Project): Project {
  const codeContext = p.codeWorkspace?.codeContext;
  let slimCodeContext: CodeContext | null | undefined = codeContext;
  if (codeContext) {
    const { prior_art: _prior, scanned_files, ...rest } = codeContext;
    slimCodeContext = {
      ...rest,
      ...(Array.isArray(scanned_files) && scanned_files.length
        ? { scanned_files: scanned_files.map(({ content: _c, ...meta }) => meta) }
        : {}),
      ...(codeContext.prior_art_found?.length ? { prior_art_found: codeContext.prior_art_found } : {}),
    };
    const md = codeContext.code_scan_md;
    if (typeof md === "string" && md.length > 12_000) {
      slimCodeContext.code_scan_md = `${md.slice(0, 12_000)}\n\n…[truncated for UI; full scan saved on server]`;
    }
  }

  return {
    ...p,
    extractedText: null,
    attachments: (p.attachments ?? []).map(({ content: _c, ...rest }) => rest as Project['attachments'][0]),
    codeWorkspace: p.codeWorkspace
      ? (() => {
          const repoTree = p.codeWorkspace.repoTree;
          const treeCount = Array.isArray(repoTree) ? repoTree.length : 0;
          const REPO_TREE_CLIENT_MAX = 2500;
          const omitTree = treeCount > REPO_TREE_CLIENT_MAX;
          const { repoTree: _rt, ...cwRest } = p.codeWorkspace;
          return {
            ...cwRest,
            ...(omitTree
              ? { repoTreeFileCount: treeCount }
              : treeCount > 0
                ? { repoTree }
                : {}),
            ...(slimCodeContext ? { codeContext: slimCodeContext } : {}),
          };
        })()
      : p.codeWorkspace,
  };
}

/** `lazy` = tree only on repo-tree; blob backfill on code-scan. `full` = eager ingest all blobs. */
function repoIngestMode(): "lazy" | "full" {
  const mode = (process.env.REPO_INGEST_MODE || "lazy").trim().toLowerCase();
  return mode === "full" ? "full" : "lazy";
}

async function backfillRepoFilesToBlob(
  projectId: string,
  snapshotId: string,
  repos: ReturnType<typeof normalizeProjectRepos>,
  repoMeta: unknown[],
  paths: SelectedRepoFile[],
  defaultRepoId: string,
  emitProgress: (message: string, percent: number) => void,
): Promise<void> {
  await fetchAndWritePathsToBlob(
    projectId,
    snapshotId,
    repos,
    repoMeta,
    paths,
    defaultRepoId,
    emitProgress,
    { progressStart: 26, progressEnd: 34 },
  );
}

/** SSE pipeline results — avoid shipping huge repo trees / scan markdown over the wire. */
function slimProjectForPipelineResult(p: Project, step: string): Project {
  const base = toClientProject(p);
  if (!base.codeWorkspace) return base;

  if (step === "repo-tree") {
    const repoTree = base.codeWorkspace.repoTree;
    const treeCount = Array.isArray(repoTree) ? repoTree.length : 0;
    // Small trees ship inline; large multi-repo trees are loaded via GET /repo-tree.
    const REPO_TREE_SSE_MAX = 2500;
    if (treeCount > 0 && treeCount <= REPO_TREE_SSE_MAX) {
      return base;
    }
    const { repoTree: _repoTree, ...workspaceRest } = base.codeWorkspace;
    return {
      ...base,
      codeWorkspace: {
        ...workspaceRest,
        ...(treeCount > 0 ? { repoTreeFileCount: treeCount } : {}),
      },
    };
  }

  if (step === "code-scan") {
    const { repoTree: _repoTree, codeContext, ...workspaceRest } = base.codeWorkspace;
    let slimContext = codeContext;
    if (codeContext) {
      const { code_scan_md: _md, prior_art: _prior, scanned_files, ...ctxRest } = codeContext;
      slimContext = {
        ...ctxRest,
        code_scan_md: "[saved on server]",
        ...(Array.isArray(scanned_files) && scanned_files.length
          ? {
              scanned_files: scanned_files.map(({ content: _c, ...meta }) => meta),
            }
          : {}),
        ...(codeContext.prior_art_found?.length ? { prior_art_found: codeContext.prior_art_found } : {}),
      };
    }
    return {
      ...base,
      codeWorkspace: {
        ...workspaceRest,
        ...(slimContext ? { codeContext: slimContext } : {}),
      },
    };
  }

  return base;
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
  pipelineStatus: string,
  jiraSiteUrl?: string | null,
): Record<string, unknown> {
  const epicKeyMap: Record<string, string> = {};
  const storyJiraMap: Record<string, string> = {};

  for (const issue of result.createdIssues) {
    if (issue.status !== "created" || !issue.key) continue;
    const localId = (issue as { localId?: string }).localId || "";
    if (issue.type === "Epic" && localId) epicKeyMap[localId] = issue.key;
    if (issue.type === "Story" && localId) storyJiraMap[localId] = issue.key;
  }

  const projectUrl = result.projectUrl?.trim() || undefined;
  let resolvedSiteUrl = jiraSiteUrl?.trim().replace(/\/$/, "") || undefined;
  if (!resolvedSiteUrl && projectUrl) {
    try {
      resolvedSiteUrl = new URL(projectUrl).origin;
    } catch {
      /* ignore invalid projectUrl */
    }
  }

  const jiraPayload = {
    projectKey: result.projectKey,
    ...(projectUrl ? { projectUrl } : {}),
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
    jiraProjectKey: result.projectKey?.trim().toUpperCase() || undefined,
    jiraSiteUrl: resolvedSiteUrl,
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
function runWithSSE(
  res: any,
  task: (emitProgress: (message: string, percent: number) => void) => Promise<unknown>,
  step?: string,
): void {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();
  const hb = setInterval(() => res.write('data: {"type":"heartbeat"}\n\n'), 15_000);
  const emitProgress = (message: string, percent: number) => {
    try { res.write(`data: ${JSON.stringify({ type: "progress", message, percent })}\n\n`); } catch {}
  };
  task(emitProgress)
    .then((data) => {
      clearInterval(hb);
      try {
        const project = data as Project;
        const clientProject = step ? slimProjectForPipelineResult(project, step) : toClientProject(project);
        const payload = JSON.stringify({ type: "result", data: clientProject });
        res.write(`data: ${payload}\n\n`);
        res.end();
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Failed to serialize pipeline result";
        res.write(`data: ${JSON.stringify({ type: "error", message })}\n\n`);
        res.end();
      }
    })
    .catch((err: unknown) => {
      clearInterval(hb);
      const message = err instanceof Error ? err.message : "Pipeline step failed";
      console.error("[runWithSSE] pipeline error:", err);
      try {
        res.write(`data: ${JSON.stringify({ type: "error", message })}\n\n`);
        res.end();
      } catch {
        /* headers/body may already be closed */
      }
    });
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
  // Scope creep / wizard: new uploads exist only in the request body until PATCH persists metadata.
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
  let attachments: UploadAttachment[] = Array.isArray(project?.attachments) ? project.attachments : [];

  // Scope creep: extract and count words from new uploads only (baseline docs are reference-only).
  if (project?.isScopeCreepSession && project?.parentProjectId && storage instanceof DatabaseStorage) {
    const parentBaseline = await storage.getScopeCreepParentBaseline(project.parentProjectId);
    if (parentBaseline?.attachmentNames?.length) {
      const baselineNames = new Set(parentBaseline.attachmentNames);
      attachments = attachments.filter((a) => !baselineNames.has(a.name));
    }
  }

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

  const codeCtx = project?.codeWorkspace?.codeContext;
  if (codeCtx) {
    const codeBlock = buildCodeContextBlock(codeCtx);
    if (codeBlock) {
      sections.push(codeBlock);
    }
  }
  const finalContent = sections.join("\n\n");
  const extractedWordCount = extractResult.totalWordCount;
  const docWordCount = extractedWordCount; // Agent handles all types

  console.log(`[buildAnalyzeInput] description.length=${(project?.description || "").length} (capped to ${safeDescription.length}), combinedText.length=${extractResult.combinedText.length}, final content.length=${finalContent.length}`);

  return { content: finalContent, docWordCount, extractedWordCount, extractionWarnings, pdfEmbeddedImages: extractResult.pdfEmbeddedImages || [] };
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
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, service: "ba-ui" });
  });

  app.get("/api/repo/branches", requireAuth, async (req, res) => {
    const repoUrl = String(req.query.repoUrl || "").trim();
    if (!repoUrl) {
      return res.status(400).json({ message: "repoUrl query parameter is required" });
    }
    try {
      const result = await runCodeReaderBranches(repoUrl);
      if (!result.ok) {
        return res.status(502).json({ message: result.error || "Failed to list repository branches" });
      }
      res.json({
        branches: result.branches ?? [],
        default_branch: result.default_branch ?? "",
      });
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Failed to list repository branches";
      res.status(502).json({ message });
    }
  });

  /** Dedicated router so `/api/dashboard/*` is not shadowed by SPA or other middleware. */
  const dashboardRouter = express.Router();
  dashboardRouter.get("/metrics", requireAuth, async (req, res) => {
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
      const access = await executionAccessFor(req);
      const payload = await computeDashboardMetrics({
        domains,
        platforms,
        projectIds,
        preset,
        ownerUserId: access.canReadAny ? undefined : getAuthUserId(req),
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
  app.use("/api/auth/jira", createJiraOAuthRouter());
  app.use("/api/jira", createJiraSyncRouter());

  app.get("/api/executions/access", requireAuth, async (req, res) => {
    const access = await executionAccessFor(req);
    res.json({
      scope: access.scope,
      canReadAny: access.canReadAny,
      canMutateAny: access.canMutateAny,
      role: access.role,
    });
  });

  // ── Settings routes (user settings, jira auth settings) ───────────────────
  app.use("/api/settings", createSettingsRouter());

  app.post("/api/projects", requireAuth, async (req, res) => {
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
      const project = await storage.createProject(parsed.data, getAuthUserId(req));
      res.status(201).json(toClientProject(project));
    } catch (e) {
      respondStorageError(res, e, "POST /api/projects");
    }
  });

  // Demo Projects API - fetch isolated demo projects from demo_projects table
  app.get("/api/demo-projects", requireAuth, async (req, res) => {
    try {
      const { eq, desc, and, gt, sql: dSql } = await import("drizzle-orm");
      const { demoProjects, demoProjectSessions } = await import("@shared/schema");
      const userId = getAuthUserId(req);
      
      if (!db) {
        return res.status(500).json({ message: "Database not available" });
      }
      
      // Fetch active demo projects
      const rows = await db
        .select()
        .from(demoProjects)
        .where(eq(demoProjects.isActive, 1))
        .orderBy(desc(demoProjects.demoOrder))
        .limit(3);
      
      // For each demo project, get or create a session for the current user
      const projects = await Promise.all(rows.map(async (row) => {
        if (!db) return null;
        
        // Clean up expired sessions first
        await db
          .update(demoProjectSessions)
          .set({ isActive: 0 })
          .where(
            and(
              eq(demoProjectSessions.demoProjectId, row.demoProjectId),
              eq(demoProjectSessions.userId, userId),
              gt(dSql`NOW()`, demoProjectSessions.expiresAt)
            )
          );

        // Check for existing active session
        let session = await db
          .select()
          .from(demoProjectSessions)
          .where(
            and(
              eq(demoProjectSessions.demoProjectId, row.demoProjectId),
              eq(demoProjectSessions.userId, userId),
              eq(demoProjectSessions.isActive, 1)
            )
          )
          .limit(1)
          .then(rows => rows[0]);

        // Create new session if none exists or expired
        if (!session) {
          const userEmail = (req as any).user?.email || null;
          const newSession = await db
            .insert(demoProjectSessions)
            .values({
              demoProjectId: row.demoProjectId,
              userId,
              userEmail,
              currentStep: null,  // Let project's natural state determine step
              highestCompletedStep: null,  // Let project's natural state determine completion
              sessionData: null,
              lastAccessedAt: dSql`NOW()`,
              createdAt: dSql`NOW()`,
              expiresAt: dSql`NOW() + INTERVAL '24 hours'`,
              isActive: 1,
            })
            .returning()
            .then(rows => rows[0]);
          session = newSession;
        }

        return {
          id: row.originalProjectId || row.demoProjectId,
          name: row.demoProjectName,
          domain: row.demoProjectDomain,
          platform: row.demoProjectPlatform,
          description: row.demoProjectDescription,
          createdBy: row.demoProjectCreatedBy ?? undefined,
          createdAt: row.demoProjectCreatedAt ?? undefined,
          projectStatus: row.demoProjectStatus ?? "Completed",
          projectPublished: row.demoProjectPublished ?? undefined,
          pipelineStatus: row.demoPipelineStatus ?? "jira_synced",
          jiraProjectKey: row.demoJiraProjectKey ?? undefined,
          jiraSiteUrl: row.demoJiraSiteUrl ?? undefined,
          isDemo: true,
          demoSessionId: session.sessionId,
          // Don't override step info - let project's natural state show
        };
      }));
      
      res.json(projects.filter(p => p !== null));
    } catch (e) {
      console.error("Failed to fetch demo projects:", e);
      res.status(500).json({ message: "Failed to fetch demo projects" });
    }
  });

  // Update demo project session (step progress, last accessed)
  app.patch("/api/demo-sessions/:sessionId", requireAuth, async (req, res) => {
    try {
      const { eq, and, sql: dSql } = await import("drizzle-orm");
      const { demoProjectSessions } = await import("@shared/schema");
      const userId = getAuthUserId(req);
      const sessionId = String(req.params.sessionId);
      
      if (!db) {
        return res.status(500).json({ message: "Database not available" });
      }

      const { currentStep, highestCompletedStep, sessionData } = req.body;

      const updated = await db
        .update(demoProjectSessions)
        .set({
          ...(typeof currentStep === 'number' && { currentStep }),
          ...(typeof highestCompletedStep === 'number' && { highestCompletedStep }),
          ...(sessionData !== undefined && { sessionData }),
          lastAccessedAt: dSql`NOW()`,
        })
        .where(
          and(
            eq(demoProjectSessions.sessionId, sessionId),
            eq(demoProjectSessions.userId, userId),
            eq(demoProjectSessions.isActive, 1)
          )
        )
        .returning();

      if (!updated.length) {
        return res.status(404).json({ message: "Demo session not found or expired" });
      }

      res.json({ success: true, session: updated[0] });
    } catch (e) {
      console.error("Failed to update demo session:", e);
      res.status(500).json({ message: "Failed to update demo session" });
    }
  });

  app.get("/api/projects", requireAuth, async (req, res) => {
    try {
      const jiraProjectKey =
        typeof req.query.jiraProjectKey === "string" ? req.query.jiraProjectKey.trim() : undefined;
      const jiraSiteUrl =
        typeof req.query.jiraSiteUrl === "string" ? req.query.jiraSiteUrl.trim() : undefined;
      const access = await executionAccessFor(req);
      const projects = await storage.listProjects(
        access.listOwnerFilter,
        jiraProjectKey || undefined,
        jiraSiteUrl || undefined,
      );
      res.json(projects);
    } catch (e) {
      respondStorageError(res, e, "GET /api/projects");
    }
  });

  app.get("/api/projects/:id", requireAuth, async (req, res) => {
    try {
      const project = await loadProjectForRead(req, String(req.params.id));
      if (!project) return res.status(404).json({ message: "Project not found" });
      res.json(toClientProject(project));
    } catch (e) {
      respondStorageError(res, e, "GET /api/projects/:id");
    }
  });

  /** Full repo file tree for Step 2 browser (omitted from slim project payloads when large). */
  app.get("/api/projects/:id/repo-tree", requireAuth, async (req, res) => {
    try {
      const project = await loadProjectForRead(req, String(req.params.id));
      if (!project) return res.status(404).json({ message: "Project not found" });
      const cw = project.codeWorkspace;
      res.json({
        repoTree: cw?.repoTree ?? [],
        repoMeta: cw?.repoMeta ?? [],
        repoSnapshotId: cw?.repoSnapshotId ?? null,
        repoTreeFileCount: Array.isArray(cw?.repoTree) ? cw!.repoTree!.length : 0,
      });
    } catch (e) {
      respondStorageError(res, e, "GET /api/projects/:id/repo-tree");
    }
  });

  // Lightweight scope-creep baseline for wizard UI (new vs existing badges)
  app.get("/api/projects/:id/scope-creep-context", async (req, res) => {
    try {
      if (!(storage instanceof DatabaseStorage)) {
        return res.json({ isScopeCreep: false });
      }
      const ctx = await storage.getProjectScopeCreepWorkflowContext(req.params.id);
      if (!ctx) {
        return res.json({ isScopeCreep: false });
      }
      res.json({
        isScopeCreep: true,
        sessionId: ctx.sessionId,
        originalProjectId: ctx.originalProjectId,
        originalProjectName: ctx.originalProjectName,
        incrementalExtractedText: ctx.incrementalExtractedText,
        baseline: ctx.baseline,
      });
    } catch (error: any) {
      console.error("Error loading project scope-creep context:", error);
      res.status(500).json({ error: "Failed to load scope creep context", details: error.message });
    }
  });

  app.patch("/api/projects/:id", requireAuth, async (req, res) => {
    try {
      const projectId = String(req.params.id);
      const existing = await loadProjectForMutate(req, projectId, res);
      if (!existing) return;

      const body =
        req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
      const project = await storage.updateProject(
        projectId,
        req.body,
        manualEditHistoryOptions(body, req.baUser?.email),
        mutateWriteOwnerId(req),
      );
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
              projectId: String(req.params.id),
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

  app.delete("/api/projects/:id", requireAuth, async (req, res) => {
    try {
      const projectId = String(req.params.id);
      const existing = await loadProjectForMutate(req, projectId, res);
      if (!existing) return;

      const deleted = await storage.deleteProject(projectId, mutateWriteOwnerId(req));
      if (!deleted) return res.status(404).json({ message: "Project not found" });
      res.status(204).send();
    } catch (e) {
      respondStorageError(res, e, "DELETE /api/projects/:id");
    }
  });

  app.post("/api/projects/:id/pipeline/:step", requireAuth, async (req, res) => {
    const projectId = String(req.params.id);
    const project = await loadProjectForMutate(req, projectId, res);
    if (!project) return;

    const step = String(req.params.step);
    const config = (project as any).config || { grounded: true, feStoriesOnly: false, autoGenerateAssets: true };
    const pipelineCreatedBy = sanitizeCreatedBy(req.body);
    console.log(
      `[pipeline] start project=${project.id} step=${step} ingest=${repoIngestMode()}`,
    );

    const executeStep = async (emitProgress: (message: string, percent: number) => void): Promise<unknown> => {
      let updates: Record<string, any> = {};
      switch (step) {
        case "repo-tree": {
          if (!config.codeAwareWorkflow) {
            throw new Error("repo-tree is only available when codeAwareWorkflow is enabled");
          }
          const repos = normalizeProjectRepos(config);
          if (!repos.length) {
            throw new Error("At least one repository link is required for code-aware workflow");
          }

          const existingWorkspace = project.codeWorkspace ?? undefined;
          if (existingWorkspace?.repoTree?.length && existingWorkspace?.repoSnapshotId) {
            emitProgress("Using cached repository tree and snapshot.", 90);
            updates = { codeWorkspace: existingWorkspace };
            break;
          }

          const repoInputs = repos.map((r) => ({
            id: r.id,
            url: r.url,
            branch: resolveRepoBranch(r.url, r.branch),
            label: r.label,
          }));

          let treeResult: Awaited<ReturnType<typeof runCodeReaderTree>>;
          try {
            emitProgress(
              `Fetching file trees for ${repos.length} repositor${repos.length === 1 ? "y" : "ies"}...`,
              20,
            );
            treeResult = await runCodeReaderTree({ repos: repoInputs });
          } catch (fetchErr) {
            const recovered = await recoverRepoWorkspaceFromSnapshot(
              project.id,
              repos,
              existingWorkspace,
            );
            if (recovered) {
              emitProgress(
                "Bitbucket rate-limited — using locally cached repository snapshot.",
                90,
              );
              updates = { codeWorkspace: recovered };
              break;
            }
            throw fetchErr;
          }

          const treeErrors = Array.isArray((treeResult as { errors?: string[] }).errors)
            ? ((treeResult as { errors?: string[] }).errors as string[])
            : [];
          if (!treeResult.tree?.length) {
            const recovered = await recoverRepoWorkspaceFromSnapshot(
              project.id,
              repos,
              existingWorkspace,
            );
            if (recovered) {
              emitProgress(
                "Repository fetch failed — using locally cached snapshot instead.",
                90,
              );
              updates = { codeWorkspace: recovered };
              break;
            }
            throw new Error(
              treeErrors.join("; ") || treeResult.error || "Could not fetch repository file tree",
            );
          }

          const repoMeta =
            treeResult.code_scan_repos ?? (treeResult.code_scan_repo ? [treeResult.code_scan_repo] : []);
          const snapshotId =
            existingWorkspace?.repoSnapshotId?.trim() || newRepoSnapshotId(project.id);

          if (repoIngestMode() === "full") {
            emitProgress("Caching repository file contents to snapshot storage...", 25);
            await ingestRepoTreeToBlob(
              project.id,
              treeResult.tree ?? [],
              repos,
              repoMeta,
              emitProgress,
              snapshotId,
            );
          } else {
            emitProgress(
              `Repository trees loaded (${treeResult.tree?.length ?? 0} paths). File contents cache when you scan.`,
              90,
            );
          }

          const workspace: CodeWorkspace = {
            ...(existingWorkspace ?? {}),
            repoTree: treeResult.tree ?? [],
            repoMeta,
            repoSnapshotId: snapshotId,
            ...(treeErrors.length ? { repoTreeErrors: treeErrors } : { repoTreeErrors: null }),
          };
          const primary = repos[0];
          const resolvedBranch =
            treeResult.code_scan_repos?.[0]?.branch ||
            treeResult.code_scan_repo?.branch ||
            resolveRepoBranch(primary.url, primary.branch);
          updates = {
            codeWorkspace: workspace,
            ...(resolvedBranch
              ? {
                  config: {
                    ...config,
                    repoBranch: resolvedBranch,
                    repos: repos.map((r, i) => ({
                      ...r,
                      branch:
                        treeResult.code_scan_repos?.[i]?.branch ||
                        resolveRepoBranch(r.url, r.branch) ||
                        r.branch,
                    })),
                  },
                }
              : {}),
          };
          break;
        }

        case "code-scan": {
          if (!config.codeAwareWorkflow) {
            throw new Error("code-scan is only available when codeAwareWorkflow is enabled");
          }
          const repos = normalizeProjectRepos(config);
          if (!repos.length) {
            throw new Error("At least one repository link is required for code-aware workflow");
          }
          const defaultRepoId = repos[0]?.id || "r1";
          const selectedRaw = req.body?.selected_files ?? req.body?.selectedRepoFiles;
          const parseSelected = (raw: unknown): SelectedRepoFile[] => {
            if (!Array.isArray(raw)) return [];
            const out: SelectedRepoFile[] = [];
            const seen = new Set<string>();
            for (const item of raw) {
              if (typeof item === "string" && item.trim()) {
                const path = item.trim();
                const key = `${defaultRepoId}::${path}`;
                if (seen.has(key)) continue;
                seen.add(key);
                out.push({ repoId: defaultRepoId, path });
              } else if (item && typeof item === "object") {
                const repoId = String((item as { repoId?: string }).repoId || defaultRepoId).trim();
                const path = String((item as { path?: string }).path || "").trim();
                if (!repoId || !path) continue;
                const key = `${repoId}::${path}`;
                if (seen.has(key)) continue;
                seen.add(key);
                out.push({ repoId, path });
              }
            }
            return out;
          };
          const selectedFiles =
            parseSelected(selectedRaw).length > 0
              ? parseSelected(selectedRaw)
              : parseSelected(project.codeWorkspace?.selectedRepoFiles);
          if (!selectedFiles.length) {
            throw new Error("Select at least one repository file to scan");
          }
          const snapshotId = project.codeWorkspace?.repoSnapshotId?.trim();
          if (!snapshotId) {
            throw new Error(
              "Repository trees are not loaded. Complete Step 1 or re-run repository tree fetch.",
            );
          }
          const repoTree = project.codeWorkspace?.repoTree ?? [];
          const repoMetaForScan = project.codeWorkspace?.repoMeta ?? [];

          const priorArtPaths = discoverPriorArtPaths(repoTree).map(({ repoId, path }) => ({
            repoId,
            path,
          }));
          const pathsToCheck: SelectedRepoFile[] = [...selectedFiles];
          const checkKeys = new Set(pathsToCheck.map((r) => `${r.repoId}::${r.path}`));
          for (const ref of priorArtPaths) {
            const key = `${ref.repoId}::${ref.path}`;
            if (!checkKeys.has(key)) {
              checkKeys.add(key);
              pathsToCheck.push(ref);
            }
          }

          emitProgress(`Checking ${selectedFiles.length} selected file(s) in snapshot...`, 25);
          const missingInBlob: SelectedRepoFile[] = [];
          for (const ref of pathsToCheck) {
            const cached = await readRepoFileContent(
              project.id,
              snapshotId,
              ref.repoId,
              ref.path,
            );
            if (!cached?.trim()) missingInBlob.push(ref);
          }

          if (missingInBlob.length > 0) {
            await backfillRepoFilesToBlob(
              project.id,
              snapshotId,
              repos,
              repoMetaForScan,
              missingInBlob,
              defaultRepoId,
              emitProgress,
            );
          }

          let priorArtFromBlob: Awaited<ReturnType<typeof loadPriorArtFromSnapshot>> | undefined;
          if (repoTree.length > 0) {
            priorArtFromBlob = await loadPriorArtFromSnapshot(project.id, snapshotId, repoTree);
          }
          const repoTreesById: Record<string, Array<{ path: string; type: string }>> = {};
          for (const entry of repoTree) {
            const rid = entry.repoId || repos[0]?.id || "r1";
            (repoTreesById[rid] ??= []).push({ path: entry.path, type: entry.type });
          }

          emitProgress(
            `Scanning ${selectedFiles.length} selected file(s) from blob (${repos.length} repo(s))...`,
            35,
          );

          const prefetchedFromBlob = await readPrefetchedFilesFromSnapshot(
            project.id,
            snapshotId,
            selectedFiles,
          );
          if (!prefetchedFromBlob.length) {
            throw new Error(
              "No file contents found in snapshot after caching. Check REPO_SNAPSHOT_AZURE_CONTAINER_SAS_URL and retry.",
            );
          }

          const scanResult = await runCodeReaderScan({
            mode: "codebase",
            content_source: "blob",
            project_id: project.id,
            snapshot_id: snapshotId,
            repos: repos.map((r) => ({
              id: r.id,
              url: r.url,
              branch: resolveRepoBranch(r.url, r.branch),
              label: r.label,
            })),
            repo_url: repos[0]?.url,
            branch: resolveRepoBranch(repos[0]?.url || "", repos[0]?.branch),
            feature_brief: project.description,
            feature_name: project.name,
            selected_files: selectedFiles,
            target_layer: "frontend",
            repo_trees: repoTreesById,
            code_scan_repos: repoMetaForScan as Array<Record<string, unknown>>,
            prior_art: priorArtFromBlob,
            prefetched_files: prefetchedFromBlob,
          });
          const codeContext: CodeContext = {
            code_scan_md: String(scanResult.code_scan_md || ""),
            code_scan_inventory: (scanResult.code_scan_inventory as Record<string, string[]>) || undefined,
            code_scan_repo: (scanResult.code_scan_repo as CodeContext["code_scan_repo"]) ?? null,
            code_scan_repos: Array.isArray(scanResult.code_scan_repos)
              ? (scanResult.code_scan_repos as CodeContext["code_scan_repos"])
              : undefined,
            selected_files: selectedFiles,
            // Keep metadata only — full file bodies live in blob snapshot; including
            // content for 100+ files blows up DB + SSE JSON and crashes the client parser.
            scanned_files: Array.isArray(scanResult.scanned_files)
              ? (scanResult.scanned_files as Array<Record<string, unknown>>).map((f) => ({
                  repoId: f.repoId as string | undefined,
                  path: String(f.path || ""),
                  language: String(f.language || "text"),
                  bytes: typeof f.bytes === "number" ? f.bytes : undefined,
                  truncated: Boolean(f.truncated),
                }))
              : undefined,
            prior_art: truncatePriorArtForStorage(
              scanResult.prior_art as CodeContext["prior_art"],
            ),
            prior_art_found: Array.isArray(scanResult.prior_art_found)
              ? (scanResult.prior_art_found as string[])
              : undefined,
            scan_notes: Array.isArray(scanResult.scan_notes)
              ? (scanResult.scan_notes as string[])
              : undefined,
            scanned_at: new Date().toISOString(),
          };
          const workspace: CodeWorkspace = sanitizeForPostgresJson({
            ...(project.codeWorkspace ?? {}),
            selectedRepoFiles: selectedFiles,
            codeContext,
          });
          updates = { codeWorkspace: workspace };
          break;
        }

        case "analyze-prd": {
          // Mark as in-progress immediately so if client navigates away and returns,
          // Step2 doesn't re-trigger a duplicate run while the server is still working.
          if (storage instanceof DatabaseStorage) {
            await storage.patchProjectPipelineStatus(project.id, "analyzing");
          } else {
            await storage.updateProject(project.id, { pipelineStatus: "analyzing" }, undefined, mutateWriteOwnerId(req));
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
          const structuringInput = project.isScopeCreepSession
            ? buildScopeCreepStructuringInput(project.prdSections || [], analyzeInput)
            : analyzeInput;
          const result = await runAnalyzePrd(
            structuringInput,
            { name: project.name, domain: project.domain || "", platform: project.platform || "" },
            { ...config, skipQuality: true },
            emitProgress
          );
          const entitiesFound = extractedWordCount;
          let prdSections = project.isScopeCreepSession
            ? mergeScopeCreepPrdSections(project.prdSections || [], result.prdSections)
            : result.prdSections;

          emitProgress("Generating HLD from PRD...", 62);
          const hldResult = await runGenerateHld(
            prdSections,
            analyzeInput,
            { name: project.name, domain: project.domain || "", platform: project.platform || "" },
            config,
            emitProgress,
          );
          let hldSections = hldResult.hldSections;
          if (config.codeAwareWorkflow && project.codeWorkspace?.codeContext) {
            hldSections = injectCodeContextHldSection(hldSections, project.codeWorkspace.codeContext);
          }

          emitProgress("Running unified quality analysis (PRD + HLD)...", 68);
          const qualityData = await runUnifiedQuality(prdSections, hldSections, {
            domain: project.domain || "",
            sourceText: analyzeInput,
          });

          const incrementalExtractedText =
            project.isScopeCreepSession && project.extractedText?.trim()
              ? `${project.extractedText.trim()}\n\n${analyzeInput}`.trim()
              : analyzeInput;
          updates = {
            prdSections,
            hldSections,
            ingestionStats: { ...result.ingestionStats, entitiesFound, extractionWarnings },
            qualityData,
            extractedText: incrementalExtractedText,
            pdfEmbeddedImages: pdfEmbeddedImages,
            currentStep: 3,
            pipelineStatus: "prd_analyzed",
            ...(pipelineCreatedBy ? { createdBy: pipelineCreatedBy } : {}),
          };
          emitProgress("Saving PRD and running optional follow-up steps...", 75);
          if (config.generateUiPrompt && prdSections) {
            // Step 1: Generate s15 FIRST so design tokens are available
            try {
              const directScreenshots: string[] = (Array.isArray(projectForAnalyze.attachments) ? projectForAnalyze.attachments : [])
                .filter((a: any) => a.type === 'screenshot' && a.content)
                .map((a: any) => a.content as string);
              const screenshotDataUrls: string[] = [...directScreenshots, ...pdfEmbeddedImages];
              if (pdfEmbeddedImages.length > 0) {
                console.log(`[s15] Including ${pdfEmbeddedImages.length} embedded image(s) extracted from PDF/DOCX alongside ${directScreenshots.length} direct screenshot(s)`);
              }
              const s15Res = await runRefineSectionWithPrompt(
                updates.prdSections as PrdSection[],
                's15',
                'Generate the UI Design Foundation for this project. Extract branding, colors, typography, design system, and target devices from the source documents. Where information is not explicitly stated, infer domain-appropriate defaults (e.g. for Travel: blues/greens, sans-serif, light mode; for FinTech: navy/gold, Inter, dark mode). Never leave a field blank.',
                project.domain || '',
                analyzeInput,
                screenshotDataUrls,
                updates.hldSections as PrdSection[],
              );
              updates.prdSections = project.isScopeCreepSession
                ? mergeScopeCreepPrdSections(updates.prdSections as PrdSection[], s15Res.prdSections)
                : s15Res.prdSections;
              updates.hldSections = s15Res.hldSections;
              updates.qualityData = s15Res.qualityData;
            } catch (e) {
              console.warn('[s15] Auto-generation skipped:', e);
              updates.prdSections = prdSections;
            }
            // Step 2: Build uiPrompt with s15 now populated — hex codes will be present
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
              hldSections: updates.hldSections as PrdSection[],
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
          const baselineEpics = project.epics || [];
          let prdSectionsForDecompose = project.prdSections || [];
          let usedDeltaDecompose = false;

          if (project.isScopeCreepSession && storage instanceof DatabaseStorage && project.parentProjectId) {
            const parentBaseline = await storage.getScopeCreepParentBaseline(project.parentProjectId);
            if (parentBaseline) {
              const incrementalExtractedText = computeScopeCreepIncrementalExtractedText(
                project.extractedText,
                parentBaseline.extractedText,
              );
              const deltaSections = buildScopeCreepDecomposeSections(
                prdSectionsForDecompose,
                parentBaseline.prdSections,
                incrementalExtractedText,
              );
              if (deltaSections.length) {
                prdSectionsForDecompose = deltaSections;
                usedDeltaDecompose = true;
                console.log(
                  `[scope-creep/decompose] delta sections=${deltaSections.length} project=${project.id}`,
                );
              } else {
                console.warn(
                  `[scope-creep/decompose] no PRD delta detected — project=${project.id}`,
                );
              }
            }
          }

          const scopeCreepDecompose =
            project.isScopeCreepSession && baselineEpics.length
              ? {
                  mode: "incremental" as const,
                  existingEpics: baselineEpics.map((epic) => ({
                    id: epic.id,
                    name: epic.name,
                    features: epic.features ?? [],
                    epic_definition: epic.epic_definition ?? "",
                  })),
                }
              : undefined;

          const result = await runDecompose(
            prdSectionsForDecompose,
            project.domain || "",
            config,
            scopeCreepDecompose,
          );
          const epics = project.isScopeCreepSession
            ? mergeScopeCreepEpics(baselineEpics, result.epics, {
                ignoreGeneratedIds: usedDeltaDecompose || Boolean(scopeCreepDecompose),
              })
            : result.epics;
          if (project.isScopeCreepSession) {
            const newEpicCount = epics.filter(
              (epic) => !baselineEpics.some((base) => base.id === epic.id),
            ).length;
            console.log(
              `[scope-creep/decompose] baseline=${baselineEpics.length} merged=${epics.length} new=${newEpicCount} project=${project.id}`,
            );
          }
          updates = {
            epics,
            capabilities: result.capabilities,
            currentStep: 4,
            pipelineStatus: "decomposed",
          };
          break;
        }

        case "stories": {
          emitProgress("Generating user stories...", 20);
          const allEpics = project.epics || [];
          let baselineEpicIds = new Set<string>();
          let parentEpicsById = new Map<string, Epic>();
          if (project.isScopeCreepSession && project.parentProjectId) {
            const parentProject = await storage.getProject(project.parentProjectId);
            for (const epic of parentProject?.epics ?? []) {
              parentEpicsById.set(epic.id, epic);
            }
            if (storage instanceof DatabaseStorage) {
              const parentBaseline = await storage.getScopeCreepParentBaseline(project.parentProjectId);
              if (parentBaseline) {
                baselineEpicIds = new Set(parentBaseline.epicIds);
              }
            }
          }
          const epicsForStories = project.isScopeCreepSession
            ? epicsNeedingScopeCreepStories(allEpics, baselineEpicIds, parentEpicsById)
            : allEpics;
          const baselineStories = project.stories || [];
          if (project.isScopeCreepSession && epicsForStories.length === 0) {
            updates = {
              stories: baselineStories,
              usGovernance: project.usGovernance ?? null,
              currentStep: 5,
              pipelineStatus: "stories_generated",
            };
            break;
          }
          const result = await runStories(
            epicsForStories,
            config,
            project.prdSections || null,
          );
          const ug = result.usGovernance;
          const stories = project.isScopeCreepSession
            ? mergeScopeCreepStories(baselineStories, result.stories)
            : result.stories;
          updates = {
            stories,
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
      const ownerUserId = mutateWriteOwnerId(req);
      if (
        (step === "repo-tree" || step === "code-scan") &&
        storage instanceof DatabaseStorage
      ) {
        await storage.patchCodeWorkspace(project.id, {
          codeWorkspace: updates.codeWorkspace
            ? sanitizeForPostgresJson(updates.codeWorkspace as CodeWorkspace)
            : undefined,
          config: updates.config as Project["config"] | undefined,
        });
        // Avoid full getProject() here — it reloads PRD/epics/stories and can take 10–30s
        // or time out on Azure Postgres after a long code-scan.
        return {
          ...project,
          ...(updates.config ? { config: updates.config as Project["config"] } : {}),
          ...(updates.codeWorkspace ? { codeWorkspace: updates.codeWorkspace as CodeWorkspace } : {}),
        } satisfies Project;
      }
      return storage.updateProject(project.id, updates, undefined, ownerUserId);
    };

    const executeStepObserved = (emitProgress: (message: string, percent: number) => void) =>
      withAgentObservationContextAsync(project.id, () => executeStep(emitProgress));

    // Slow steps use SSE heartbeat to prevent Azure 240s idle timeout
    const SSE_STEPS = new Set(["repo-tree", "analyze-prd", "decompose", "stories", "code-scan"]);
    if (SSE_STEPS.has(step)) {
      runWithSSE(res, executeStepObserved, step);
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

  app.post("/api/projects/:id/refine-quality", requireAuth, async (req, res) => {
    const project = await loadProjectForMutate(req, String(req.params.id), res);
    if (!project) return;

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
        runRefineQuality(
          project.prdSections || [],
          clarification || "",
          project.domain || "",
          (project as any).extractedText || "",
          previousScore,
          clarificationRound,
          autoGenerateAssets,
          pendingClarifications,
          project.hldSections || [],
        )
      );

      const updatePayload: any = {
        qualityData: { ...result.qualityData, clarificationRound },
        ...(refinedBy ? { createdBy: refinedBy } : {}),
      };

      if (clarification && (clarification.includes("Answer:") || clarification.includes("USER ACCEPTED SUGGESTIONS"))) {
        updatePayload.prdSections = result.prdSections;
        updatePayload.hldSections = result.hldSections;
      }
      const updated = await storage.updateProject(project.id, updatePayload, prdAiEditHistoryOptions(), mutateWriteOwnerId(req));
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ message: `Refine error: ${err.message}` });
    }
  });

  app.post("/api/projects/:id/regenerate-prd", requireAuth, async (req, res) => {
    const project = await loadProjectForMutate(req, String(req.params.id), res);
    if (!project) return;

    try {
      const { requirements, documentType } = req.body;
      const docType: "prd" | "hld" = documentType === "hld" ? "hld" : "prd";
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
          const result = await runRegenerateDocument(
            docType,
            project.prdSections || [],
            project.hldSections || [],
            requirements,
            projectContext,
            (project as any).extractedText || "",
          );
          let hldSections = result.hldSections;
          if (docType === "hld" && project.config?.codeAwareWorkflow && project.codeWorkspace?.codeContext) {
            hldSections = injectCodeContextHldSection(hldSections, project.codeWorkspace.codeContext);
          }
          const payload: Partial<Project> = {
            prdSections: result.prdSections,
            hldSections,
            qualityData: result.qualityData,
            ...(regeneratedBy ? { createdBy: regeneratedBy } : {}),
          };
          if (docType === "prd") {
            payload.epics = [];
            payload.stories = [];
            payload.usGovernance = null;
          }
          return storage.updateProject(project.id, payload, prdAiEditHistoryOptions(), mutateWriteOwnerId(req));
        });
      });
    } catch (err: any) {
      res.status(500).json({ message: `Regenerate error: ${err.message}` });
    }
  });

  app.post("/api/projects/:id/refine-section", requireAuth, async (req, res) => {
    const project = await loadProjectForMutate(req, String(req.params.id), res);
    if (!project) return;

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
          screenshotUrls,
          project.hldSections || [],
        )
      );
      const updated = await storage.updateProject(project.id, {
        prdSections: result.prdSections,
        hldSections: result.hldSections,
        ...({ qualityData: result.qualityData } as any),
        ...(sectionBy ? { createdBy: sectionBy } : {}),
      }, prdAiEditHistoryOptions(), mutateWriteOwnerId(req));
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ message: `Section refinement error: ${err.message}` });
    }
  });

  app.post("/api/projects/:id/generate-feature-title", requireAuth, async (req, res) => {
    const project = await loadProjectForMutate(req, String(req.params.id), res);
    if (!project) return;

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

  app.post("/api/projects/:id/refine-epic", requireAuth, async (req, res) => {
    const project = await loadProjectForMutate(req, String(req.params.id), res);
    if (!project) return;

    try {
      const { epicId, prompt } = req.body;
      if (!epicId || !prompt) {
        return res.status(400).json({ message: "epicId and prompt are required" });
      }
      const result = await withAgentObservationContextAsync(project.id, () =>
        runRefineEpic(project.epics || [], epicId, prompt)
      );
      const updated = await storage.updateProject(project.id, { epics: result.epics }, epicAiEditHistoryOptions(), mutateWriteOwnerId(req));
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ message: `Epic refinement error: ${err.message}` });
    }
  });

  app.post("/api/projects/:id/refine-story", requireAuth, async (req, res) => {
    const project = await loadProjectForMutate(req, String(req.params.id), res);
    if (!project) return;

    try {
      const { storyId, prompt } = req.body;
      if (!storyId || !prompt) {
        return res.status(400).json({ message: "storyId and prompt are required" });
      }
      const result = await withAgentObservationContextAsync(project.id, () =>
        runRefineStory(project.stories || [], storyId, prompt)
      );
      const updated = await storage.updateProject(project.id, { stories: result.stories }, usAiEditHistoryOptions(), mutateWriteOwnerId(req));
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ message: `Story refinement error: ${err.message}` });
    }
  });


  // ─── Real Jira Push ────────────────────────────────────────
  app.post("/api/projects/:id/jira-push", requireAuth, async (req, res) => {
    const project = await loadProjectForMutate(req, String(req.params.id), res);
    if (!project) return;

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

      if (!resolvedJiraProjectKey) {
        return res.status(400).json({
          message:
            "Jira project key is missing. Select a Jira project in Step 1 or set jiraProjectKey on the project.",
        });
      }

      // Build smart-retry maps from any previous push stored in jiraIdMaps.
      // Items whose localId appears here are skipped in the agent (no duplicate API call).
      let existingMaps = (project as any).jiraIdMaps || {};
      let previouslyPushedEpics: Record<string, string> = existingMaps.epics || {};
      let previouslyPushedStories: Record<string, string> = existingMaps.stories || {};
      let previouslyPushedTestCases: Record<string, string> = existingMaps.testCases || {};

      let epicsToPush = project.epics || [];
      let storiesToPush = project.stories || [];

      // Scope creep: push only new epics/stories; reuse parent Jira maps to skip existing.
      if (project.isScopeCreepSession && project.parentProjectId) {
        const originalProject = await storage.getProject(project.parentProjectId);
        if (originalProject) {
          const existingStoryIds = new Set((originalProject.stories || []).map((s) => s.id));
          const existingEpicIds = new Set((originalProject.epics || []).map((e) => e.id));
          storiesToPush = (project.stories || []).filter((s) => !existingStoryIds.has(s.id));
          epicsToPush = (project.epics || []).filter((e) => !existingEpicIds.has(e.id));
          const parentMaps = (originalProject.jiraIdMaps ?? {}) as JiraIdMaps;
          previouslyPushedEpics = parentMaps.epics || {};
          previouslyPushedStories = parentMaps.stories || {};
          previouslyPushedTestCases = (parentMaps as { testCases?: Record<string, string> }).testCases || {};
        }
      }

      const result = await (async () => {
        const userId = getAuthUserId(req);
        const hasUserJiraAuth = Boolean(accessTokenFromRequest(req) || userId);
        if (hasUserJiraAuth) {
          const auth = await resolveJiraAuthForRequest(req, userId, {
            preferredSiteUrl: resolvedJiraSiteUrl,
          });
          return pushToJiraWithAuth(auth, {
            projectKey: resolvedJiraProjectKey,
            preferredSiteUrl: resolvedJiraSiteUrl,
            epics: epicsToPush,
            stories: storiesToPush,
            previouslyPushedEpics,
            previouslyPushedStories,
          });
        }
        return pushToJira(
          project.name,
          project.description || "",
          epicsToPush,
          storiesToPush,
          resolvedJiraProjectKey,
          previouslyPushedEpics,
          previouslyPushedStories,
          previouslyPushedTestCases,
          resolvedJiraSiteUrl,
        );
      })();

      let pushSiteUrl: string | null = resolvedJiraSiteUrl ?? null;
      if (!pushSiteUrl && result.projectUrl?.trim()) {
        try {
          pushSiteUrl = new URL(result.projectUrl.trim()).origin;
        } catch {
          /* ignore invalid projectUrl */
        }
      }
      if (!pushSiteUrl) {
        try {
          const jiraAuth = await resolveJiraAuthForRequest(req, getAuthUserId(req));
          pushSiteUrl = jiraAuth.jiraBaseUrl;
        } catch {
          /* optional — still save push result */
        }
      }

      const updated = await storage.updateProject(
        project.id,
        {
          ...buildJiraPushProjectPatch(project, result, "jira_pushed", pushSiteUrl),
        } as any,
        undefined,
        mutateWriteOwnerId(req),
      );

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
  app.get("/api/projects/:id/download/excel", requireAuth, async (req, res) => {
    const project = await loadProjectForRead(req, String(req.params.id));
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
    return s
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/^```[\w]*\s*$/gm, "")
      .replace(/```$/gm, "")
      .trim();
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

  app.post("/api/projects/:id/download/prd", requireAuth, async (req, res) => {
    const project = await loadProjectForRead(req, String(req.params.id));
    if (!project) return res.status(404).json({ message: "Project not found" });

    try {
      const { format: rawFormat, diagrams, document: docType } = req.body as {
        format?: string;
        diagrams?: Record<string, { base64: string; width: number; height: number }>;
        document?: "prd" | "hld";
      };
      const format = rawFormat === "pdf" || rawFormat === "docx" || rawFormat === "md"
        ? rawFormat
        : "pdf";

      const isHld = docType === "hld";
      const sections: PrdSection[] = isHld
        ? orderSectionsForDisplay(project.hldSections || [], "hld")
        : orderPrdSectionsForDisplay(project.prdSections || []);
      const safeProjectName = project.name.replace(/[^a-zA-Z0-9._-]+/g, "_");
      const docLabel = isHld ? "HLD" : "PRD";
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
          `attachment; filename="${safeProjectName}_${docLabel}.pdf"`
        );

        const pdf = new PDFDocument({ size: "A4", margin: 48 });
        pdf.pipe(res);

        const ink = "#111111";
        pdf.fillColor(ink).strokeColor("#333333");
        pdf.fontSize(22).font("Helvetica-Bold").text(isHld ? "High-Level Design Document" : "Product Requirements Document");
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
            children: [new TextRun({ text: isHld ? "High-Level Design Document" : "Product Requirements Document", color: docxInk, bold: true })],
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
          `attachment; filename="${safeProjectName}_${docLabel}.docx"`
        );
        res.send(buffer);
        return;
      }

      let prdContent = `# ${isHld ? "High-Level Design Document" : "Product Requirements Document"}\n`;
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
  app.post("/api/projects/:id/generate-full-ui-prompt", requireAuth, async (req, res) => {
    const project = await loadProjectForMutate(req, String(req.params.id), res);
    if (!project) return;

    try {
      const uiPrompt = buildFullUiPrompt(project);
      const updated = await storage.updateProject(project.id, { uiPrompt }, { editSource: "ai" }, mutateWriteOwnerId(req));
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

  app.get("/api/projects/:id/download/ui-prompt", requireAuth, async (req, res) => {
    const project = await loadProjectForRead(req, String(req.params.id));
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

  // ─── Scope Creep Endpoints ─────────────────────────────────────────────────

  /**
   * Fetch mapped Jira issues using the signed-in user's OAuth (same as jira-push).
   * Agent fallback is allowed only for local dev (localhost Jira Sync agent).
   */
  async function fetchScopeCreepJiraForRequest(
    req: express.Request,
    baseline: ScopeCreepBaseline,
  ): Promise<ScopeCreepJiraFetchResult> {
    const userId = req.baUser?.userId;
    const preferredSiteUrl = await resolveScopeCreepPreferredSiteUrl(baseline, userId);
    const enrichedBaseline: ScopeCreepBaseline = preferredSiteUrl
      ? { ...baseline, jiraSiteUrl: baseline.jiraSiteUrl ?? preferredSiteUrl }
      : baseline;

    try {
      const auth = await resolveJiraAuthPreferringStoredUser(req, userId, { preferredSiteUrl });
      const oauthResult = await fetchScopeCreepJiraWithAuth(enrichedBaseline, auth, { preferredSiteUrl });
      const withMeta: ScopeCreepJiraFetchResult = {
        ...oauthResult,
        authMode: "user_oauth",
        resolvedSiteUrl: auth.jiraBaseUrl ?? preferredSiteUrl ?? null,
      };
      if (withMeta.jiraFetchStatus === "success") {
        return withMeta;
      }

      const siteLabel = auth.jiraBaseUrl ?? preferredSiteUrl ?? "your connected Jira site";
      const keyCount = withMeta.mappedStoryKeysCount + withMeta.mappedEpicKeysCount;
      console.warn(
        `[scope-creep] User OAuth returned 0/${keyCount} mapped keys for project ${baseline.id} on ${siteLabel}`,
      );
      return {
        ...withMeta,
        jiraFetchStatus: "warning",
        warning:
          `No mapped Jira issues found on ${siteLabel} (${keyCount} keys requested). ` +
          "Connect the same Atlassian site in Settings where you pushed this project, then reload. " +
          "If needed, re-push to Jira once to save the project site URL.",
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("not connected")) {
        if (isLocalJiraSyncAgent()) {
          const agentResult = await fetchScopeCreepJiraLive(enrichedBaseline);
          return { ...agentResult, authMode: "agent", resolvedSiteUrl: preferredSiteUrl ?? null };
        }
        const { storyKeys, epicKeys } = collectMappedJiraKeys(enrichedBaseline.jiraIdMaps);
        return {
          ...buildScopeCreepJiraFetchResult(
            enrichedBaseline,
            [],
            "Jira is not connected for your account on this server. Open Settings, connect your Atlassian account, then reload Scope Creep.",
          ),
          authMode: "not_connected",
          resolvedSiteUrl: preferredSiteUrl ?? null,
          mappedStoryKeysCount: storyKeys.length,
          mappedEpicKeysCount: epicKeys.length,
        };
      }
      throw err;
    }
  }

  async function loadScopeCreepBaseline(projectId: string): Promise<ScopeCreepBaseline | undefined> {
    if (storage instanceof DatabaseStorage) {
      return storage.getScopeCreepContext(projectId);
    }
    const project = await storage.getProject(projectId);
    if (!project) return undefined;
    return {
      id: project.id,
      name: project.name,
      domain: project.domain,
      platform: project.platform,
      projectPublished: project.projectPublished ?? null,
      pipelineStatus: project.pipelineStatus ?? "idle",
      jiraPayload: project.jiraPayload ?? null,
      jiraIdMaps: project.jiraIdMaps ?? { stories: {}, epics: {} },
      jiraSiteUrl: project.jiraSiteUrl ?? null,
      jiraProjectKey: project.jiraProjectKey ?? null,
      epicCount: project.epics?.length ?? 0,
      storyCount: project.stories?.length ?? 0,
      storyBaselines: (project.stories ?? []).map((s) => ({ id: s.id, title: s.title })),
    };
  }

  // Lightweight project summary for scope creep start (no full hydrate)
  app.get("/api/scope-creep/:projectId/context", optionalAuth, async (req, res) => {
    try {
      const baseline = await loadScopeCreepBaseline(req.params.projectId);
      if (!baseline) {
        return res.status(404).json({ error: "Project not found" });
      }
      if (!baseline.projectPublished) {
        return res.status(400).json({ error: "Project not published yet" });
      }

      res.json({
        success: true,
        project: {
          id: baseline.id,
          name: baseline.name,
          domain: baseline.domain,
          platform: baseline.platform,
          projectPublished: baseline.projectPublished,
          pipelineStatus: baseline.pipelineStatus,
          epicCount: baseline.epicCount,
          storyCount: baseline.storyCount,
        },
        jiraProjectKey: resolveJiraProjectKeyFromBaseline(baseline),
      });
    } catch (error: any) {
      console.error("Error loading scope creep context:", error);
      res.status(500).json({ error: "Failed to load scope creep context", details: error.message });
    }
  });

  // 1. Fetch stories from Jira and detect changes
  app.get("/api/scope-creep/:projectId/fetch-jira", requireAuth, async (req, res) => {
    try {
      const projectId = req.params.projectId;
      const baseline = await loadScopeCreepBaseline(projectId);

      if (!baseline) {
        return res.status(404).json({ error: "Project not found" });
      }

      if (!baseline.projectPublished) {
        return res.status(400).json({ error: "Project not published yet" });
      }

      let jiraResult;
      try {
        jiraResult = await fetchScopeCreepJiraForRequest(req, baseline);
      } catch (err: any) {
        if (String(err?.message ?? "").includes("No Jira mappings")) {
          return res.status(400).json({
            error: "No Jira mappings for this project",
            details:
              "This published project has no jiraIdMaps entries. Push stories to Jira first so US-xxx → TPNP-xxx mappings exist.",
          });
        }
        throw err;
      }

      if (storage instanceof DatabaseStorage && jiraResult.jiraFetchStatus === "success") {
        const siteToSave = await resolveScopeCreepPreferredSiteUrl(baseline, req.baUser?.userId);
        if (siteToSave && !baseline.jiraSiteUrl) {
          const access = await executionAccessFor(req);
          void storage
            .updateProject(
              projectId,
              { jiraSiteUrl: siteToSave } as Partial<Project>,
              undefined,
              writeOwnerFilter(getAuthUserId(req), access),
            )
            .catch((e) => console.warn("[scope-creep] Failed to backfill jiraSiteUrl:", e));
        }
      }

      if (storage instanceof DatabaseStorage && jiraResult.changes.length) {
        await storage.insertJiraSyncHistoryBatch(projectId, jiraResult.changes.map((change) => ({
          jiraKey: change.jira_key,
          field: change.field,
          dbValue: change.db_value,
          jiraValue: change.jira_value,
          changed: true,
        })));
      }

      res.json(toScopeCreepJiraApiResponse(jiraResult));
    } catch (error: any) {
      console.error("Error fetching Jira stories:", error);
      const cause = error?.cause;
      const isConnRefused =
        cause?.code === "ECONNREFUSED" ||
        error?.code === "ECONNREFUSED" ||
        String(error?.message ?? "").includes("ECONNREFUSED");
      const details = isConnRefused
        ? `Jira Sync Agent is not running at ${AGENT_URLS.jira_sync}. Start it in a separate terminal: cd jira_sync_agent/phtnai-agentic-ai && AGENT_PORT=5009 PORT=5009 python3 run_agent.py`
        : error.message;
      res.status(500).json({ error: "Failed to fetch from Jira", details });
    }
  });

  // 2. Create scope creep session (clone baseline + apply live Jira truth)
  app.post("/api/scope-creep/sessions", optionalAuth, async (req, res) => {
    try {
      const { projectId, sessionName, newPrdSections, jiraSyncPayload } = req.body;

      const dbStorage = storage instanceof DatabaseStorage ? storage : null;
      if (!dbStorage) {
        return res.status(503).json({ error: "Scope creep sessions require PostgreSQL storage" });
      }

      const [baseline, parentSeed] = await Promise.all([
        loadScopeCreepBaseline(projectId),
        dbStorage.getProjectSeedRow(projectId),
      ]);

      if (!baseline) {
        return res.status(404).json({ error: "Original project not found" });
      }
      if (!baseline.projectPublished) {
        return res.status(400).json({ error: "Project not published yet" });
      }
      if (!parentSeed) {
        return res.status(404).json({ error: "Original project not found" });
      }

      let jiraResult = scopeCreepJiraResultFromClientPayload(jiraSyncPayload, baseline);
      if (!jiraResult) {
        try {
          jiraResult = await fetchScopeCreepJiraForRequest(req, baseline);
        } catch (err: any) {
          if (String(err?.message ?? "").includes("No Jira mappings")) {
            return res.status(400).json({
              error: "No Jira mappings for this project",
              details: "Push stories to Jira first so jiraIdMaps exist before starting scope creep.",
            });
          }
          throw err;
        }
      }

      if (jiraResult.jiraFetchStatus !== "success") {
        return res.status(502).json({
          error: "Jira fetch failed or incomplete",
          details: jiraResult.warning ?? "Could not fetch mapped stories from Jira. Fix Jira sync and try again.",
          jiraFetchStatus: jiraResult.jiraFetchStatus,
        });
      }

      const sessionLabel = sessionName || `${baseline.name}-ScopeCreep-${Date.now()}`;
      const parentConfig = parentSeed.config ?? {
        grounded: true,
        feStoriesOnly: false,
        autoGenerateAssets: true,
        generateUiPrompt: false,
      };

      const { projectId: childProjectId, session } = await dbStorage.createScopeCreepProjectAndSessionFast({
        originalProjectId: projectId,
        sessionName: sessionLabel,
        insertProject: {
          name: sessionLabel,
          domain: baseline.domain,
          platform: baseline.platform,
          description: parentSeed.projectDescription,
          createdBy: parentSeed.projectCreatedBy ?? undefined,
          attachments: parentSeed.attachments ?? [],
          config: parentConfig,
        },
      });

      const jiraIdMaps = baseline.jiraIdMaps ?? { stories: {}, epics: {} };
      const localKeyMap = buildJiraKeyToLocalMap(jiraIdMaps);
      const jiraTitleByLocalId = new Map<string, string>();
      for (const issue of jiraResult.storyIssues) {
        const localId = localKeyMap.get((issue.jira_key ?? "").trim().toUpperCase());
        const title = issue.summary?.trim();
        if (localId && title) jiraTitleByLocalId.set(localId, title);
      }
      const syncedAt = new Date();

      const { storyCount } = await dbStorage.cloneScopeCreepBaselineInDb({
        parentProjectId: projectId,
        childProjectId,
        jiraIdMaps,
        jiraTitleByLocalId,
        syncedAt,
      });

      const historyRows = jiraResult.changes.map((change) => ({
        jiraKey: change.jira_key,
        field: change.field,
        dbValue: change.db_value,
        jiraValue: change.jira_value,
        changed: true,
      }));

      await Promise.all([
        dbStorage.insertScopeCreepJiraSnapshots(
          session.sessionId,
          childProjectId,
          jiraResult.storyIssues.map((issue) => ({
            jiraKey: issue.jira_key,
            localStoryId: localKeyMap.get((issue.jira_key ?? "").trim().toUpperCase()) ?? null,
            summary: issue.summary ?? null,
            description: typeof issue.description === "string" ? issue.description : null,
            status: issue.status ?? null,
            issueType: issue.issuetype ?? null,
          })),
        ),
        dbStorage.insertJiraSyncHistoryBatch(childProjectId, historyRows),
        dbStorage.completeScopeCreepJiraSync(session.sessionId, {
          existingStoriesCount: storyCount,
          newStoriesCount: 0,
        }),
      ]);

      if (newPrdSections && Array.isArray(newPrdSections)) {
        for (const section of newPrdSections) {
          await dbStorage.insertIncrementalPrdSection({
            scopeCreepSessionId: session.sessionId,
            prdSectionId: section.id,
            sectionName: section.title || section.name,
            content: section.content,
            isNew: true,
          });
        }
      }

      res.json({
        success: true,
        sessionId: session.sessionId,
        projectId: childProjectId,
        syncedFromJiraAt: syncedAt.toISOString(),
        jiraStoriesApplied: jiraResult.jiraStoriesCount,
        changesApplied: jiraResult.changes.length,
        message: "Scope creep session created with live Jira snapshot",
      });
    } catch (error: any) {
      console.error("Error creating scope creep session:", error);
      res.status(500).json({ error: "Failed to create session", details: error.message });
    }
  });

  // 3. Process scope creep pipeline step
  app.post("/api/scope-creep/:sessionId/pipeline/:step", async (req, res) => {
    try {
      const { sessionId, step } = req.params;
      
      const session = await (storage as any).getScopeCreepSession(sessionId);
      if (!session) {
        return res.status(404).json({ error: "Session not found" });
      }

      const project = await storage.getProject(session.projectId);
      const originalProject = await storage.getProject(session.originalProjectId);

      if (!project || !originalProject) {
        return res.status(404).json({ error: "Project not found" });
      }

      // Process different pipeline steps with incremental mode
      let result: any = {};

      const projectConfig = {
        grounded: project.config?.grounded ?? true,
        feStoriesOnly: project.config?.feStoriesOnly ?? false,
      };

      switch (step) {
        case "analyze-prd-delta": {
          // Incremental PRD sections are stored on the session; structuring runs via main pipeline.
          await (storage as any).getIncrementalPrdSections(sessionId);
          result = { message: "PRD delta sections loaded; run analyze-prd on the scope creep project" };
          break;
        }

        case "decompose-delta":
          result = await runDecompose(
            project.prdSections || originalProject.prdSections || [],
            project.domain || originalProject.domain || "",
            projectConfig,
          );
          break;

        case "stories-delta": {
          const lastStory = (originalProject.stories || []).slice(-1)[0];
          result = await runStories(
            project.epics || originalProject.epics || [],
            projectConfig,
            project.prdSections || originalProject.prdSections || null,
          );
          result = { ...result, lastStoryId: lastStory?.id || "US-100" };
          break;
        }

        case "jira-push-delta": {
          const existingStoryIds = new Set((originalProject.stories || []).map((s) => s.id));
          const newStories = (project.stories || []).filter((s) => !existingStoryIds.has(s.id));
          const existingMaps = (originalProject as any).jiraIdMaps || {};
          result = await pushToJira(
            project.name,
            project.description || "",
            project.epics || [],
            newStories,
            originalProject.jiraPayload?.projectKey,
            existingMaps.epics || {},
            existingMaps.stories || {},
            existingMaps.testCases || {},
          );
          break;
        }

        default:
          return res.status(400).json({ error: `Unknown step: ${step}` });
      }

      res.json({ success: true, message: `Step ${step} completed`, result });
    } catch (error: any) {
      console.error("Error in scope creep pipeline:", error);
      res.status(500).json({ error: "Pipeline step failed", details: error.message });
    }
  });

  // 4. Get scope creep session details
  app.get("/api/scope-creep/sessions/:sessionId", async (req, res) => {
    try {
      const { sessionId } = req.params;

      if (!(storage instanceof DatabaseStorage)) {
        return res.status(503).json({ error: "Scope creep sessions require PostgreSQL storage" });
      }
      const dbStorage = storage;
      
      const session = await dbStorage.getScopeCreepSession(sessionId);
      if (!session) {
        return res.status(404).json({ error: "Session not found" });
      }

      const project = await storage.getProject(session.projectId);
      const originalProject = await storage.getProject(session.originalProjectId);
      const jiraChanges = await dbStorage.getJiraSyncHistory(session.projectId);
      const jiraSnapshot = await dbStorage.getScopeCreepJiraSnapshots(sessionId);
      const newSections = await dbStorage.getIncrementalPrdSections(sessionId);

      res.json({
        session,
        project,
        originalProject,
        jiraChanges,
        jiraSnapshot,
        newSections,
        existingStoriesCount: originalProject?.stories?.length || 0,
        newStoriesCount: session.newStoriesCount || 0,
      });
    } catch (error: any) {
      console.error("Error fetching session:", error);
      res.status(500).json({ error: "Failed to fetch session", details: error.message });
    }
  });

  // ─── End Scope Creep Endpoints ─────────────────────────────────────────────

  // ─── US Quality Assessment ─────────────────────────────────────────────────
  app.post("/api/usqa/assess", optionalAuth, async (req, res) => {
    try {
      const body = req.body || {};
      const jiraProjectKey =
        typeof body.jiraProjectKey === "string" ? body.jiraProjectKey.trim().toUpperCase() : "";
      const jiraEpicKeys = Array.isArray(body.jiraEpicKeys)
        ? body.jiraEpicKeys
            .filter((k: unknown): k is string => typeof k === "string" && k.trim().length > 0)
            .map((k: string) => k.trim().toUpperCase())
        : [];
      const epicTitleByKey: Record<string, string> = {};
      if (Array.isArray(body.jiraEpics)) {
        for (const epic of body.jiraEpics) {
          if (epic && typeof epic.key === "string" && typeof epic.name === "string") {
            epicTitleByKey[epic.key.trim().toUpperCase()] = epic.name.trim();
          }
        }
      }

      let projectName = typeof body.projectName === "string" ? body.projectName.trim() : "";
      let excelContent = typeof body.excelContent === "string" ? body.excelContent : "";
      let excelName = typeof body.excelName === "string" ? body.excelName : "stories.xlsx";

      if (jiraProjectKey && jiraEpicKeys.length > 0) {
        const userId = req.baUser?.userId;
        if (!userId) {
          return res.status(401).json({ message: "Sign in and connect Jira to run assessment from Jira." });
        }
        const auth = await resolveJiraAuthForRequest(req, userId);
        const stories = await fetchJiraStoriesForEpicsWithAuth(
          auth,
          jiraProjectKey,
          jiraEpicKeys,
          epicTitleByKey,
        );
        if (!stories.length) {
          return res.status(400).json({ message: "No user stories found under the selected epics." });
        }
        const acRowCount = stories.reduce((sum, s) => sum + Math.max(s.acList.length, 1), 0);
        console.info(
          `[usqa/jira] ${jiraProjectKey}: ${stories.length} stories → ${acRowCount} Excel rows (epics: ${jiraEpicKeys.join(", ")})`,
        );
        if (!projectName) projectName = jiraProjectKey;
        excelContent = await buildUsqaExcelBase64(projectName, stories);
        excelName = `${jiraProjectKey}_jira_stories.xlsx`;
      } else {
        if (!projectName) return res.status(400).json({ message: "projectName is required" });
        if (!excelContent) return res.status(400).json({ message: "excelContent is required" });
      }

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
        excelName,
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
