import type { JiraEpicRow, JiraStoryRow } from '@/api/jiraBrowse';
import type { EpicRequirement, RequirementEntry, StoryRequirement } from '@/workflow/ReviewRequirementsStep';

/**
 * Jira often returns acceptance criteria as one run-on blob: missing newlines before "2.",
 * words glued ("tokenAPIs", "AccessAll"). Normalize for display and for splitting into rows.
 */
export function normalizeJiraAcceptanceCriteriaBlob(raw: string): string {
  let t = String(raw || '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!t) return t;

  // ")4xx" / ")200" — digit glued after closing paren
  t = t.replace(/\)(?=\d)/g, ') ');

  // "codes:200" / "codes:200 OK" — space after colon before 3-digit HTTP-style code
  t = t.replace(/:([1-5]\d{2})\b/g, ': $1');

  // Common acronyms glued to a lowercase letter
  t = t.replace(/([a-z])(APIs?\b|URLs?\b|JSON|HTTP|HTTPS|OAuth|REST|JWT|UI|UX)\b/gi, '$1 $2');

  // TitleCase words merged: "AccessAll APIs" -> "Access All APIs" (repeat for chains)
  for (let i = 0; i < 8; i += 1) {
    const next = t.replace(/([a-z])([A-Z][a-z]{2,})\b/g, '$1 $2');
    if (next === t) break;
    t = next;
  }

  // Numbered sections stuck to previous text: "...(/me)2. Functional", "...request3. User"
  t = t.replace(/(?<=[a-z\)\];:])(\d{1,2}\.)\s*(?=[A-Z#(/])/g, '\n$1 ');

  // Gherkin-style steps run together on one line
  t = t.replace(/(?<=\S)(Given|When|Then|And|But)(\s)/gi, '\n$1$2');
  t = t.replace(/(?<!\n)\bScenario:\s*/gi, '\nScenario: ');

  return t.replace(/\n{3,}/g, '\n\n').trim();
}

/** Final pass for `<pre>` / paragraph display (includes blob normalize). */
export function formatAcceptanceCriteriaDisplay(text: string): string {
  return normalizeJiraAcceptanceCriteriaBlob(text).replace(/^\n+/, '').trimEnd();
}

/** Split normalized AC into major numbered sections (e.g. "1. Auth …" / "2. Functional …"), each shown as its own card. */
function splitIntoMajorAcSections(normalized: string): string[] {
  const t = normalized.trim();
  if (!t) return [];
  const parts = t.split(/\n(?=\d{1,2}\.\s+(?=[A-Z#(/]))/);
  const chunks = parts.map((p) => p.trim()).filter(Boolean);
  return chunks.length > 0 ? chunks : [t];
}

function splitAcceptanceCriteria(text: string | null | undefined): { code: string; text: string }[] {
  if (!text || !String(text).trim()) {
    return [];
  }
  const normalized = normalizeJiraAcceptanceCriteriaBlob(String(text));
  const sections = splitIntoMajorAcSections(normalized);
  if (sections.length === 0) {
    const t = String(text).trim();
    return t ? [{ code: 'AC-01', text: normalizeJiraAcceptanceCriteriaBlob(t) }] : [];
  }
  return sections.map((body, i) => ({
    code: `AC-${String(i + 1).padStart(2, '0')}`,
    text: body,
  }));
}

export function jiraStoriesToRequirements(stories: JiraStoryRow[]): StoryRequirement[] {
  return stories.map((s, idx) => {
    const summary = s.summary || s.key;
    const ac = splitAcceptanceCriteria(s.acceptance_criteria);
    const desc = (s.description && String(s.description).trim()) || '';
    const narrative =
      desc || `As a stakeholder, I want ${summary} so that the delivered increment matches agreed scope.`;
    return {
      kind: 'story' as const,
      uid: s.key || `story-${idx}`,
      key: s.key,
      title: summary,
      readinessPct: 85,
      acCount: ac.length,
      narrative,
      asA: 'user',
      iWant: summary,
      soThat: 'the feature meets expectations',
      acceptanceCriteria: ac,
      readinessGaps: [] as string[],
    };
  });
}

export function jiraEpicsToEpicRequirements(epics: JiraEpicRow[], storyCountByEpic: Record<string, number>): EpicRequirement[] {
  return epics.map((e, i) => ({
    kind: 'epic' as const,
    uid: e.key || `epic-${i}`,
    key: e.key,
    title: e.summary,
    storyCount: storyCountByEpic[e.key] ?? 0,
  }));
}

/** Epic headers first (when epics provided), then all stories — matches demo ordering. */
export function buildRequirementListFromJira(stories: JiraStoryRow[], epics: JiraEpicRow[]): RequirementEntry[] {
  const storyReqs = jiraStoriesToRequirements(stories);
  const counts: Record<string, number> = {};
  for (const s of stories) {
    const ek = s.epic_key || '';
    if (ek) counts[ek] = (counts[ek] || 0) + 1;
  }
  const epicReqs = jiraEpicsToEpicRequirements(epics, counts);
  if (epicReqs.length === 0) return storyReqs;
  return [...epicReqs, ...storyReqs];
}
