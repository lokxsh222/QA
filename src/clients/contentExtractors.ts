/**
 * Content extractors for PDFs, DOCXs, screenshots (OCR via GPT-4o vision), and URLs.
 * All functions are async and return extracted plain text.
 */
import * as cheerio from "cheerio";
import JSZip from "jszip";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";

// ─── Simple concurrency limiter ──────────────────────────────────────────
// Limits concurrent OCR calls to avoid overwhelming the OpenAI API.
function createLimiter(concurrency: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  return <T>(fn: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const run = () => {
        active++;
        fn().then(resolve, reject).finally(() => {
          active--;
          if (queue.length > 0) queue.shift()!();
        });
      };
      if (active < concurrency) run();
      else queue.push(run);
    });
}

const ocrLimiter = createLimiter(3); // max 3 concurrent GPT-4o vision calls

// ─── PDF Extraction ──────────────────────────────────────────────────────

/**
 * Extract text from a base64-encoded PDF data URL.
 * Expects input like "data:application/pdf;base64,JVBERi0xLjQ..."
 */
export async function extractPdfText(base64DataUrl: string): Promise<string> {
  try {
    // Strip the data URL prefix to get raw base64
    const base64 = base64DataUrl.replace(/^data:[^;]+;base64,/, "");
    const buffer = Buffer.from(base64, "base64");
    const parser = new PDFParse({ data: buffer });
    const textResult = await parser.getText();
    return textResult.text?.trim() || "";
  } catch (err: any) {
    console.error(`[contentExtractors] PDF extraction failed: ${err.message}`);
    return "";
  }
}

// ─── PPTX (OOXML) — ZIP of XML; python-pptx path can return empty for some decks ──

/**
 * True if attachment looks like a DOCX (ZIP / OOXML word document).
 */
export function isDocxAttachment(content?: string, fileName?: string): boolean {
  const n = (fileName || "").toLowerCase();
  if (n.endsWith(".docx")) return true;
  if (!content?.startsWith("data:")) return false;
  const semi = content.indexOf(";");
  const mime = semi > 5 ? content.slice(5, semi).toLowerCase() : "";
  return mime.includes("wordprocessingml.document");
}

/**
 * Extract plain text from a base64-encoded DOCX data URL using mammoth.
 * Falls back to empty string on any failure — never throws.
 */
export async function extractDocxText(base64DataUrl: string): Promise<string> {
  try {
    const base64 = base64DataUrl.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
    const buffer = Buffer.from(base64, "base64");
    const result = await mammoth.extractRawText({ buffer });
    const text = (result.value || "").trim();
    console.log(`[contentExtractors] DOCX extracted ${text.length} chars via mammoth`);
    return text;
  } catch (err: any) {
    console.error(`[contentExtractors] DOCX extraction failed: ${err.message}`);
    return "";
  }
}

/** True if attachment looks like a PPTX (ZIP / OOXML presentation). */
export function isPptxAttachment(content?: string, fileName?: string): boolean {
  const n = (fileName || "").toLowerCase();
  if (n.endsWith(".pptx")) return true;
  if (!content?.startsWith("data:")) return false;
  const semi = content.indexOf(";");
  const mime = semi > 5 ? content.slice(5, semi).toLowerCase() : "";
  return mime.includes("presentationml.presentation");
}

/** Decode common XML entities in OOXML text runs. */
function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

/**
 * Extract visible text from a PPTX data URL by reading OOXML parts (DrawingML a:t, chart titles, diagrams).
 * Slides + notes + charts + SmartArt/diagram XML — broader than agent-only paths so large decks keep full word counts.
 * Does not run Vision OCR — image-only slides may still yield little or no text.
 */
export async function extractPptxText(base64DataUrl: string): Promise<string> {
  const MAX_CHARS = 500_000;
  try {
    const base64 = base64DataUrl.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
    const buffer = Buffer.from(base64, "base64");
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) return "";
    const zip = await JSZip.loadAsync(buffer);

    /** All <a:t> runs (DrawingML) + chart literal strings where present */
    function extractTextRuns(xml: string): string[] {
      const out: string[] = [];
      for (const m of xml.matchAll(/<a:t[^>]*>([^<]*)<\/a:t>/g)) {
        const t = decodeXmlEntities(m[1]).replace(/\s+/g, " ").trim();
        if (t) out.push(t);
      }
      // Chart / Excel-style literals (titles, axis labels) — common in data-heavy decks
      for (const m of xml.matchAll(/<c:v[^>]*>([^<]*)<\/c:v>/g)) {
        const t = decodeXmlEntities(m[1]).replace(/\s+/g, " ").trim();
        if (t) out.push(t);
      }
      return out;
    }

    const paths = Object.keys(zip.files).filter((p) => {
      if (p.includes("/_rels/") || p.endsWith(".bin")) return false;
      return (
        /^ppt\/slides\/slide\d+\.xml$/i.test(p) ||
        /^ppt\/notesSlides\/notesSlide\d+\.xml$/i.test(p) ||
        /^ppt\/charts\/chart\d+\.xml$/i.test(p) ||
        /^ppt\/diagrams\/.*\.xml$/i.test(p)
      );
    });

    const slidePaths = paths
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort(
        (a, b) =>
          parseInt(/\d+/.exec(a)?.[0] || "0", 10) - parseInt(/\d+/.exec(b)?.[0] || "0", 10)
      );
    const notePaths = paths
      .filter((p) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/i.test(p))
      .sort(
        (a, b) =>
          parseInt(/\d+/.exec(a)?.[0] || "0", 10) - parseInt(/\d+/.exec(b)?.[0] || "0", 10)
      );
    const otherPaths = paths.filter(
      (p) => !slidePaths.includes(p) && !notePaths.includes(p)
    );

    const parts: string[] = [];
    const pushXml = async (path: string) => {
      const f = zip.file(path);
      if (!f) return;
      const xml = await f.async("string");
      const texts = extractTextRuns(xml);
      if (texts.length) parts.push(texts.join("\n"));
    };

    for (const p of slidePaths) await pushXml(p);
    for (const p of notePaths) await pushXml(p);
    for (const p of otherPaths.sort()) await pushXml(p);

    const joined = parts.join("\n\n").trim();
    return joined.length > MAX_CHARS ? joined.slice(0, MAX_CHARS) : joined;
  } catch (err: any) {
    console.error(`[contentExtractors] PPTX extraction failed: ${err.message}`);
    return "";
  }
}

// ─── URL Scraping ────────────────────────────────────────────────────────

/**
 * Fetch a URL and extract meaningful text from the page body.
 * Strips scripts, styles, nav, footer, and collapses whitespace.
 */
export async function extractUrlText(url: string): Promise<string> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; PhtnAI-Bot/1.0)",
        Accept: "text/html,application/xhtml+xml,*/*",
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      console.warn(`[contentExtractors] URL fetch failed ${res.status}: ${url}`);
      return "";
    }

    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("text/html") && !contentType.includes("text/plain")) {
      console.warn(`[contentExtractors] Skipping non-HTML content-type: ${contentType}`);
      return "";
    }

    const html = await res.text();
    const $ = cheerio.load(html);

    // Remove non-content elements
    $("script, style, nav, footer, header, noscript, iframe, svg, [role=navigation]").remove();

    // Get main content area if available, otherwise use body
    const mainContent = $("main, article, [role=main], .content, #content").first();
    const text = (mainContent.length ? mainContent.text() : $("body").text())
      .replace(/\s+/g, " ")
      .trim();

    // Allow up to 100K chars — the agent's chunk-and-merge handles large text
    return text.substring(0, 100_000);
  } catch (err: any) {
    console.error(`[contentExtractors] URL scraping failed for ${url}: ${err.message}`);
    return "";
  }
}

// ─── Screenshot OCR (GPT-4o Vision) ──────────────────────────────────────

/**
 * Extract text from a base64 image data URL using OpenAI GPT-4o vision.
 * Expects input like "data:image/png;base64,iVBORw0KGgo..."
 * Requires OPENAI_API_KEY env var.
 */
export async function extractScreenshotText(base64DataUrl: string): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.warn("[contentExtractors] OPENAI_API_KEY not set — skipping screenshot OCR");
    return "";
  }

  const MAX_RETRIES = 1;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 60_000); // 60s timeout (increased from 30s)

      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: "gpt-4o",
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: "Extract ALL text content from this image. Include headings, body text, labels, captions, table data, and any other readable text. Return ONLY the extracted text, preserving the logical structure with line breaks. Do not describe the image — just output the text found in it.",
                },
                {
                  type: "image_url",
                  image_url: { url: base64DataUrl },
                },
              ],
            },
          ],
          max_tokens: 4096,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        const errText = await res.text();
        const status = res.status;
        console.error(`[contentExtractors] OpenAI vision API error ${status}: ${errText}`);
        // Retry on rate-limit or server errors
        if ((status === 429 || status >= 500) && attempt < MAX_RETRIES) {
          const delay = (attempt + 1) * 5000; // 5s backoff
          console.log(`[contentExtractors] Retrying OCR in ${delay}ms (attempt ${attempt + 1})...`);
          await new Promise(r => setTimeout(r, delay));
          continue;
        }
        return "";
      }

      const data = await res.json();
      return data.choices?.[0]?.message?.content?.trim() || "";
    } catch (err: any) {
      console.error(`[contentExtractors] Screenshot OCR failed (attempt ${attempt}): ${err.message}`);
      if (attempt < MAX_RETRIES) {
        await new Promise(r => setTimeout(r, 5000));
        continue;
      }
      return "";
    }
  }
  return "";
}

// ─── Batch processor ─────────────────────────────────────────────────────

export interface ProcessedAttachment {
  name: string;
  type: "doc" | "screenshot" | "link";
  originalContent?: string;
  extractedText: string;
  failed?: boolean;
  failureReason?: string;
}

/**
 * Process all attachments and extract text from PDFs, screenshots, and links.
 * Doc attachments with existing text content (DOCX, TXT) pass through unchanged.
 * Screenshots use a concurrency limiter (max 3) to avoid rate-limiting.
 */
export async function processAttachments(
  attachments: Array<{ name: string; type: string; content?: string; url?: string }>
): Promise<ProcessedAttachment[]> {
  const results: ProcessedAttachment[] = [];

  // Process in parallel for speed; OCR calls are rate-limited via ocrLimiter
  const promises = attachments.map(async (att) => {
    const result: ProcessedAttachment = {
      name: att.name,
      type: att.type as "doc" | "screenshot" | "link",
      originalContent: att.content,
      extractedText: "",
    };

    try {
      if (att.type === "doc") {
        if (att.content?.startsWith("data:application/pdf;base64,")) {
          result.extractedText = await extractPdfText(att.content);
          console.log(`[contentExtractors] PDF "${att.name}": extracted ${result.extractedText.length} chars`);
        } else if (att.content?.startsWith("data:") && isPptxAttachment(att.content, att.name)) {
          result.extractedText = await extractPptxText(att.content);
          console.log(`[contentExtractors] PPTX "${att.name}": extracted ${result.extractedText.length} chars`);
        } else if (att.content?.startsWith("data:") && isDocxAttachment(att.content, att.name)) {
          result.extractedText = await extractDocxText(att.content);
          console.log(`[contentExtractors] DOCX "${att.name}": extracted ${result.extractedText.length} chars via mammoth`);
        } else if (att.content && !att.content.startsWith("[PDF:") && !att.content.startsWith("data:")) {
          // Pre-extracted plain text (mammoth on client side, TXT files, etc.)
          result.extractedText = att.content;
        }
      } else if (att.type === "screenshot") {
        if (att.content?.startsWith("data:image/")) {
          // Wrap in concurrency limiter to avoid overloading GPT-4o API
          result.extractedText = await ocrLimiter(() => extractScreenshotText(att.content!));
          console.log(`[contentExtractors] Screenshot "${att.name}": extracted ${result.extractedText.length} chars`);
        }
      } else if (att.type === "link") {
        const url = att.url || att.name;
        if (url && /^https?:\/\//i.test(url)) {
          result.extractedText = await extractUrlText(url);
          console.log(`[contentExtractors] URL "${url}": extracted ${result.extractedText.length} chars`);
        }
      }

      if (!result.extractedText && att.type !== "link") {
        result.failed = true;
        result.failureReason = `No text could be extracted from ${att.type} "${att.name}"`;
      }
    } catch (err: any) {
      result.failed = true;
      result.failureReason = `${att.type} "${att.name}": ${err.message}`;
      console.error(`[contentExtractors] Failed to process ${att.type} "${att.name}": ${err.message}`);
    }

    return result;
  });

  const settled = await Promise.allSettled(promises);
  for (const r of settled) {
    if (r.status === "fulfilled") {
      results.push(r.value);
    } else {
      // Promise itself rejected — capture the failure
      results.push({
        name: "unknown",
        type: "doc",
        extractedText: "",
        failed: true,
        failureReason: r.reason?.message || "Unknown extraction error",
      });
    }
  }

  return results;
}
