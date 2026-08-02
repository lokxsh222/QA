import type { PrdSection } from "./schema";

export type DocumentType = "prd" | "hld";

/** Legacy PRD code context section id (migrated to h_code on HLD). */
export const LEGACY_CODE_CONTEXT_SECTION_ID = "s_code";
/** HLD code context section id. */
export const HLD_CODE_CONTEXT_SECTION_ID = "h_code";

/** PRD sections s1–s9, s11–s14 (s10 moved to HLD h6). */
export const PRD_MANDATORY_SECTIONS: Array<{ id: string; title: string }> = [
  { id: "s1", title: "1. Document Header" },
  { id: "s2", title: "2. Executive Summary" },
  { id: "s3", title: "3. Problem Statement (AS-IS)" },
  { id: "s4", title: "4. Solution (TO-BE)" },
  { id: "s5", title: "5. Goals & Success Metrics" },
  { id: "s6", title: "6. Scope (In/Out)" },
  { id: "s7", title: "7. User Personas" },
  { id: "s8", title: "8. Functional Requirements" },
  { id: "s9", title: "9. Non-Functional Requirements" },
  { id: "s11", title: "11. User Flows & Wireframes" },
  { id: "s12", title: "12. Dependencies" },
  { id: "s13", title: "13. Risks & Mitigation" },
  { id: "s14", title: "14. Compliance & Legal" },
];

export const PRD_UI_SECTION: { id: string; title: string } = {
  id: "s15",
  title: "15. UI Design Foundation",
};

export const HLD_MANDATORY_SECTIONS: Array<{ id: string; title: string }> = [
  { id: "h1", title: "1. Architecture Overview" },
  { id: "h2", title: "2. Component Design" },
  { id: "h3", title: "3. Data Model & Database Design" },
  { id: "h4", title: "4. API Design & Integrations" },
  { id: "h5", title: "5. Security & Authentication" },
  { id: "h6", title: "6. Backend Requirements" },
  { id: "h7", title: "7. Infrastructure & Deployment" },
  { id: "h8", title: "8. Technical Flows & Sequence Diagrams" },
];

const LEGACY_TO_HLD_ID: Record<string, string> = {
  s10: "h6",
  [LEGACY_CODE_CONTEXT_SECTION_ID]: HLD_CODE_CONTEXT_SECTION_ID,
};

const HLD_TITLE_BY_ID = Object.fromEntries(HLD_MANDATORY_SECTIONS.map((s) => [s.id, s.title]));

export function sectionDocumentType(sectionId: string): DocumentType {
  return sectionId.startsWith("h") ? "hld" : "prd";
}

export function mergeMandatorySections(
  raw: PrdSection[] | null | undefined,
  mandatory: Array<{ id: string; title: string }>,
): PrdSection[] {
  const byId = new Map((raw ?? []).map((s) => [s.id, s]));
  return mandatory.map((m) => {
    const existing = byId.get(m.id);
    return existing
      ? { ...existing, title: m.title }
      : { id: m.id, title: m.title, content: "" };
  });
}

export function orderSectionsForDisplay(
  sections: PrdSection[],
  docType: DocumentType,
): PrdSection[] {
  if (docType === "hld") {
    const code = sections.filter((s) => s.id === HLD_CODE_CONTEXT_SECTION_ID);
    const rest = sections.filter((s) => s.id !== HLD_CODE_CONTEXT_SECTION_ID);
    return [...rest, ...code];
  }
  const code = sections.filter((s) => s.id === LEGACY_CODE_CONTEXT_SECTION_ID);
  const rest = sections.filter((s) => s.id !== LEGACY_CODE_CONTEXT_SECTION_ID);
  return [...rest, ...code];
}

/** Combined PRD + HLD sections for unified quality scoring (excludes code context). */
export function sectionsForUnifiedQualityScoring(
  prdSections: PrdSection[],
  hldSections: PrdSection[],
): PrdSection[] {
  const prd = prdSections.filter(
    (s) => s.id !== LEGACY_CODE_CONTEXT_SECTION_ID && s.id !== "s10",
  );
  const hld = hldSections.filter((s) => s.id !== HLD_CODE_CONTEXT_SECTION_ID);
  return [...prd, ...hld];
}

/** Strip s10/s_code from PRD; move legacy technical sections into HLD. */
export function migrateLegacyPrdHldSplit(
  prdSections: PrdSection[] | null | undefined,
  hldSections: PrdSection[] | null | undefined,
): { prdSections: PrdSection[]; hldSections: PrdSection[] } {
  const prdRaw = [...(prdSections ?? [])];
  const hldById = new Map((hldSections ?? []).map((s) => [s.id, s]));

  const migrated: PrdSection[] = [];
  const prdKept: PrdSection[] = [];

  for (const section of prdRaw) {
    const hldId = LEGACY_TO_HLD_ID[section.id];
    if (hldId) {
      const title = HLD_TITLE_BY_ID[hldId] ?? section.title;
      migrated.push({
        id: hldId,
        title: section.id === LEGACY_CODE_CONTEXT_SECTION_ID
          ? section.title.replace(/^\d+\.\s*/, "").includes("Codebase")
            ? `${HLD_MANDATORY_SECTIONS.length + 1}. Existing Codebase Context`
            : section.title
          : title,
        content: section.content,
      });
      continue;
    }
    if (section.id === "s10") {
      migrated.push({
        id: "h6",
        title: HLD_TITLE_BY_ID.h6,
        content: section.content,
      });
      continue;
    }
    prdKept.push(section);
  }

  for (const m of migrated) {
    if (!hldById.has(m.id) || !hldById.get(m.id)?.content?.trim()) {
      hldById.set(m.id, m);
    }
  }

  const prdFiltered = prdKept.filter(
    (s) => s.id !== "s10" && s.id !== LEGACY_CODE_CONTEXT_SECTION_ID,
  );

  const hldMerged = mergeMandatorySections(
    Array.from(hldById.values()),
    HLD_MANDATORY_SECTIONS,
  );

  const codeSection = migrated.find((m) => m.id === HLD_CODE_CONTEXT_SECTION_ID)
    ?? Array.from(hldById.values()).find((s) => s.id === HLD_CODE_CONTEXT_SECTION_ID);
  if (codeSection && !hldMerged.some((s) => s.id === HLD_CODE_CONTEXT_SECTION_ID)) {
    hldMerged.push(codeSection);
  }

  return { prdSections: prdFiltered, hldSections: hldMerged };
}

export function getSectionTitle(sectionId: string): string {
  const prd = PRD_MANDATORY_SECTIONS.find((s) => s.id === sectionId);
  if (prd) return prd.title;
  if (sectionId === PRD_UI_SECTION.id) return PRD_UI_SECTION.title;
  const hld = HLD_MANDATORY_SECTIONS.find((s) => s.id === sectionId);
  if (hld) return hld.title;
  if (sectionId === HLD_CODE_CONTEXT_SECTION_ID) return "Existing Codebase Context";
  if (sectionId === LEGACY_CODE_CONTEXT_SECTION_ID) return "Existing Codebase Context";
  return sectionId;
}
