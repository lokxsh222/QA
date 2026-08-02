export {
  CODE_CONTEXT_SECTION_ID,
  HLD_CODE_CONTEXT_SECTION_ID,
  stripMarkdownFences,
  buildCodeContextBlock,
  buildCodeContextDisplayBlock,
  injectCodeContextPrdSection,
  injectCodeContextHldSection,
  orderPrdSectionsForDisplay,
  prdSectionsForQualityScoring,
} from "@shared/codeContext";

export {
  type DocumentType,
  PRD_MANDATORY_SECTIONS,
  PRD_UI_SECTION,
  HLD_MANDATORY_SECTIONS,
  sectionDocumentType,
  mergeMandatorySections,
  orderSectionsForDisplay,
  sectionsForUnifiedQualityScoring,
  migrateLegacyPrdHldSplit,
  getSectionTitle,
} from "@shared/documentSections";
