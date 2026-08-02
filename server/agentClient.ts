/**
 * Agent Client — HTTP client for calling the 9 Python agent backends.
 * 
 * Agent Port Mapping:
 *   Structuring   → 5001
 *   PRD Quality   → 5002
 *   PRD Export    → 5003
 *   Decomposition → 5004
 *   Story Gen     → 5005
 *   Jira Sync     → 5009
 */

import { extractPptxText, isPptxAttachment, processAttachments } from "./contentExtractors";
import { recordAgentObservation } from "./agentObservation";

const TIMEOUT_MS = 660_000;        // 11 min — covers Story Generator (600s) + network overhead
const EXTENDED_TIMEOUT_MS = 1_200_000; // 20 min ceiling for slower agents / cold starts

const PORTS = {
  structuring: 5001,
  prd_quality: 5002,
  prd_export: 5003,
  decomposition: 5004,
  story_generator: 5005,
  jira_sync: 5009,
} as const;

type AgentName = keyof typeof PORTS;

// Read env vars lazily at call time (not at module init) so dotenv has loaded by then
function getAgentBaseUrl(agent: AgentName): string {
  const overrides: Record<string, string | undefined> = {
    structuring: process.env.AGENT_STRUCTURING_URL,
    prd_quality: process.env.AGENT_PRD_QUALITY_URL,
    prd_export: process.env.AGENT_PRD_EXPORT_URL,
    decomposition: process.env.AGENT_DECOMPOSITION_URL,
    story_generator: process.env.AGENT_STORY_GENERATOR_URL,
    jira_sync: process.env.AGENT_JIRA_SYNC_URL,
  };
  const base = process.env.AGENT_HOST || "http://localhost";
  const resolved = overrides[agent]?.replace(/\/$/, "") || `${base}:${PORTS[agent]}`;
  console.log(`[agentClient] ${agent} → ${resolved}`);
  return resolved;
}

function isTransientHttpStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

function isTransientAgentErrorMessage(msg: string | undefined): boolean {
  if (!msg) return false;
  return (
    /returned 429:|returned 502:|returned 503:|returned 504:/i.test(msg) ||
    /upstream connect error|connection termination|reset before headers/i.test(msg)
  );
}

async function callAgent(agent: AgentName, payload: any, timeoutMs: number = TIMEOUT_MS, endpoint: string = "/run"): Promise<any> {
  const url = `${getAgentBaseUrl(agent)}${endpoint}`;
  const MAX_RETRIES = 3;
  const RETRY_DELAY_MS = 10_000; // wait 10s between retries (cold-start buffer)
  const startedAtMs = Date.now();

  // Wake up the container before calling /run (handles scale-to-zero)
  await waitForAgent(agent);

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok) {
        const errBody = await res.text();
        const msg = `Agent ${agent} returned ${res.status}: ${errBody}`;
        if (isTransientHttpStatus(res.status) && attempt < MAX_RETRIES) {
          console.log(
            `[agentClient] ${agent} attempt ${attempt} HTTP ${res.status} (transient), retrying in ${RETRY_DELAY_MS / 1000}s...`
          );
          await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
          continue;
        }
        throw new Error(msg);
      }
      const data = await res.json();
      await recordAgentObservation({
        agent,
        endpoint,
        status: "success",
        input: payload,
        output: data,
        startedAtMs,
      });
      return data;
    } catch (err: any) {
      clearTimeout(timer);
      const isRetryable =
        err.cause?.code === "ECONNREFUSED" ||
        err.cause?.code === "ENOTFOUND" ||
        err.message?.includes("fetch failed") ||
        err.name === "AbortError" ||
        isTransientAgentErrorMessage(err.message);

      if (isRetryable && attempt < MAX_RETRIES) {
        console.log(`[agentClient] ${agent} attempt ${attempt} failed (${err.message}), retrying in ${RETRY_DELAY_MS / 1000}s...`);
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        continue;
      }
      await recordAgentObservation({
        agent,
        endpoint,
        status: "error",
        input: payload,
        errorMessage: err?.message ?? String(err),
        startedAtMs,
      });
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`Agent ${agent} failed after ${MAX_RETRIES} attempts`);
}

async function isAgentHealthy(agent: AgentName): Promise<boolean> {
  try {
    const res = await fetch(`${getAgentBaseUrl(agent)}/health`, {
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Poll agent /health until it responds (wakes cold-started container).
 * Tries every 8s for up to 120s total.
 */
async function waitForAgent(agent: AgentName): Promise<boolean> {
  const POLL_INTERVAL = 8_000;
  const MAX_WAIT = 120_000;
  const start = Date.now();
  while (Date.now() - start < MAX_WAIT) {
    if (await isAgentHealthy(agent)) return true;
    await new Promise((r) => setTimeout(r, POLL_INTERVAL));
  }
  return false;
}

/**
 * Fire-and-forget warmup: ping all agents concurrently to trigger cold-start.
 */
export async function warmupAllAgents(): Promise<void> {
  const names = Object.keys(PORTS) as AgentName[];
  await Promise.allSettled(names.map((name) => waitForAgent(name)));
}

// ─── Pipeline step orchestrators ─────────────────────────────────────────

import type {
  PrdSection,
  Capability,
  Epic,
  UserStory,
  UserStoryType,
  UsGovernance,
  JiraPayload,
} from "../shared/schema";

export type ExtractAttachment = {
  name: string;
  type: "doc" | "screenshot" | "link";
  content?: string;
  url?: string;
  size?: number;
};

/** Word count for ingestion stats: whitespace tokens (Unicode-friendly; avoids /\b\w+\b/ missing non-ASCII). */
function countIngestionWords(text: string): number {
  const t = (text || "").trim();
  if (!t) return 0;
  return t.split(/\s+/).length;
}

function extractTextFromAgentResult(r: Record<string, unknown>): string {
  const v = r.extracted_text ?? r.extractedText;
  return typeof v === "string" ? v.trim() : "";
}

/** When the agent omits per-file word_count but returns text, keep ingestion stats accurate. */
function wordCountFromAgentResult(r: Record<string, unknown>): number {
  const w = r.word_count ?? r.wordCount;
  if (typeof w === "number" && Number.isFinite(w) && w >= 0) return w;
  const t = extractTextFromAgentResult(r);
  return t ? countIngestionWords(t) : 0;
}

/**
 * Extract plain text from uploaded attachments for analyze-prd input.
 *
 * Strategy:
 *   - PDFs, DOCXs, PPTX, XLSX with raw base64 content → sent directly to the Python
 *     Structuring agent /extract (PyMuPDF / python-docx / python-pptx / openpyxl)
 *     extraction, header/footer dedup, Vision OCR for embedded diagrams).
 *   - DOCXs that were pre-extracted by mammoth (plain text, no data: prefix)
 *     → sent as-is text to the agent for LLM fact-extraction.
 *   - TXT files → sent as plain text.
 *   - Screenshots & links → sent directly to the agent (Vision OCR / scraping).
 *
 * This eliminates the previous double-extraction (server pdf-parse + agent PyMuPDF)
 * and ensures tables, images, and metadata are preserved.
 */
export async function runExtractContent(
  attachments: ExtractAttachment[],
  projectContext: string
): Promise<{ combinedText: string; totalWordCount: number; warnings: string[]; pdfEmbeddedImages: string[] }> {
  const warnings: string[] = [];
  if (!attachments?.length) {
    return { combinedText: "", totalWordCount: 0, warnings, pdfEmbeddedImages: [] };
  }

  const parts: string[] = [];
  const pdfEmbeddedImages: string[] = [];  // images extracted from PDFs/DOCX for s15 design analysis

  // Build agent payload — send raw content directly, no local pre-extraction.
  // The Python agent handles PDF (PyMuPDF tables + images), DOCX (python-docx
  // structured), screenshots (Vision OCR), links (scraping + PDF/DOCX download).
  const agentAtts: Array<{ name: string; type: string; content: string; url: string }> = [];

  for (const att of attachments) {
    if (att.type === "doc") {
      const content = att.content || "";
      // Raw base64 data URL (PDF or DOCX) → send directly to Python agent
      if (content.startsWith("data:")) {
        agentAtts.push({ name: att.name, type: "doc", content, url: "" });
      } else if (content.trim()) {
        // Pre-extracted text (from mammoth client-side or plain TXT)
        agentAtts.push({ name: att.name, type: "doc", content, url: "" });
      } else {
        warnings.push(`No content found for document "${att.name}"`);
      }
    } else if (att.type === "screenshot") {
      agentAtts.push({ name: att.name, type: "screenshot", content: att.content || "", url: "" });
    } else if (att.type === "link") {
      agentAtts.push({ name: att.name, type: "link", content: "", url: att.url || att.name });
    }
  }

  if (agentAtts.length > 0) {
    try {
      const docCount = agentAtts.filter(a => a.type === "doc").length;
      const imgCount = agentAtts.filter(a => a.type === "screenshot").length;
      const linkCount = agentAtts.filter(a => a.type === "link").length;
      console.log(`[runExtractContent] Sending ${agentAtts.length} attachment(s) to Structuring agent /extract (${docCount} docs, ${imgCount} screenshots, ${linkCount} links)...`);

      const agentResult = await callAgent(
        "structuring",
        { attachments: agentAtts, project_context: projectContext },
        EXTENDED_TIMEOUT_MS,
        "/extract"
      );
      // Avoid duplicating warnings that are already in agentResult.warnings
      const topLevelWarnings = new Set<string>(agentResult.warnings || []);
      if (agentResult.warnings?.length) {
        warnings.push(...agentResult.warnings);
      }
      const combinedFromAgent =
        typeof agentResult.combined_text === "string"
          ? agentResult.combined_text
          : typeof agentResult.combinedText === "string"
            ? agentResult.combinedText
            : "";
      const totalWordsFromAgentRaw = agentResult.total_word_count ?? agentResult.totalWordCount;
      const totalWordsFromAgent =
        typeof totalWordsFromAgentRaw === "number" && Number.isFinite(totalWordsFromAgentRaw)
          ? totalWordsFromAgentRaw
          : undefined;

      let sumWordsFromResults = 0;
      if (Array.isArray(agentResult.results)) {
        for (const raw of agentResult.results) {
          const r = raw as Record<string, unknown>;
          const failReason =
            typeof r.failure_reason === "string"
              ? r.failure_reason
              : typeof r.failureReason === "string"
                ? r.failureReason
                : "";
          if (r.failed && failReason && !topLevelWarnings.has(failReason)) {
            warnings.push(failReason);
          }
          const text = extractTextFromAgentResult(r);
          const name = typeof r.name === "string" ? r.name : "Attachment";
          if (text) {
            parts.push(`### ${name}\n\n${text}`);
            sumWordsFromResults += wordCountFromAgentResult(r);
          }
          // Collect embedded image data URLs from PDFs/DOCX for s15 design analysis
          if (Array.isArray(r.embedded_image_data_urls)) {
            for (const url of r.embedded_image_data_urls) {
              if (typeof url === 'string' && url.startsWith('data:')) {
                pdfEmbeddedImages.push(url);
              }
            }
          }
        }
      }
      // If per-result keys were camelCased/mismatched but the agent still built combined_text, use it.
      if (!parts.length && combinedFromAgent.trim()) {
        parts.push(combinedFromAgent.trim());
      }

      // PPTX: structuring /extract often returns a short LLM summary (low word count). Always merge full OOXML
      // slide/notes/chart text so "Words from Uploads" and PRD input reflect the real deck.
      const docAttsAll = attachments.filter((a) => a.type === "doc");
      const onlyPptxDocs =
        docAttsAll.length > 0 &&
        docAttsAll.every((a) => {
          const c = a.content || "";
          return c.trim().length > 0 && isPptxAttachment(c, a.name);
        });

      const pptxSectionTitles: string[] = [];
      const pptxBlocks: string[] = [];
      for (const att of attachments) {
        if (att.type !== "doc" || !att.content?.startsWith("data:")) continue;
        if (!isPptxAttachment(att.content, att.name)) continue;
        const label = att.name || "Presentation";
        const local = await extractPptxText(att.content);
        if (!local.trim()) continue;
        pptxSectionTitles.push(label);
        pptxBlocks.push(`### ${label}\n\n${local}`);
        console.log(
          `[runExtractContent] PPTX full OOXML text for "${label}": ${countIngestionWords(local)} words`
        );
      }

      if (pptxBlocks.length > 0) {
        const titleSet = new Set(pptxSectionTitles);
        if (onlyPptxDocs) {
          parts.length = 0;
          parts.push(...pptxBlocks);
        } else {
          const filtered = parts.filter((block) => {
            const head = block.split("\n")[0]?.trim() ?? "";
            const m = head.match(/^###\s+(.+)$/);
            if (!m) return true;
            return !titleSet.has(m[1].trim());
          });
          parts.length = 0;
          parts.push(...filtered, ...pptxBlocks);
        }
      }

      const combinedText = parts.join("\n\n");

      const wcFromCombined = countIngestionWords(combinedText);
      const agentTotal =
        typeof totalWordsFromAgent === "number" && Number.isFinite(totalWordsFromAgent)
          ? totalWordsFromAgent
          : 0;
      const totalWordCount = Math.max(agentTotal, sumWordsFromResults, wcFromCombined);

      // If agent returned 0 words but we have doc attachments, the agent extraction silently
      // failed (e.g. container still on broken build). Fall through to local extractors to get
      // real word counts and text so the UI shows meaningful data.
      if (totalWordCount === 0 && agentAtts.some(a => a.type === "doc" || a.type === "screenshot")) {
        console.warn(`[runExtractContent] Agent returned 0 words for ${agentAtts.length} attachment(s) — running local fallback extractors`);
        try {
          const processed = await processAttachments(attachments);
          for (const p of processed) {
            if (p.failed && p.failureReason) warnings.push(p.failureReason);
            const text = p.extractedText?.trim();
            if (text) {
              parts.push(`### ${p.name}\n\n${text.slice(0, 200_000)}`);
            }
          }
          if (parts.length > 0) {
            const fallbackText = parts.join("\n\n");
            const fallbackWords = countIngestionWords(fallbackText);
            console.log(`[runExtractContent] Local fallback extracted ${fallbackWords} words`);
            return { combinedText: fallbackText, totalWordCount: fallbackWords, warnings, pdfEmbeddedImages };
          }
        } catch (fallbackErr: any) {
          console.error(`[runExtractContent] Local fallback failed: ${fallbackErr.message}`);
        }
      }

      return { combinedText, totalWordCount, warnings, pdfEmbeddedImages };
    } catch (err: any) {
      console.error(`[runExtractContent] Structuring agent /extract failed: ${err.message}`);
      warnings.push(`Agent extraction failed: ${err.message}`);

      // Fallback: use local extractors (pdf-parse, cheerio, GPT-4o OCR)
      console.log(`[runExtractContent] Falling back to local extractors...`);
      try {
        const processed = await processAttachments(attachments);
        for (const p of processed) {
          if (p.failed && p.failureReason) warnings.push(p.failureReason);
          const text = p.extractedText?.trim();
          if (text) {
            parts.push(`### ${p.name}\n\n${text.slice(0, 200_000)}`);
          }
        }
      } catch (fallbackErr: any) {
        console.error(`[runExtractContent] Local fallback also failed: ${fallbackErr.message}`);
      }
    }
  }

  const combinedText = parts.join("\n\n");
  const totalWordCount = countIngestionWords(combinedText);
  return { combinedText, totalWordCount, warnings, pdfEmbeddedImages };
}

/** When the structuring agent is down (503, gateway reset, etc.), keep the pipeline alive with raw text as one or more sections. */
function prdSectionsFallbackFromRawText(prdContent: string): PrdSection[] {
  const text = (prdContent || "").trim();
  if (!text) {
    return [{ id: "s1", title: "PRD Content", content: " " }];
  }
  const blocks = text.split(/(?=^#{1,6}\s+[^\n]+$)/m).filter((b) => b.trim().length > 0);
  if (blocks.length <= 1) {
    return [{ id: "s1", title: "Imported PRD", content: text }];
  }
  return blocks.map((block, i) => {
    const trimmed = block.trim();
    const hm = trimmed.match(/^#{1,6}\s+(.+)$/m);
    const title = hm ? hm[1].trim() : `Section ${i + 1}`;
    const content = hm ? trimmed.replace(/^#{1,6}\s+[^\n]+\n?/m, "").trim() : trimmed;
    return {
      id: `s${i + 1}`,
      title,
      content: content || trimmed,
    };
  });
}

export async function runAnalyzePrd(
  prdContent: string,
  projectContext?: { name: string; domain: string; platform: string },
  config?: { grounded?: boolean; feStoriesOnly?: boolean; autoGenerateAssets?: boolean },
  /** SSE progress — use stable message strings so the UI DAG can advance agents in order. */
  emitProgress?: (message: string, percent: number) => void
): Promise<{
  prdSections: PrdSection[];
  ingestionStats: {
    pagesParsed: number;
    entitiesFound: number;
    ambiguities: number;
    fileName: string;
  };
  qualityData: { qualityScore: number; clarity: string; completeness: string; warnings: string[]; clarifications: string[]; suggestions: any[] };
}> {
  emitProgress?.("Structuring PRD content...", 40);

  // Step 1: Structure the PRD — pass project context so agent can contextualize
  const structPayload: Record<string, any> = { prd_text: prdContent };
  if (projectContext) {
    structPayload.project_name = projectContext.name;
    structPayload.domain = projectContext.domain;
    structPayload.platform = projectContext.platform;
  }
  if (config?.autoGenerateAssets !== undefined) {
    structPayload.auto_generate_assets = config.autoGenerateAssets;
  }

  let sections: PrdSection[] = [];
  let structuringWarning: string | null = null;
  try {
    const structResult = await callAgent("structuring", structPayload);
    sections = (structResult.sections || []).map((s: any, i: number) => ({
      id: s.id || `SEC-${String(i + 1).padStart(3, "0")}`,
      title: s.title || `Section ${i + 1}`,
      content: s.content || "",
    }));
  } catch (e: any) {
    structuringWarning = e?.message ?? String(e);
    console.warn("[runAnalyzePrd] Structuring agent failed, using raw PRD fallback:", structuringWarning);
    sections = prdSectionsFallbackFromRawText(prdContent);
    emitProgress?.("PRD structuring skipped (agent unavailable); using imported text as sections.", 44);
  }

  if (sections.length === 0) {
    sections = prdSectionsFallbackFromRawText(prdContent);
  }

  // Derive word count using Word-like logic: count only sequences of letters/numbers
  const totalWords = (prdContent.match(/\b\w+\b/g) || []).length;

  emitProgress?.("PRD structuring complete. Starting quality analysis...", 46);

  // Step 2: Quality check — capture the result
  let qualityData = {
    qualityScore: 0,
    clarity: "Pending",
    completeness: "Pending",
    warnings: [] as string[],
    clarifications: [] as string[],
    suggestions: [] as any[],
  };
  try {
    emitProgress?.("Analyzing PRD quality...", 52);
    // Normalize s1 content before sending to quality agent:
    // The structuring agent outputs Document Header values wrapped in JSON quotes
    // e.g. `Date: "27 April 2026"` — the quality LLM misreads these as blank.
    // Strip the surrounding quotes so values become plain text: `Date: 27 April 2026`
    const sectionsForQuality = sections.map(s => {
      if (s.id !== 's1') return s;
      const normalized = s.content.replace(/:\s*"([^"]+)"/g, ': $1').replace(/:\s*""/g, ': ');
      return { ...s, content: normalized };
    });
    const qResult = await callAgent("prd_quality", {
      sections: sectionsForQuality,
      domain: projectContext?.domain || "",
      // Pass a capped slice of the original source content so the quality agent
      // can check whether a missing PRD field actually exists in the source document
      // before generating a false-positive clarification question about it.
      source_text: prdContent.slice(0, 6000),
    });
    qualityData = {
      qualityScore: qResult.quality_score ?? qResult.qualityScore ?? 0,
      clarity: qResult.clarity ?? "Unknown",
      completeness: qResult.completeness ?? "Unknown",
      warnings: qResult.warnings ?? [],
      clarifications: qResult.clarifications ?? [],
      suggestions: qResult.suggestions ?? [],
    };
    emitProgress?.("PRD quality check complete.", 58);
  } catch (e) {
    console.warn("PRD quality agent unavailable, skipping:", e);
    emitProgress?.("PRD quality check skipped (agent unavailable).", 56);
  }

  let ambiguityCount = Array.isArray(qualityData.clarifications)
    ? qualityData.clarifications.length
    : 0;

  // If quality agent returned no clarifications, use lightweight content heuristics
  if (ambiguityCount === 0 && sections.length > 0) {
    const allContent = sections.map(s => s.content).join(' ').toLowerCase();

    // Detect vague terms that indicate ambiguity
    const vagueTerms = [
      'fast', 'soon', 'quick', 'easy', 'simple', 'user-friendly', 'intuitive',
      'good', 'better', 'best', 'improved', 'enhanced', 'optimized',
      'etc', 'various', 'some', 'many', 'few', 'several', 'multiple',
      'appropriate', 'relevant', 'sufficient', 'adequate', 'reasonable',
      'asap', 'shortly', 'eventually', 'periodically', 'regularly',
      'high performance', 'scalable', 'robust', 'secure', 'efficient'
    ];

    // Detect missing metrics (numbers followed by units that are missing)
    const missingMetricPatterns = [
      /within\s+(a|an)\s+(day|week|month|year)/i,
      /\b(must|should|will)\s+be\s+(fast|quick|slow|responsive)/i,
    ];

    // Count ambiguous terms
    let detectedAmbiguities = 0;

    vagueTerms.forEach(term => {
      const regex = new RegExp(`\\b${term}\\b`, 'gi');
      const matches = allContent.match(regex);
      if (matches) {
        detectedAmbiguities += matches.length;
      }
    });

    missingMetricPatterns.forEach(pattern => {
      const matches = allContent.match(pattern);
      if (matches) {
        detectedAmbiguities += matches.length;
      }
    });

    const heuristic = Math.min(Math.max(detectedAmbiguities, 0), 15);
    ambiguityCount = heuristic;
  }

  if (structuringWarning) {
    const note = `Structuring agent unavailable; PRD was not AI-normalized. ${structuringWarning.slice(0, 400)}`;
    qualityData.warnings = [note, ...(qualityData.warnings || [])];
  }

  const ingestionStats = {
    pagesParsed: sections.length,
    entitiesFound: totalWords,
    ambiguities: ambiguityCount,
    fileName: "PRD (from description)",
  };

  emitProgress?.("Finalizing PRD export preparation...", 62);

  return { prdSections: sections, ingestionStats, qualityData };
}

const STORY_TYPE_PREFIX = /^(FE|BE|ARCH|INT)\s*\|/i;

function storyTypeFromFeatureName(name: string): UserStoryType | undefined {
  const m = (name || "").trim().match(STORY_TYPE_PREFIX);
  if (!m) return undefined;
  const t = m[1].toUpperCase();
  if (t === "FE" || t === "BE" || t === "ARCH" || t === "INT") return t;
  return undefined;
}

function rawFeatureDisplayName(f: any): string {
  if (typeof f === "string") return f;
  return f?.name || f?.title || String(f ?? "");
}

/** When feStoriesOnly: keep only FE-tagged features; unprefixed names stay (treated as FE downstream). */
function filterFeaturesForFeOnly(rawFeatures: any[], feOnly: boolean): any[] {
  if (!feOnly || !rawFeatures?.length) return rawFeatures;
  return rawFeatures.filter((f) => {
    const t = storyTypeFromFeatureName(rawFeatureDisplayName(f));
    return t === "FE" || t === undefined;
  });
}

/** Feature order matches Story Generator merge order (epic order). */
function featureStoryTypesInEpicOrder(epics: Epic[]): UserStoryType[] {
  const out: UserStoryType[] = [];
  for (const epic of epics) {
    for (const feat of epic.features || []) {
      out.push(storyTypeFromFeatureName(feat.name) ?? "FE");
    }
  }
  return out;
}

function effectiveStoryType(story: UserStory, index: number, featureTypes?: UserStoryType[]): UserStoryType {
  if (story.type && ["FE", "BE", "ARCH", "INT"].includes(story.type)) {
    return story.type;
  }
  if (featureTypes && featureTypes[index] !== undefined) return featureTypes[index]!;
  const fromTitle = storyTypeFromFeatureName(story.title || "");
  return fromTitle ?? "FE";
}

/** Derive capability rows from epics when the agent does not return a separate list (Option B / reporting). */
export function capabilitiesFromEpics(epics: Epic[]): Capability[] {
  return epics.map((epic) => ({
    id: epic.id,
    name: epic.name,
    risk: String(epic.priority ?? "Medium"),
    reqCount:
      typeof epic.estimatedStories === "number" && Number.isFinite(epic.estimatedStories)
        ? Math.max(1, Math.round(epic.estimatedStories))
        : Math.max(1, (epic.features?.length ?? 0) * 2),
  }));
}

function capabilitiesFromAgentPayload(raw: unknown): Capability[] | null {
  const arr = (raw as any)?.capabilities ?? (raw as any)?.capability_areas;
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const out: Capability[] = [];
  for (let i = 0; i < arr.length; i++) {
    const x = arr[i] as Record<string, unknown>;
    if (!x || typeof x !== "object") continue;
    const id = String(x.id ?? (x as any).cap_id ?? `CAP-${i + 1}`);
    const name = String(x.name ?? (x as any).cap_name ?? (x as any).title ?? `Capability ${i + 1}`);
    const risk = String(x.risk ?? (x as any).cap_risk ?? "Medium");
    const rc = x.reqCount ?? (x as any).req_count ?? (x as any).requirement_count;
    const reqCount = typeof rc === "number" && Number.isFinite(rc) ? Math.max(0, Math.round(rc)) : 0;
    out.push({ id, name, risk, reqCount });
  }
  return out.length ? out : null;
}

export async function runDecompose(
  prdSections: PrdSection[],
  domain: string,
  config?: { grounded: boolean; feStoriesOnly: boolean }
): Promise<{ epics: Epic[]; capabilities: Capability[] }> {
  const result = await callAgent("decomposition", {
    sections: prdSections,
    domain: domain || "general",
    grounded: config?.grounded ?? true,
    fe_only: config?.feStoriesOnly ?? false,
  });
  const feOnly = config?.feStoriesOnly ?? false;
  const epics: Epic[] = (result.epics || []).map((e: any, i: number) => {
    const rawFeatures = filterFeaturesForFeOnly(e.features || [], feOnly);
    const features = rawFeatures.map((f: any, j: number) => {
      if (typeof f === "string") {
        return { id: `FEAT-${String(i + 1).padStart(3, "0")}-${String(j + 1).padStart(3, "0")}`, name: f };
      }
      return {
        id: f.id || `FEAT-${String(i + 1).padStart(3, "0")}-${String(j + 1).padStart(3, "0")}`,
        name: f.name || f.title || String(f)
      };
    });
    const estimatedStories =
      e.estimated_stories || e.estimatedStories || (features.length || 2) * 2;
    return {
      id: e.id || `EPIC-${String(i + 1).padStart(3, "0")}`,
      name: e.name || e.title || `Epic ${i + 1}`,
      epic_definition: e.epic_definition || "",
      priority: e.priority || e.risk || "Medium",
      estimatedStories,
      features,
    };
  });

  const fromAgent = capabilitiesFromAgentPayload(result);
  const capabilities = fromAgent?.length ? fromAgent : capabilitiesFromEpics(epics);

  return { epics, capabilities };
}

function clampScore(n: number): number {
  return Math.round(Math.min(100, Math.max(0, n)));
}

function parseUsGovernance(raw: any): UsGovernance | null {
  if (!raw || typeof raw !== "object") return null;
  const overallScore = Number(raw.overallScore ?? raw.overall_score);
  if (!Number.isFinite(overallScore)) return null;
  const passThreshold = Number(raw.passThreshold ?? raw.pass_threshold ?? 70);
  const sm = raw.subMetrics ?? raw.sub_metrics ?? {};
  return {
    overallScore: clampScore(overallScore),
    passThreshold: Number.isFinite(passThreshold) ? clampScore(passThreshold) : 70,
    subMetrics: {
      prdEpicCoverage: clampScore(Number(sm.prdEpicCoverage ?? sm.prd_epic_coverage ?? 0)),
      acQuality: clampScore(Number(sm.acQuality ?? sm.ac_quality ?? 0)),
      investScore: clampScore(Number(sm.investScore ?? sm.invest_score ?? 0)),
      clarityScore: clampScore(Number(sm.clarityScore ?? sm.clarity_score ?? 0)),
    },
    findings: Array.isArray(raw.findings) ? raw.findings : undefined,
    violationSummary: raw.violationSummary && typeof raw.violationSummary === "object"
      ? raw.violationSummary
      : undefined,
    totalStoryCount: typeof raw.totalStoryCount === "number" ? raw.totalStoryCount : undefined,
  };
}

function fallbackUsGovernanceFromStories(stories: UserStory[]): UsGovernance {
  const qs = stories.map((s) => s.quality).filter((n): n is number => typeof n === "number");
  const overallScore = qs.length ? clampScore(qs.reduce((a, b) => a + b, 0) / qs.length) : 0;
  return {
    overallScore,
    passThreshold: 70,
    subMetrics: {
      prdEpicCoverage: overallScore,
      acQuality: overallScore,
      investScore: overallScore,
      clarityScore: overallScore,
    },
  };
}

export async function runStories(
  epics: Epic[],
  config?: { grounded: boolean; feStoriesOnly: boolean },
  prdSections?: PrdSection[] | null
): Promise<{ stories: UserStory[]; usGovernance: UsGovernance | null }> {

  // Build a flat feature-to-epic index so we can re-map after generation
  // feature.id like "us101" → strip to "101" → "US-101"
  const featureIdToStoryId = new Map<string, string>();
  const featureIdToEpicId = new Map<string, string>();
  epics.forEach((epic) => {
    (epic.features || []).forEach((feat: any) => {
      const rawId = (feat.id || "").replace(/^us/i, "");
      const storyId = rawId ? `US-${rawId}` : "";
      featureIdToStoryId.set(feat.id, storyId);
      featureIdToEpicId.set(feat.id, epic.id);
    });
  });

  const featureTypes = featureStoryTypesInEpicOrder(epics);

  const payload: Record<string, unknown> = {
    epics,
    grounded: config?.grounded ?? true,
    fe_only: config?.feStoriesOnly ?? false,
  };
  if (prdSections?.length) {
    payload.prd_sections = prdSections.map((s) => ({ id: s.id, title: s.title, content: s.content }));
  }

  // Always single-call (no batching) to preserve epicId mapping integrity
  const storyResult = await callAgent("story_generator", payload, EXTENDED_TIMEOUT_MS);

  const rawStories: any[] = storyResult.stories || [];
  let allStories = mapStoryResults(rawStories, featureTypes);
  assignStoryTypesFromEpics(allStories, epics);

  if (config?.feStoriesOnly) {
    allStories = allStories
      .map((s, i) => ({ s, i }))
      .filter(({ s, i }) => effectiveStoryType(s, i, featureTypes) === "FE")
      .map(({ s }) => {
        s.type = "FE";
        return s;
      });
  }

  // Re-assign IDs sequentially (US-101, US-102...) but preserve epicId
  // Also: ensure every feature that has no matching story gets a placeholder
  const storyIdSet = new Set<string>();
  allStories.forEach((s, i) => {
    s.id = `US-${String(101 + i)}`;
    storyIdSet.add(s.epicId);
  });

  let usGovernance = parseUsGovernance(storyResult.us_governance);
  if (!usGovernance && allStories.length > 0) {
    usGovernance = fallbackUsGovernanceFromStories(allStories);
    console.warn("[runStories] us_governance missing from agent; using story quality fallback");
  }

  return { stories: allStories, usGovernance };
}

function mapStoryResults(rawStories: any[], featureTypes?: UserStoryType[]): UserStory[] {
  return rawStories.map((s: any, i: number) => ({
    id: s.id || `US-${String(100 + i + 1)}`,
    epicId: s.epicId || s.epic_id || "",
    title: s.title || `Story ${i + 1}`,
    asA: s.asA || s.as_a || "User",
    iWant: s.iWant || s.i_want || "",
    soThat: s.soThat || s.so_that || "",
    ac: (s.ac || s.acceptance_criteria || []).map((ac: any, acIdx: number) => {
      if (typeof ac === 'string') return ac;
      return {
        id: ac.id || `AC-${String(acIdx + 1).padStart(2, '0')}`,
        title: ac.title || '',
        type: ac.type || 'positive',
        given: ac.given || '',
        when: ac.when || '',
        then: ac.then || '',
      };
    }),
    confidence: s.confidence ?? s.quality_score ?? 80,
    quality: s.quality ?? s.quality_score ?? 80,
    type: featureTypes?.[i] ?? (s.type as UserStoryType | undefined),
  }));
}

/**
 * Set each story's `type` from its epic's feature list order (FE |, BE |, … prefixes on feature names).
 * Story generator strips those prefixes from titles but output order is one story per feature — this
 * keeps Structuring / Epic List labels aligned with Stories & ACs.
 */
function assignStoryTypesFromEpics(stories: UserStory[], epics: Epic[]): void {
  const typesByEpic = new Map<string, UserStoryType[]>();
  for (const epic of epics) {
    const types = (epic.features || []).map((f: any) => {
      const n = typeof f === "object" ? f.name : String(f);
      return storyTypeFromFeatureName(n) ?? "FE";
    });
    typesByEpic.set(epic.id, types);
  }
  const idxByEpic = new Map<string, number>();
  for (const s of stories) {
    const types = typesByEpic.get(s.epicId);
    if (!types?.length) continue;
    const i = idxByEpic.get(s.epicId) ?? 0;
    if (i < types.length) {
      s.type = types[i];
      idxByEpic.set(s.epicId, i + 1);
    } else if (!s.type) {
      s.type = "FE";
    }
  }
}

export async function runJiraSync(
  projectName: string,
  epics: Epic[],
  stories: UserStory[]
): Promise<{ jiraPayload: JiraPayload }> {
  const result = await callAgent("jira_sync", {
    project_name: projectName,
    epics,
    stories,
    test_cases: [],
    qa_governance: {},
  });

  const jiraPayload: JiraPayload = {
    projectKey: result.projectKey || projectName.replace(/\s+/g, "").substring(0, 4).toUpperCase(),
    issues: result.issues || [],
    syncStatus: result.syncStatus || "pending",
  };

  return { jiraPayload };
}

export async function runRefineQuality(
  sections: PrdSection[],
  clarification: string,
  domain?: string,
  extractedText?: string,
  previousScore?: number,
  clarificationRound?: number,
  autoGenerateAssets?: boolean,
  pendingClarifications?: any[]
): Promise<{
  prdSections: PrdSection[];
  qualityData: { qualityScore: number; clarity: string; completeness: string; warnings: string[]; clarifications: any[]; suggestions: any[] };
}> {
  // If clarification contains answers OR accepted suggestions, first update the PRD sections using structuring agent
  // Then run quality check on the updated sections
  let updatedSections = sections;
  const hasClarificationAnswers = clarification && clarification.includes("Answer:");
  const hasAcceptedSuggestions = clarification && clarification.includes("USER ACCEPTED SUGGESTIONS");

  if (hasClarificationAnswers || hasAcceptedSuggestions) {
    // Use structuring agent to incorporate changes into the PRD
    const updatePrompt = hasAcceptedSuggestions
      ? `APPLY THE FOLLOWING SUGGESTIONS to improve the PRD sections.

CURRENT PRD SECTIONS:
${sections.map(s => `[${s.id}] ${s.title}:\n${s.content}`).join('\n\n')}
${extractedText ? `\nORIGINAL PRD / SOURCE MATERIAL (use this to find real details like author, dates, versions, names, etc.):\n${extractedText}\n` : ''}
${clarification}

INSTRUCTIONS:
- For each accepted suggestion, find the relevant section(s) and ADD or ENHANCE the content
- If a section is currently empty or missing content, GENERATE meaningful content based on the suggestion
- IMPORTANT: When filling in missing details (author, date, version, status, names, etc.), FIRST look in the ORIGINAL PRD / SOURCE MATERIAL above for the real values. Only generate plausible defaults if the original source does not contain them.
- Keep all existing content intact unless the suggestion explicitly asks to change it
- Return ALL 13 sections with their updated content
- Be specific and detailed when generating new content

Return ONLY valid JSON with the updated sections.`
      : `UPDATE THE PRD SECTIONS based on the following clarification answers.

CURRENT PRD SECTIONS:
${sections.map(s => `[${s.id}] ${s.title}:\n${s.content}`).join('\n\n')}
${extractedText ? `\nORIGINAL PRD / SOURCE MATERIAL (reference this for any factual details):\n${extractedText}\n` : ''}
${clarification}

INSTRUCTIONS:
- For each clarification answer, find the relevant section and UPDATE its content to incorporate the specific answer
- Replace vague terms with the specific values provided in the answers
- When real details exist in the ORIGINAL PRD / SOURCE MATERIAL, use those values instead of generic placeholders
- Keep all other content intact
- Return ALL sections with their updated content
- Do NOT add new sections, only update existing ones

Return ONLY valid JSON with the updated sections.`;

    try {
      const structPayload: any = { prd_text: updatePrompt };
      if (domain) structPayload.domain = domain;
      const structResult = await callAgent("structuring", structPayload);
      if (structResult.sections && structResult.sections.length > 0) {
        // Map updated content back to original sections
        updatedSections = sections.map((orig) => {
          const match = structResult.sections.find(
            (s: any) => s.id === orig.id || s.title?.toLowerCase().includes(orig.title?.toLowerCase()?.substring(0, 20))
          );
          if (match && match.content) {
            return { ...orig, content: match.content };
          }
          return orig;
        });
      }
    } catch (e) {
      console.warn("Failed to update sections with clarifications, proceeding with quality check:", e);
    }
  }

  // Now run quality check on the (potentially updated) sections
  const effectiveClarification =
    (clarification || "").trim() ||
    "No additional clarification. Please re-evaluate the quality of the current PRD sections.";

  // Strip JSON-style quotes from s1 so quality agent reads values as filled, not blank
  const sectionsForQuality = updatedSections.map(s => {
    if (s.id !== 's1') return s;
    const normalized = s.content.replace(/:\s*"([^"]+)"/g, ': $1').replace(/:\s*""/g, ': ');
    return { ...s, content: normalized };
  });

  const qPayload: any = { sections: sectionsForQuality, clarification: effectiveClarification };
  if (domain) qPayload.domain = domain;

  if (clarificationRound !== undefined) {
    qPayload.clarification_round = clarificationRound;
  }
  if (autoGenerateAssets !== undefined) {
    qPayload.auto_generate_assets = autoGenerateAssets;
  }
  if (pendingClarifications && pendingClarifications.length > 0) {
    qPayload.pending_clarifications = pendingClarifications;
  }

  // Pass previous score so the quality agent knows the baseline
  if (previousScore !== undefined) {
    qPayload.previous_score = previousScore;
  }

  // Tell quality agent which suggestions were applied so it doesn't regenerate them
  if (hasAcceptedSuggestions) {
    qPayload.applied_suggestions = clarification;
  }

  const qResult = await callAgent("prd_quality", qPayload);

  // Ensure score doesn't drop when suggestions/clarifications were applied
  let finalScore = qResult.quality_score ?? qResult.qualityScore ?? 0;
  if ((hasClarificationAnswers || hasAcceptedSuggestions) && previousScore !== undefined && finalScore < previousScore) {
    // Score should not drop when user applies improvements. Use at least the previous score.
    finalScore = Math.max(previousScore, finalScore);
    console.log(`[refineQuality] Score floor applied: agent returned ${qResult.quality_score ?? qResult.qualityScore}, using ${finalScore} (previous: ${previousScore})`);
  }

  return {
    prdSections: updatedSections,
    qualityData: {
      qualityScore: finalScore,
      clarity: qResult.clarity ?? "Unknown",
      completeness: qResult.completeness ?? "Unknown",
      warnings: qResult.warnings ?? [],
      clarifications: qResult.clarifications ?? [],
      suggestions: qResult.suggestions ?? [],
    },
  };
}

export async function runRefineSectionWithPrompt(
  sections: PrdSection[],
  sectionId: string,
  prompt: string,
  domain?: string,
  extractedText?: string,
  screenshotDataUrls?: string[]
): Promise<{
  prdSections: PrdSection[];
  qualityData: { qualityScore: number; clarity: string; completeness: string; warnings: string[]; clarifications: string[]; suggestions: any[] };
}> {
  // Mandatory section titles for fallback when section doesn't exist in stored data
  const MANDATORY_TITLES: Record<string, string> = {
    s1: '1. Document Header', s2: '2. Executive Summary', s3: '3. Problem Statement (AS-IS)',
    s4: '4. Solution (TO-BE)', s5: '5. Goals & Success Metrics', s6: '6. Scope (In/Out)',
    s7: '7. User Personas', s8: '8. Functional Requirements', s9: '9. Non-Functional Requirements',
    s10: '10. User Flows & Wireframes', s11: '11. Dependencies', s12: '12. Risks & Mitigation',
    s13: '13. Compliance & Legal',
  };

  // ─── Special handling for s15 (UI Design Foundation) ───────────────────────
  // The structuring agent always outputs s1–s14 only. For s15 we reuse the s14
  // slot in the request (giving it a UI-foundation framing) so the agent fills
  // it with the right content, then we relabel the result back to s15.
  if (sectionId === 's15') {
    const contextSections = sections.filter(s => s.id !== 's15');
    // Derive domain-appropriate color/font defaults for fallback.
    // domainDefaults keys are canonical identifiers; domainAliases maps common
    // domain name fragments → canonical key so "fintech", "banking", "insurance"
    // all resolve to "bfsi" correctly.
    const domainDefaults: Record<string, { colors: string; font: string; theme: string; designSystem: string }> = {
      default: { colors: '#2563EB (primary blue), #1E40AF (dark blue)', font: 'Inter', theme: 'Light', designSystem: 'shadcn/ui or tailwind components' },
      travel: { colors: '#0284C7 (sky blue), #0EA5E9 (light blue)', font: 'Inter or Poppins', theme: 'Light', designSystem: 'shadcn/ui' },
      bfsi: { colors: '#1E3A5F (navy), #D4AF37 (gold)', font: 'Inter', theme: 'Light', designSystem: 'Material UI or Ant Design' },
      healthcare: { colors: '#16A34A (green), #065F46 (dark green)', font: 'Roboto', theme: 'Light', designSystem: 'Material UI' },
      retail: { colors: '#E11D48 (rose), #F59E0B (amber)', font: 'Poppins', theme: 'Light', designSystem: 'shadcn/ui' },
      saas: { colors: '#7C3AED (violet), #4F46E5 (indigo)', font: 'Inter', theme: 'Both', designSystem: 'shadcn/ui or Radix' },
      logistics: { colors: '#F97316 (orange), #1E3A5F (dark navy)', font: 'Inter', theme: 'Light', designSystem: 'shadcn/ui' },
      edtech: { colors: '#8B5CF6 (purple), #3B82F6 (blue)', font: 'Poppins', theme: 'Light', designSystem: 'shadcn/ui or Chakra' },
    };
    // Aliases: map common name fragments to a canonical domainDefaults key
    const domainAliases: Record<string, string> = {
      fintech: 'bfsi', banking: 'bfsi', finance: 'bfsi', insurance: 'bfsi',
      'financial services': 'bfsi', payments: 'bfsi',
      hotel: 'travel', hospitality: 'travel', airline: 'travel', tourism: 'travel',
      ecommerce: 'retail', shopping: 'retail', marketplace: 'retail',
      'supply chain': 'logistics', transport: 'logistics', shipping: 'logistics',
      education: 'edtech', learning: 'edtech', lms: 'edtech',
      hospital: 'healthcare', pharma: 'healthcare', medical: 'healthcare', clinic: 'healthcare',
      b2b: 'saas', enterprise: 'saas', platform: 'saas',
    };
    const dLower = (domain || '').toLowerCase();
    // 1. exact key match  2. alias match  3. substring key match  4. default
    const resolvedKey =
      (dLower in domainDefaults ? dLower : null) ||
      (Object.keys(domainAliases).find(alias => dLower.includes(alias))
        ? domainAliases[Object.keys(domainAliases).find(alias => dLower.includes(alias))!]
        : null) ||
      (Object.keys(domainDefaults).find(k => dLower.includes(k))) ||
      'default';
    const defaults = domainDefaults[resolvedKey] || domainDefaults['default'];

    // ─── If screenshots exist, route through Structuring agent for vision-based design extraction ───
    let visionDesignContext = '';
    const screenshotsToAnalyze = (screenshotDataUrls || []).slice(0, 5); // max 5 screenshots
    if (screenshotsToAnalyze.length > 0) {
      try {
        console.log(`[s15] Sending ${screenshotsToAnalyze.length} screenshot(s) to Structuring agent for design extraction...`);
        // Build screenshot attachments for the agent's /extract endpoint
        const screenshotAtts = screenshotsToAnalyze.map((dataUrl, i) => ({
          name: `ui-screenshot-${i + 1}.png`,
          type: 'screenshot',
          content: dataUrl,
        }));
        const designContext = 'DESIGN ANALYSIS MODE: Perform a comprehensive pixel-level UI design audit. Extract EVERY visual detail: (1) Full color system — primary brand colors, secondary palette, background colors, text colors, border/divider colors, status/semantic colors (success/error/warning/info), interactive state colors (hover/active/disabled) — all as exact hex codes. (2) Typography — font style, heading hierarchy with weights and sizes, body text, label/caption styles. (3) Layout — overall structure, top navigation bar details, sidebar/left nav details, content zone breakdown, spacing patterns. (4) All component types visible — buttons (all states), cards/panels, form inputs, data tables, badges/chips, icons (library style), avatars, charts/gauges, notifications/alerts, modals, search bars, dropdowns, tabs, breadcrumbs. (5) Brand identity — logo placement and colors, brand name/wordmark, theme mode (light/dark). (6) Screen purpose and key user actions. Be extremely specific with hex codes — estimate actual colors from the image, never use generic defaults.';
        const agentResult = await callAgent(
          'structuring',
          { attachments: screenshotAtts, project_context: designContext },
          300_000, // 5 min timeout — 5 high-res screenshots through Vision can take >2 min
          '/extract'
        );
        // Route results by image_category:
        // • ui_screen / wireframe → visionDesignContext (feeds s15 design tokens)
        // • diagram / table / other → requirementsTexts (feeds PRD extraction context)
        // This prevents flowchart/ERD images from corrupting design color extraction,
        // and ensures their requirement content isn't lost.
        const designTexts: string[] = [];
        const requirementsTexts: string[] = [];
        if (Array.isArray(agentResult.results)) {
          for (const r of agentResult.results) {
            const text = r.extracted_text?.trim();
            if (!text) continue;
            const cat: string = r.image_category || 'unknown';
            if (cat === 'ui_screen' || cat === 'wireframe') {
              designTexts.push(text);
              console.log(`[s15] ${r.name}: classified as '${cat}' → used for design extraction`);
            } else {
              requirementsTexts.push(`[From: ${r.name} (${cat})]\n${text}`);
              console.log(`[s15] ${r.name}: classified as '${cat}' → routed to requirements context`);
            }
          }
        } else if (agentResult.combined_text?.trim()) {
          // Fallback: no per-result metadata — treat as design
          designTexts.push(agentResult.combined_text.trim());
        }
        if (designTexts.length > 0) {
          visionDesignContext = designTexts.join('\n\n');
          // Cap at 30K chars (~7500 tokens) so the combined s15 prompt stays within
          // model context limits even when 5 high-res screenshots are analyzed.
          if (visionDesignContext.length > 30_000) {
            visionDesignContext = visionDesignContext.substring(0, 30_000) + '\n[design extraction truncated — first 30K chars used]';
          }
          console.log(`[s15] Design extraction complete (${visionDesignContext.length} chars from ${designTexts.length} UI screen(s))`);
        }
        // Requirement diagrams/tables → inject into the extractedText so the
        // PRD structuring LLM can use them (persisted as supplementaryScreenshotText).
        if (requirementsTexts.length > 0) {
          const reqText = requirementsTexts.join('\n\n');
          console.log(`[s15] ${requirementsTexts.length} non-UI screenshot(s) routed to requirements context (${reqText.length} chars)`);
          // Attach to the existing extractedText that feeds the structuring prompt
          (sections as any).__supplementaryScreenshotText = reqText;
        }
      } catch (err: any) {
        console.warn(`[s15] Design extraction via agent failed: ${err.message} — falling back to text-only`);
      }
    }

    const visionBlock = visionDesignContext
      ? `\n\nDESIGN ANALYSIS FROM SCREENSHOTS (use these EXACT colors and styles — do NOT override with generic defaults):\n${visionDesignContext}\n\nIMPORTANT: The colors and design details above were extracted by analyzing the actual uploaded screenshots. Use these EXACT hex codes for Primary/Secondary Brand Colors. Do NOT substitute generic domain defaults when screenshot analysis provides specific values.`
      : '';

    const uiFoundationPayload: any = {
      prd_text: `You are generating a UI Design Foundation section for a PRD.

USER INSTRUCTION: ${prompt}

SECTION TO POPULATE (id: s14, title: "14. UI Design Foundation"):
Extract or infer from the source material the following fields.
IMPORTANT: Do NOT output "TBD" for any field. If the information is not in the documents, make a domain-appropriate inference or suggest a sensible default. Always give a concrete value.

Extract or infer EVERY possible UI design detail from the source material. Organize output as a table with columns: Field | Extracted from documents | Recommended default / inferred value.

Cover ALL of the following fields — never leave a field blank, always provide a concrete value:

**BRAND IDENTITY**
1. Brand Name — extract from documents or use the project name
2. Logo — describe placement, type (image/text/combined), colors; if not mentioned write "Not specified — to be provided by design team"
3. Brand Wordmark / Tagline — if visible or mentioned

**COLOR SYSTEM** (always provide hex codes — infer from screenshot analysis or domain defaults)
4. Primary Brand Colors — dominant accent/action colors as hex codes
5. Secondary / Supporting Colors — sidebar, card, chip colors as hex codes
6. Background Colors — page background, card background, sidebar background, modal overlay — hex for each
7. Text Colors — heading, body, muted/secondary, placeholder, disabled — hex for each
8. Border / Divider Colors — input borders, table borders, card borders — hex
9. Status / Semantic Colors — Success (green hex), Error (red hex), Warning (amber hex), Info (blue hex), any badge/chip colors
10. Interactive State Colors — hover, active, focus, disabled — hex where extractable

**TYPOGRAPHY**
11. Font Family — primary font; if not specified recommend: ${defaults.font}
12. Heading Style — weight (bold/semi-bold), size hierarchy, color
13. Body Text Style — weight, size, line-height character
14. Label / Caption Style — uppercase labels? letter-spacing? small captions?

**LAYOUT & NAVIGATION**
15. Overall Layout Pattern — top nav + sidebar? Centered? Full-width? Column count?
16. Top Navigation Bar — background color, height, elements (logo, search, avatar, notifications)
17. Sidebar / Left Nav — background color, active item style, icon style, width
18. Content Zone Structure — KPI cards, data tables, form panels — describe each present
19. Spacing Scale — tight (4-8px) / medium (16px) / generous (24-32px)

**COMPONENTS**
20. Button Styles — primary (color, border-radius, text), secondary, ghost/outline, disabled
21. Card / Panel Style — shadow level, border-radius, border color, background
22. Form / Input Style — border style, border-radius, label position, focus color
23. Data Table Style — header color, row striping, border, hover state
24. Badges / Status Chips — shape (pill/square), color per status type, text color
25. Icon Library — Material outlined/filled, Heroicons, Font Awesome, custom? Describe style
26. Avatar Style — initials or photo, shape (circle/square), background color
27. Charts / Gauges — types present, fill color, track color
28. Notifications / Alerts — toast/inline/banner, background, icon style
29. Search Bar — width, background, border, icon position
30. Dropdown / Select — border, arrow style, option hover color
31. Tabs — active indicator color, inactive style

**DESIGN SYSTEM & DELIVERY**
32. Design System or Component Library — if not specified recommend: ${defaults.designSystem}
33. Target Devices — infer from platform context
34. Theme Mode — Light / Dark / Both — extract from screenshot or documents
35. Style Guides or Figma Assets — "Not provided in documents — to be supplied by design team"

**DESIGN LANGUAGE**
36. Overall Design Language — one-line: Modern/Minimal/Enterprise/Playful/Corporate + key characteristics
37. Navigation Style — describe top bar + sidebar/tab pattern
38. Component Corner Radius — 0px/4px/8px/fully rounded — estimate from visible components
39. Shadow / Elevation Style — flat/subtle/elevated cards
40. Additional UI Notes — any unique patterns, accessibility indicators, or notable design choices

For every field, clearly distinguish between (a) extracted from documents/screenshots and (b) recommended default.
${visionBlock}

OTHER SECTIONS FOR CONTEXT:
${contextSections.slice(0, 8).map(s => `[${s.title}]: ${(s.content || '').slice(0, 500)}`).join('\n\n')}

${extractedText ? `SOURCE DOCUMENTS:\n${extractedText.slice(0, 4000)}` : ''}
${(sections as any).__supplementaryScreenshotText ? `\nREQUIREMENT DIAGRAMS / TABLES FROM SCREENSHOTS:\n${((sections as any).__supplementaryScreenshotText as string).slice(0, 6000)}` : ''}

Return sections as a JSON array. Put the UI Design Foundation content in section with id "s14".`,
      domain: domain || 'general',
    };

    const uiResult = await callAgent("structuring", uiFoundationPayload);
    const uiContent =
      uiResult.sections?.find((s: any) => s.id === 's14')?.content ||
      uiResult.content ||
      '';

    if (!uiContent) throw new Error('UI Design Foundation generation failed. Please retry.');

    const newS15: PrdSection = {
      id: 's15',
      title: '15. UI Design Foundation',
      content: uiContent,
    };
    const finalSections: PrdSection[] = [...sections.filter(s => s.id !== 's15'), newS15];

    const qResult = await callAgent("prd_quality", { sections: finalSections });
    return {
      prdSections: finalSections,
      qualityData: {
        qualityScore: qResult.quality_score ?? qResult.qualityScore ?? 0,
        clarity: qResult.clarity ?? "Unknown",
        completeness: qResult.completeness ?? "Unknown",
        warnings: qResult.warnings ?? [],
        clarifications: qResult.clarifications ?? [],
        suggestions: qResult.suggestions ?? [],
      },
    };
  }
  // ─── End s15 special handling ───────────────────────────────────────────────

  let targetSection = sections.find((s) => s.id === sectionId);

  // If section not found, create a placeholder so AI can generate content for it
  if (!targetSection) {
    targetSection = { id: sectionId, title: MANDATORY_TITLES[sectionId] || sectionId, content: '', tags: [] } as PrdSection;
    sections = [...sections, targetSection];
  }

  const sectionContent = targetSection.content?.trim()
    ? `Current content:\n${targetSection.content}`
    : `(This section is currently EMPTY — generate appropriate content based on the user instruction and the context from other sections.)`;

  const structPayload: any = {
    prd_text: `You are refining a specific section of a PRD document.

SECTION TO MODIFY (ID: ${sectionId}, Title: ${targetSection.title}):
${sectionContent}

USER INSTRUCTION: ${prompt}

OTHER SECTIONS FOR CONTEXT (do NOT modify these):
${sections.filter((s) => s.id !== sectionId).map((s) => `[${s.title}]: ${s.content}`).join("\n\n")}
${extractedText ? `\nORIGINAL PRD / SOURCE MATERIAL (reference this for factual details like names, dates, versions, etc.):\n${extractedText}` : ''}

Return ALL sections as a JSON array with IDs s1 through s13. Keep every section that was provided. Only modify the section with ID "${sectionId}" based on the user instruction. Return the modified section with improved content that incorporates the user's prompt while preserving the original meaning and structure where appropriate.`,
  };
  if (domain) structPayload.domain = domain;
  const structResult = await callAgent("structuring", structPayload);

  const rawSections = structResult.sections || [];
  let updatedSections: PrdSection[];

  if (rawSections.length > 0) {
    updatedSections = sections.map((orig) => {
      const origTitleNorm = orig.title?.toLowerCase()?.replace(/^\d+\.\s*/, '')?.substring(0, 15) || '';
      const match = rawSections.find(
        (s: any) => s.id === orig.id || s.title?.toLowerCase()?.replace(/^\d+\.\s*/, '')?.substring(0, 15)?.includes(origTitleNorm)
      );
      if (match && (match.id === sectionId || orig.id === sectionId)) {
        return { ...orig, content: match.content || orig.content };
      }
      return orig;
    });
  } else if (structResult.content || structResult.text) {
    updatedSections = sections.map((s) =>
      s.id === sectionId ? { ...s, content: structResult.content || structResult.text } : s
    );
  } else {
    updatedSections = sections;
  }

  const qResult = await callAgent("prd_quality", { sections: updatedSections });
  const qualityData = {
    qualityScore: qResult.quality_score ?? qResult.qualityScore ?? 0,
    clarity: qResult.clarity ?? "Unknown",
    completeness: qResult.completeness ?? "Unknown",
    warnings: qResult.warnings ?? [],
    clarifications: qResult.clarifications ?? [],
    suggestions: qResult.suggestions ?? [],
  };

  return { prdSections: updatedSections, qualityData };
}

/** Refine a single epic using AI (called from Step 4 AI Edit) */
export async function runRefineEpic(
  epics: Epic[],
  epicId: string,
  prompt: string
): Promise<{ epics: Epic[] }> {
  const targetEpic = epics.find((e) => e.id === epicId);
  if (!targetEpic) throw new Error(`Epic ${epicId} not found`);

  const result = await callAgent("decomposition", {
    sections: [],
    domain: "general",
    refine: true,
    epic_to_refine: {
      id: targetEpic.id,
      name: targetEpic.name,
      epic_definition: targetEpic.epic_definition || "",
      priority: targetEpic.priority,
      features: targetEpic.features,
    },
    user_instruction: prompt,
    all_epics_context: epics.map((e) => ({ id: e.id, name: e.name })),
  });

  // The agent returns the refined epic; merge it back
  const refinedEpicRaw = result.epics?.[0] || result.epic;
  if (!refinedEpicRaw) throw new Error("Agent did not return a refined epic");

  const refinedEpic: Epic = {
    id: epicId,
    name: refinedEpicRaw.name || targetEpic.name,
    epic_definition:
      typeof refinedEpicRaw.epic_definition === "string" && refinedEpicRaw.epic_definition.trim()
        ? refinedEpicRaw.epic_definition
        : targetEpic.epic_definition || "",
    priority: refinedEpicRaw.priority || targetEpic.priority,
    features: (refinedEpicRaw.features || []).map((f: any, j: number) => {
      if (typeof f === "string") {
        return { id: `FEAT-${epicId}-${String(j + 1).padStart(3, "0")}`, name: f };
      }
      return {
        id: f.id || `FEAT-${epicId}-${String(j + 1).padStart(3, "0")}`,
        name: f.name || f.title || String(f),
      };
    }),
  };

  const updatedEpics = epics.map((e) => (e.id === epicId ? refinedEpic : e));
  return { epics: updatedEpics };
}

/** Generate an AI-powered feature title from user's free-text description */
export async function runGenerateFeatureTitle(
  epicContext: { name: string; features: { id: string; name: string }[] },
  userDescription: string
): Promise<{ featureTitle: string }> {
  const result = await callAgent("decomposition", {
    generate_feature_title: true,
    user_description: userDescription,
    epic_context: epicContext,
  }, 30_000); // 30s timeout — this is a lightweight call

  return { featureTitle: result.feature_title || userDescription.trim().substring(0, 60) };
}

/** Refine a single user story using AI (called from Step 5 AI Edit) */
export async function runRefineStory(
  stories: UserStory[],
  storyId: string,
  prompt: string
): Promise<{ stories: UserStory[] }> {
  const targetStory = stories.find((s) => s.id === storyId);
  if (!targetStory) throw new Error(`Story ${storyId} not found`);

  const result = await callAgent("story_generator", {
    epics: [],
    refine: true,
    story_to_refine: {
      id: targetStory.id,
      epicId: targetStory.epicId,
      title: targetStory.title,
      asA: targetStory.asA,
      iWant: targetStory.iWant,
      soThat: targetStory.soThat,
      ac: targetStory.ac,
    },
    user_instruction: prompt,
  });

  const refinedRaw = result.stories?.[0] || result.story;
  if (!refinedRaw) throw new Error("Agent did not return a refined story");

  const refinedStory: UserStory = {
    id: storyId,
    epicId: targetStory.epicId,
    title: refinedRaw.title || targetStory.title,
    asA: refinedRaw.asA || refinedRaw.as_a || targetStory.asA,
    iWant: refinedRaw.iWant || refinedRaw.i_want || targetStory.iWant,
    soThat: refinedRaw.soThat || refinedRaw.so_that || targetStory.soThat,
    ac: refinedRaw.ac || refinedRaw.acceptance_criteria || targetStory.ac,
    confidence: refinedRaw.confidence ?? refinedRaw.quality_score ?? targetStory.confidence,
    quality: refinedRaw.quality ?? refinedRaw.quality_score ?? targetStory.quality,
    type: targetStory.type,
  };

  const updatedStories = stories.map((s) => (s.id === storyId ? refinedStory : s));
  return { stories: updatedStories };
}

/** Push epics & stories to real Jira Cloud (optional test cases preserved for empty payload). */
export async function pushToJira(
  projectName: string,
  projectDescription: string,
  epics: Epic[],
  stories: UserStory[],
  jiraProjectKey?: string,
  previouslyPushedEpics: Record<string, string> = {},
  previouslyPushedStories: Record<string, string> = {},
  previouslyPushedTestCases: Record<string, string> = {},
  jiraBaseUrl?: string,
): Promise<{
  projectKey: string;
  projectUrl: string;
  createdIssues: { key: string; summary: string; type: string; status: string; error?: string; localId?: string }[];
  epicCount: number;
  storyCount: number;
  testCaseCount: number;
  failedCount: number;
  syncStatus: string;
}> {
  const url = `${getAgentBaseUrl('jira_sync')}/push`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS * 3); // longer timeout for many API calls

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        project_name: projectName,
        project_description: projectDescription,
        ...(jiraProjectKey?.trim()
          ? { project_key: jiraProjectKey.trim().toUpperCase() }
          : {}),
        ...(jiraBaseUrl?.trim()
          ? { jira_base_url: jiraBaseUrl.trim().replace(/\/$/, "") }
          : {}),
        epics,
        stories,
        test_cases: [],
        previously_pushed_epics: previouslyPushedEpics,
        previously_pushed_stories: previouslyPushedStories,
        previously_pushed_test_cases: previouslyPushedTestCases,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`Jira push failed ${res.status}: ${errBody}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Regenerate PRD with user requirements - re-runs structuring agent with existing content as context */
export async function runRegeneratePrd(
  existingSections: PrdSection[],
  userRequirements: string,
  projectContext?: { name: string; domain: string; platform: string }
): Promise<{
  prdSections: PrdSection[];
  qualityData: { qualityScore: number; clarity: string; completeness: string; warnings: string[]; clarifications: string[]; suggestions: any[] };
}> {
  // Build the regeneration prompt with existing content and user requirements
  const existingContent = existingSections
    .map((s) => `[${s.title}]:\n${s.content}`)
    .join("\n\n");

  const regenerationPrompt = `REGENERATION REQUESTED:

USER REQUIREMENTS/FEEDBACK:
${userRequirements}

EXISTING PRD CONTENT (use as context and base):
${existingContent}

PROJECT CONTEXT:
${projectContext?.name ? `Project: ${projectContext.name}` : ""}
${projectContext?.domain ? `Domain: ${projectContext.domain}` : ""}
${projectContext?.platform ? `Platform: ${projectContext.platform}` : ""}

INSTRUCTIONS:
Based on the user's requirements, regenerate and improve the PRD. Keep relevant existing content but incorporate the user's feedback and requirements. Output a complete, refined PRD with all sections.`;

  const structPayload: Record<string, string> = { prd_text: regenerationPrompt };
  if (projectContext) {
    structPayload.project_name = projectContext.name;
    structPayload.domain = projectContext.domain;
    structPayload.platform = projectContext.platform;
  }

  const structResult = await callAgent("structuring", structPayload);
  const sections: PrdSection[] = (structResult.sections || []).map((s: any, i: number) => ({
    id: s.id || `SEC-${String(i + 1).padStart(3, "0")}`,
    title: s.title || `Section ${i + 1}`,
    content: s.content || "",
    tags: s.tags || [],
  }));

  // Run quality check on the new sections
  let qualityData = {
    qualityScore: 0,
    clarity: "Pending",
    completeness: "Pending",
    warnings: [] as string[],
    clarifications: [] as string[],
    suggestions: [] as any[],
  };
  try {
    const qResult = await callAgent("prd_quality", {
      sections,
      domain: projectContext?.domain || "",
    });
    qualityData = {
      qualityScore: qResult.quality_score ?? qResult.qualityScore ?? 0,
      clarity: qResult.clarity ?? "Unknown",
      completeness: qResult.completeness ?? "Unknown",
      warnings: qResult.warnings ?? [],
      clarifications: qResult.clarifications ?? [],
      suggestions: qResult.suggestions ?? [],
    };
  } catch (e) {
    console.warn("PRD quality agent unavailable, skipping:", e);
  }

  return { prdSections: sections, qualityData };
}

/** Check all agent health status */
export async function checkAgentHealth(): Promise<Record<AgentName, boolean>> {
  const results: Partial<Record<AgentName, boolean>> = {};
  const names = Object.keys(PORTS) as AgentName[];
  await Promise.all(
    names.map(async (name) => {
      results[name] = await isAgentHealthy(name);
    })
  );
  return results as Record<AgentName, boolean>;
}

// ─── US Quality Assessment ─────────────────────────────────────────────────
export interface USQAAssessPayload {
  projectName: string;
  domain: string;
  platform: string;
  description: string;
  excelContent: string;      // base64-encoded Excel file
  excelName: string;
  prdContent: string | null; // base64-encoded PRD file (optional)
  prdName: string | null;
}

export async function runUSQAAssessment(payload: USQAAssessPayload): Promise<unknown> {
  const baseUrl = getAgentBaseUrl("structuring");
  const url = `${baseUrl}/assess-stories`;
  console.log(`[USQA] calling ${url}`);

  await waitForAgent("structuring");

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), EXTENDED_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Structuring agent /assess-stories returned ${response.status}: ${text}`);
    }
    return await response.json();
  } catch (err: any) {
    clearTimeout(timeoutId);
    if (err.name === "AbortError") {
      throw new Error("USQA assessment timed out (20 min limit exceeded)");
    }
    throw err;
  }
}

/** Proxy SSE from Structuring agent /assess-stories into an Express response. */
export async function streamUSQAAssessment(
  res: import("express").Response,
  payload: USQAAssessPayload,
): Promise<void> {
  const url = `${getAgentBaseUrl("structuring")}/assess-stories`;
  console.log(`[USQA] streaming ${url}`);

  await waitForAgent("structuring");

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), EXTENDED_TIMEOUT_MS);

  try {
    const agentRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!agentRes.ok) {
      const text = await agentRes.text().catch(() => "");
      if (!res.headersSent) {
        let message = text || `Structuring agent returned ${agentRes.status}`;
        if (agentRes.status === 404) {
          message =
            "USQA endpoint not found on Structuring agent. " +
            "Restart agents from repo root: ./stop_agents.sh && ./start_agents.sh";
        } else {
          try {
            const parsed = JSON.parse(text);
            if (parsed?.message) message = parsed.message;
            else if (parsed?.detail) message = String(parsed.detail);
          } catch {
            /* keep raw text */
          }
        }
        res.status(agentRes.status === 404 ? 503 : agentRes.status).json({ message });
      }
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof (res as any).flushHeaders === "function") {
      (res as any).flushHeaders();
    }

    const body = agentRes.body;
    if (!body) {
      if (!res.headersSent) {
        res.status(502).json({ message: "No response body from structuring agent" });
      }
      return;
    }

    const reader = body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(decoder.decode(value, { stream: true }));
    }
    res.end();
  } catch (err: any) {
    clearTimeout(timeoutId);
    const message =
      err.name === "AbortError"
        ? "USQA assessment timed out (20 min limit exceeded)"
        : err.message || "USQA assessment failed";

    if (!res.headersSent) {
      res.status(500).json({ message });
      return;
    }
    try {
      res.write(`data: ${JSON.stringify({ type: "error", message })}\n\n`);
      res.end();
    } catch {
      /* client disconnected */
    }
  }
}

export interface USQARefinePayload {
  storyId: string;
  epicTitle?: string;
  storyTitle?: string;
  originalScore?: number;
  originalAc?: string[];
  currentRewrite?: Record<string, unknown>;
  userPrompt?: string;
  projectName?: string;
  domain?: string;
}

export async function runUSQARefineStory(payload: USQARefinePayload): Promise<unknown> {
  const url = `${getAgentBaseUrl("structuring")}/refine-story`;
  console.log(`[USQA] refine ${url}`);

  await waitForAgent("structuring");

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Structuring agent /refine-story returned ${response.status}: ${text}`);
    }
    return await response.json();
  } catch (err: any) {
    clearTimeout(timeoutId);
    if (err.name === "AbortError") {
      throw new Error("USQA refine-story timed out");
    }
    throw err;
  }
}