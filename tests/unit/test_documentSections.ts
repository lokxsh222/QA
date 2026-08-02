import {
  PRD_MANDATORY_SECTIONS,
  HLD_MANDATORY_SECTIONS,
  mergeMandatorySections,
  sectionsForUnifiedQualityScoring,
  migrateLegacyPrdHldSplit,
  sectionDocumentType,
} from "../../shared/documentSections";

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg);
}

// PRD catalog has 13 sections (no s10)
assert(PRD_MANDATORY_SECTIONS.length === 13, "PRD should have 13 mandatory sections");
assert(!PRD_MANDATORY_SECTIONS.some((s) => s.id === "s10"), "s10 should not be in PRD catalog");

// HLD catalog has 8 sections
assert(HLD_MANDATORY_SECTIONS.length === 8, "HLD should have 8 mandatory sections");

// merge fills missing sections
const merged = mergeMandatorySections([{ id: "s1", title: "x", content: "hdr" }], PRD_MANDATORY_SECTIONS);
assert(merged.length === 13, "merge should return full PRD catalog");
assert(merged.find((s) => s.id === "s8")?.content === "", "missing sections get empty content");

// unified quality excludes s10, s_code, h_code
const scored = sectionsForUnifiedQualityScoring(
  [
    { id: "s1", title: "1", content: "a" },
    { id: "s10", title: "10", content: "legacy" },
    { id: "s_code", title: "code", content: "x" },
  ],
  [
    { id: "h1", title: "1", content: "arch" },
    { id: "h_code", title: "code", content: "y" },
  ],
);
assert(scored.length === 2, "quality scoring should include s1 + h1 only");
assert(scored.some((s) => s.id === "s1") && scored.some((s) => s.id === "h1"), "scored ids");

// migration moves s10 and s_code to HLD
const migrated = migrateLegacyPrdHldSplit(
  [
    { id: "s1", title: "1", content: "prd" },
    { id: "s10", title: "10", content: "backend" },
    { id: "s_code", title: "code", content: "scan" },
  ],
  [],
);
assert(!migrated.prdSections.some((s) => s.id === "s10" || s.id === "s_code"), "PRD stripped");
assert(migrated.hldSections.some((s) => s.id === "h6" && s.content === "backend"), "s10 -> h6");
assert(migrated.hldSections.some((s) => s.id === "h_code"), "s_code -> h_code");

assert(sectionDocumentType("h4") === "hld", "h4 is HLD");
assert(sectionDocumentType("s8") === "prd", "s8 is PRD");

console.log("test_documentSections: all passed");
