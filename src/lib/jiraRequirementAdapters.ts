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

function stripTagsAndCollapseWhitespace(s: string): string {
  return String(s)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function trimTrailingUrlJunk(segment: string): string {
  return segment.replace(/[.,;:)\]}"'`\]]+$/u, '').trim();
}

/** Best-effort: pull http(s) URLs from flattened Jira prose (bare links + markdown `[x](url)`). Order matches reading order within the concatenated blob. */
function candidateHttpUrlsFromCombinedText(htmlish: string): string[] {
  const out: string[] = [];
  const seenLower = new Set<string>();

  const push = (u: string) => {
    const t = trimTrailingUrlJunk(u);
    const lk = t.toLowerCase();
    if (!t || seenLower.has(lk)) return;
    seenLower.add(lk);
    out.push(t);
  };

  let m: RegExpExecArray | null;
  const md = /\[[^\]]*?\]\(\s*(https?:\/\/[^)\s]+)\s*\)/gi;
  while ((m = md.exec(htmlish))) push(m[1]);

  const flat = stripTagsAndCollapseWhitespace(htmlish);
  const bare = /\bhttps?:\/\/[^\s<"'`\]})]+/gi;
  while ((m = bare.exec(flat))) push(m[0]);

  return out;
}

function isAssignableHttpUrl(s: string): boolean {
  try {
    const u = new URL(trimTrailingUrlJunk(s));
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * First http(s) URL found in summary, description, or acceptance criteria (reading order within those fields combined).
 * Use to pre-fill SUT/testing URL drafts when configuring generation.
 */
export function extractFirstHttpUrlFromJiraStory(row: JiraStoryRow): string | null {
  const parts = [row.description, row.acceptance_criteria, row.summary]
    .filter((x) => typeof x === 'string' && x.trim())
    .map((x) => String(x));

  const combined = parts.join('\n');
  if (!combined.trim()) return null;

  for (const cand of candidateHttpUrlsFromCombinedText(combined)) {
    if (isAssignableHttpUrl(cand)) return trimTrailingUrlJunk(cand);
  }
  return null;
}

/**
 * Parse a classic user story from Jira description (plain or flattened HTML).
 * Stops "so that" at a trailing "Acceptance criteria" section when present.
 */
export function parseUserStoryTripleFromDescription(raw: string | null | undefined): {
  asA: string;
  iWant: string;
  soThat: string;
  matched: boolean;
} {
  const flat = stripTagsAndCollapseWhitespace(String(raw ?? ''));
  if (!flat) {
    return { asA: '', iWant: '', soThat: '', matched: false };
  }
  const m = flat.match(/\bas\s+a(?:n)?\s+(.+?)\s+i\s+want\s+(.+?)\s+so\s+that\s+(.+)/i);
  if (!m) {
    return { asA: '', iWant: '', soThat: '', matched: false };
  }
  let soThat = m[3].trim();
  const acIdx = soThat.search(/\bacceptance\s+criteria\b/i);
  if (acIdx >= 0) soThat = soThat.slice(0, acIdx).trim();
  return {
    asA: m[1].trim(),
    iWant: m[2].trim(),
    soThat,
    matched: Boolean(m[1].trim() && m[2].trim() && soThat),
  };
}

/** Fields for UI: BDD-style triple from description when present; else summary-based fallbacks. */
export function userStoryDisplayFromJiraRow(row: JiraStoryRow): {
  asA: string;
  iWant: string;
  soThat: string;
  title: string;
  narrative?: string;
} {
  const summary = (row.summary && row.summary.trim()) || row.key;
  const triple = parseUserStoryTripleFromDescription(row.description);
  if (triple.matched) {
    return {
      asA: triple.asA,
      iWant: triple.iWant,
      soThat: triple.soThat,
      title: summary,
    };
  }
  const desc = stripTagsAndCollapseWhitespace(String(row.description ?? ''));
  return {
    asA: 'user',
    iWant: summary,
    soThat: 'the feature meets expectations',
    title: summary,
    narrative:
      desc || `As a stakeholder, I want ${summary} so that the delivered increment matches agreed scope.`,
  };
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
    const ac = splitAcceptanceCriteria(s.acceptance_criteria);
    const display = userStoryDisplayFromJiraRow(s);
    const narrative =
      display.narrative ??
      `As a ${display.asA}, I want ${display.iWant} so that ${display.soThat}.`;
    return {
      kind: 'story' as const,
      uid: s.key || `story-${idx}`,
      key: s.key,
      title: display.title,
      readinessPct: 85,
      acCount: ac.length,
      narrative,
      asA: display.asA,
      iWant: display.iWant,
      soThat: display.soThat,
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
