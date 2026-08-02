import type { CodeContext, PrdSection } from "./schema";
import { HLD_CODE_CONTEXT_SECTION_ID, HLD_MANDATORY_SECTIONS } from "./documentSections";

/** @deprecated Legacy PRD code section — new projects use h_code on HLD. */
export const CODE_CONTEXT_SECTION_ID = "s_code";
export { HLD_CODE_CONTEXT_SECTION_ID };

const MAX_INJECT_CHARS = 80_000;
const MAX_CODE_SCAN_LIST = 100;

/** Strip LLM markdown code fences so PDF/UI do not show literal ``` blocks. */
export function stripMarkdownFences(text: string): string {
  return text
    .replace(/^```[\w]*\s*$/gm, "")
    .replace(/```$/gm, "")
    .trim();
}

function formatInventorySummary(md: string): string {
  return stripMarkdownFences(md);
}

function formatSelectedPath(item: string | { repoId?: string; path: string }): string {
  if (typeof item === "string") return item;
  if (item.repoId) return `${item.repoId}/${item.path}`;
  return item.path;
}

/** Code Reader markdown summary only — for PRD display (s_code), not raw source files. */
export function buildCodeContextDisplayBlock(codeContext: CodeContext): string {
  const md = codeContext.code_scan_md?.trim();
  if (!md) return "";
  return stripMarkdownFences(md);
}

/** Build a plain-text block from code scan results for structuring agent input. */
export function buildCodeContextBlock(codeContext: CodeContext): string {
  const parts: string[] = [];

  const repos = codeContext.code_scan_repos ?? [];
  if (repos.length > 0) {
    parts.push(`Repositories scanned (${repos.length}):`);
    for (const repo of repos) {
      const label = repo.id ? `${repo.id}: ` : "";
      parts.push(
        `  • ${label}${repo.owner}/${repo.repo} (branch: ${repo.branch}, ${repo.file_count} files${
          repo.truncated ? ", tree truncated" : ""
        })`,
      );
    }
  } else {
    const repo = codeContext.code_scan_repo;
    if (repo) {
      parts.push(`Repository: ${repo.owner}/${repo.repo} (branch: ${repo.branch})`);
      parts.push(`Repository file count: ${repo.file_count}${repo.truncated ? " (tree truncated)" : ""}`);
    }
  }

  if (codeContext.selected_files?.length) {
    parts.push("");
    parts.push(`Selected for analysis (${codeContext.selected_files.length}):`);
    for (const path of codeContext.selected_files.slice(0, MAX_CODE_SCAN_LIST)) {
      parts.push(`  • ${formatSelectedPath(path)}`);
    }
    if (codeContext.selected_files.length > MAX_CODE_SCAN_LIST) {
      parts.push(`  … and ${codeContext.selected_files.length - MAX_CODE_SCAN_LIST} more`);
    }
  }

  if (codeContext.code_scan_md?.trim()) {
    parts.push("");
    parts.push("CODE INVENTORY SUMMARY");
    parts.push("─".repeat(40));
    parts.push(formatInventorySummary(codeContext.code_scan_md));
  }

  const inventory = codeContext.code_scan_inventory;
  if (inventory && Object.keys(inventory).length > 0) {
    parts.push("");
    parts.push("KEY AREAS");
    parts.push("─".repeat(40));
    for (const [bucket, paths] of Object.entries(inventory)) {
      if (!paths?.length) continue;
      const label = bucket.charAt(0).toUpperCase() + bucket.slice(1);
      parts.push(`${label}:`);
      for (const p of paths.slice(0, 25)) {
        parts.push(`  • ${p}`);
      }
      if (paths.length > 25) {
        parts.push(`  … and ${paths.length - 25} more`);
      }
    }
  }

  const prior = codeContext.prior_art;
  if (prior && Object.keys(prior).length > 0) {
    parts.push("");
    parts.push("REPO PRIOR-ART DOCUMENTS");
    parts.push("─".repeat(40));
    for (const [key, body] of Object.entries(prior)) {
      if (!body?.trim()) continue;
      parts.push(`${key.toUpperCase()}:`);
      parts.push(stripMarkdownFences(body.trim()).slice(0, 12_000));
      parts.push("");
    }
  }

  const files = codeContext.scanned_files ?? [];
  const hasScanMd = Boolean(codeContext.code_scan_md?.trim());
  if (files.length > 0 && !hasScanMd) {
    parts.push("");
    parts.push("SELECTED SOURCE FILE CONTENTS");
    parts.push("─".repeat(40));
    for (const f of files) {
      const pathLabel = f.repoId ? `${f.repoId}/${f.path}` : f.path;
      parts.push("");
      parts.push(`File: ${pathLabel}`);
      parts.push(`Language: ${f.language || "unknown"}`);
      parts.push("---");
      const body = f.content?.trim() || "";
      if (!body) continue;
      parts.push(body.slice(0, 8_000));
      if (body.length > 8_000) {
        parts.push("… (truncated)");
      }
    }
  }

  if (codeContext.scan_notes?.length) {
    parts.push("");
    parts.push("Scan notes: " + codeContext.scan_notes.join(" · "));
  }

  const block = parts.join("\n").trim();
  return block.length > MAX_INJECT_CHARS ? block.slice(0, MAX_INJECT_CHARS) : block;
}
export function injectCodeContextPrdSection(
  prdSections: PrdSection[],
  codeContext: CodeContext | null | undefined,
): PrdSection[] {
  if (!codeContext?.code_scan_md?.trim()) {
    return prdSections;
  }
  const content = buildCodeContextDisplayBlock(codeContext);
  if (!content) return prdSections;

  const sectionNumber =
    prdSections.filter((s) => /^s\d+$/.test(s.id) && s.id !== CODE_CONTEXT_SECTION_ID).length + 1;

  const section: PrdSection = {
    id: CODE_CONTEXT_SECTION_ID,
    title: `${sectionNumber}. Existing Codebase Context`,
    content,
  };

  const withoutOld = prdSections.filter((s) => s.id !== CODE_CONTEXT_SECTION_ID);
  return [...withoutOld, section];
}

/** Keep standard PRD sections first; code context always last (preview / export). */
export function orderPrdSectionsForDisplay(sections: PrdSection[]): PrdSection[] {
  const code = sections.filter((s) => s.id === CODE_CONTEXT_SECTION_ID);
  const rest = sections.filter((s) => s.id !== CODE_CONTEXT_SECTION_ID);
  return [...rest, ...code];
}

/** Sections scored by PRD Quality — exclude read-only code context. */
export function prdSectionsForQualityScoring(sections: PrdSection[]): PrdSection[] {
  return sections.filter((s) => s.id !== CODE_CONTEXT_SECTION_ID && s.id !== "s10");
}

/** Inject code context into HLD as h_code (read-only display block). */
export function injectCodeContextHldSection(
  hldSections: PrdSection[],
  codeContext: CodeContext | null | undefined,
): PrdSection[] {
  if (!codeContext?.code_scan_md?.trim()) {
    return hldSections;
  }
  const content = buildCodeContextDisplayBlock(codeContext);
  if (!content) return hldSections;

  const section: PrdSection = {
    id: HLD_CODE_CONTEXT_SECTION_ID,
    title: `${HLD_MANDATORY_SECTIONS.length + 1}. Existing Codebase Context`,
    content,
  };

  const withoutOld = hldSections.filter((s) => s.id !== HLD_CODE_CONTEXT_SECTION_ID);
  return [...withoutOld, section];
}
