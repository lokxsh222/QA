import type { JiraEpicRow, JiraStoryRow } from '@/api/jiraBrowse';
import type { EpicRequirement, RequirementEntry, StoryRequirement } from '@/workflow/ReviewRequirementsStep';

function splitAcceptanceCriteria(text: string | null | undefined): { code: string; text: string }[] {
  if (!text || !String(text).trim()) {
    return [];
  }
  const lines = String(text)
    .split(/\n+/)
    .map((l) => l.replace(/^\s*[-*•]\s*/, '').trim())
    .filter(Boolean);
  if (lines.length === 0) {
    const t = String(text).trim();
    return t ? [{ code: 'AC-01', text: t }] : [];
  }
  return lines.map((line, i) => ({
    code: `AC-${String(i + 1).padStart(2, '0')}`,
    text: line,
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
