/**
 * Unit tests: code context display vs pipeline builders
 * Run with: npx tsx tests/unit/test_codeContext.ts
 */
import type { CodeContext } from "../../shared/schema";
import {
  buildCodeContextBlock,
  buildCodeContextDisplayBlock,
  CODE_CONTEXT_SECTION_ID,
  injectCodeContextPrdSection,
} from "../../shared/codeContext";

let passed = 0;
let failed = 0;

function assert(label: string, cond: boolean) {
  if (cond) {
    console.log(`  ✅ ${label}`);
    passed++;
  } else {
    console.error(`  ❌ ${label}`);
    failed++;
  }
}

const sampleContext: CodeContext = {
  code_scan_md: "```markdown\n# Inventory\n- src/App.tsx\n```",
  code_scan_repo: { owner: "acme", repo: "app", branch: "main", file_count: 10 },
  selected_files: ["src/App.tsx"],
  scanned_files: [
    {
      path: "src/App.tsx",
      language: "typescript",
      content: "export const App = () => <div>Hello</div>;",
    },
  ],
  scanned_at: "2026-01-01T00:00:00.000Z",
};

console.log("\nUnit Tests — codeContext.ts\n" + "=".repeat(40));

const display = buildCodeContextDisplayBlock(sampleContext);
assert("display block returns stripped markdown", display.includes("# Inventory"));
assert("display block excludes markdown fences", !display.includes("```"));
assert("display block excludes raw file content", !display.includes("export const App"));

assert("display block empty when code_scan_md missing", buildCodeContextDisplayBlock({
  ...sampleContext,
  code_scan_md: "",
}) === "");

const pipeline = buildCodeContextBlock(sampleContext);
assert("pipeline block includes inventory summary", pipeline.includes("CODE INVENTORY SUMMARY"));
assert("pipeline block includes raw source files", pipeline.includes("SELECTED SOURCE FILE CONTENTS"));
assert("pipeline block includes file content", pipeline.includes("export const App"));

const injected = injectCodeContextPrdSection(
  [{ id: "s1", title: "1. Overview", content: "x" }],
  sampleContext,
);
const sCode = injected.find((s) => s.id === CODE_CONTEXT_SECTION_ID);
assert("inject adds s_code section", !!sCode);
assert("inject uses display content only", sCode?.content.includes("# Inventory") === true);
assert("inject excludes raw source in s_code", !sCode?.content.includes("SELECTED SOURCE FILE CONTENTS"));

const noMd = injectCodeContextPrdSection(
  [{ id: "s1", title: "1. Overview", content: "x" }],
  { ...sampleContext, code_scan_md: "" },
);
assert("inject skips when code_scan_md empty", !noMd.some((s) => s.id === CODE_CONTEXT_SECTION_ID));

console.log(`\n${"=".repeat(40)}\nPassed: ${passed} / Failed: ${failed}`);
process.exit(failed > 0 ? 1 : 0);
