export type ScopeCreepFilter = 'all' | 'new' | 'existing';

export type ScopeCreepBaseline = {
  attachmentNames: string[];
  prdSectionIds: string[];
  /** Parent PRD sections for incremental diff in structuring UI. */
  prdSections?: Array<{ id: string; title: string; content: string }>;
  capabilityIds: string[];
  epicIds: string[];
  storyIds: string[];
  extractedText: string | null;
  /** Words from baseline uploads at parent publish (matches execution-flow ingestionStats.entitiesFound). */
  entitiesFound?: number;
};

export type ScopeCreepContextResponse = {
  isScopeCreep: boolean;
  sessionId?: string;
  originalProjectId?: string;
  originalProjectName?: string;
  /** New-upload extracted text from server DB (project.extractedText is stripped from API). */
  incrementalExtractedText?: string;
  baseline?: ScopeCreepBaseline;
};

export function buildBaselineSets(baseline?: ScopeCreepBaseline) {
  return {
    attachments: new Set(baseline?.attachmentNames ?? []),
    prdSections: new Set(baseline?.prdSectionIds ?? []),
    capabilities: new Set(baseline?.capabilityIds ?? []),
    epics: new Set(baseline?.epicIds ?? []),
    stories: new Set(baseline?.storyIds ?? []),
  };
}

export function isBaselineId(id: string, baselineSet: Set<string>): boolean {
  return baselineSet.has(id);
}

export function isBaselineAttachment(name: string, baselineSet: Set<string>): boolean {
  return baselineSet.has(name);
}

export function filterByScopeCreepTab<T>(
  items: T[],
  tab: ScopeCreepFilter,
  getId: (item: T) => string,
  baselineSet: Set<string>,
): T[] {
  if (tab === 'all') return items;
  if (tab === 'new') return items.filter((item) => !baselineSet.has(getId(item)));
  return items.filter((item) => baselineSet.has(getId(item)));
}

export function partitionByBaseline<T>(
  items: T[],
  getId: (item: T) => string,
  baselineSet: Set<string>,
): { existing: T[]; incremental: T[] } {
  const existing: T[] = [];
  const incremental: T[] = [];
  for (const item of items) {
    if (baselineSet.has(getId(item))) existing.push(item);
    else incremental.push(item);
  }
  return { existing, incremental };
}

/** Text added after scope creep baseline (best-effort when extraction replaces full blob). */
export function computeIncrementalExtractedText(
  currentText: string | null | undefined,
  baselineText: string | null | undefined,
): string {
  const current = (currentText ?? '').trim();
  const baseline = (baselineText ?? '').trim();
  if (!current) return '';
  if (!baseline) return current;
  if (current === baseline) return '';
  if (current.startsWith(baseline)) {
    return current.slice(baseline.length).trim();
  }
  return current;
}

/**
 * Scope creep ingestion: show words extracted from new uploads only (not baseline docs).
 */
export function scopeCreepWordsFromUploads(sessionEntitiesFound: number): number {
  return Math.max(0, sessionEntitiesFound);
}

/** True when PRD section content differs from parent baseline (or section is new). */
export function isIncrementalPrdSection(
  section: { id: string; content?: string | null },
  baselineSections?: Array<{ id: string; content?: string | null }>,
): boolean {
  if (!baselineSections?.length) return true;
  const baseline = baselineSections.find((s) => s.id === section.id);
  if (!baseline) return true;
  return (section.content ?? '').trim() !== (baseline.content ?? '').trim();
}

/** Scope creep clones parent jiraPayload — only this session's pipeline push counts as synced. */
export function isScopeCreepSessionJiraPushed(project?: {
  pipelineStatus?: string | null;
} | null): boolean {
  const ps = (project?.pipelineStatus ?? '').trim();
  return ps === 'jira_pushed' || ps === 'jira_synced';
}

/** True when this scope creep session already finished Step 2 ingestion on the server. */
export function isScopeCreepIngestionComplete(project?: {
  pipelineStatus?: string | null;
  currentStep?: number | string | null;
} | null): boolean {
  const ps = (project?.pipelineStatus ?? 'idle').trim();
  if (
    ps === 'prd_analyzed' ||
    ps === 'decomposed' ||
    ps === 'stories_generated' ||
    ps === 'tested' ||
    ps === 'jira_pushed' ||
    ps === 'jira_synced'
  ) {
    return true;
  }
  const stepNum =
    typeof project?.currentStep === 'number'
      ? project.currentStep
      : Number(project?.currentStep);
  return Number.isFinite(stepNum) && stepNum >= 3;
}
