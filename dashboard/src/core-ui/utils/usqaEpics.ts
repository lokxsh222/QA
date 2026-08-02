import type { USQAAssessmentResult, USQAStoryEvaluation, USQAStoryRating } from '@shared/schema';
import type { USQAImprovement } from '@/core-api/redux/usqaStore';

export interface USQAEpicGroup {
  epicId: string;
  epicTitle: string;
  stories: USQAStoryEvaluation[];
  avgScore: number;
}

export const USQA_DIMENSION_ORDER = [
  'completeness',
  'clarity',
  'epicFit',
  'acQuality',
  'prdAlignment',
] as const;

export const USQA_DIMENSION_LABELS: Record<string, string> = {
  completeness: 'Completeness',
  clarity: 'Clarity',
  epicFit: 'Epic Fit',
  requirementCoverage: 'Epic Fit',
  acQuality: 'AC Quality',
  prdAlignment: 'PRD Alignment',
};

export function dimensionLabel(key: string): string {
  return USQA_DIMENSION_LABELS[key] ?? key;
}

export function getStoryDimensions(
  ev: USQAStoryEvaluation,
): Record<(typeof USQA_DIMENSION_ORDER)[number], number> {
  const d = ev.dimensions;
  return {
    completeness: d.completeness ?? 0,
    clarity: d.clarity ?? 0,
    epicFit: d.epicFit ?? d.requirementCoverage ?? 0,
    acQuality: d.acQuality ?? 0,
    prdAlignment: d.prdAlignment ?? 0,
  };
}

export function getDimensionAverages(
  avgs: USQAAssessmentResult['dimensionAverages'],
): Record<(typeof USQA_DIMENSION_ORDER)[number], number> {
  return {
    completeness: avgs.completeness ?? 0,
    clarity: avgs.clarity ?? 0,
    epicFit: avgs.epicFit ?? avgs.requirementCoverage ?? 0,
    acQuality: avgs.acQuality ?? 0,
    prdAlignment: avgs.prdAlignment ?? 0,
  };
}

const UNGROUPED_KEY = '__ungrouped__';

const RATING_KEYS: USQAStoryRating[] = ['excellent', 'good', 'needs_improvement', 'poor'];

/** Normalize LLM/backend rating strings for consistent filtering. */
export function normalizeRating(rating: string | undefined): USQAStoryRating {
  if (!rating) return 'poor';
  const s = rating.toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (s === 'needs_work') return 'needs_improvement';
  if (RATING_KEYS.includes(s as USQAStoryRating)) return s as USQAStoryRating;
  return 'poor';
}

export function ratingDistributionFromEvaluations(
  stories: USQAStoryEvaluation[],
): USQAAssessmentResult['ratingDistribution'] {
  const dist = { excellent: 0, good: 0, needs_improvement: 0, poor: 0 };
  for (const s of stories) {
    dist[normalizeRating(s.rating)]++;
  }
  return dist;
}

export function epicGroupKey(story: USQAStoryEvaluation): string {
  const id = story.epicId?.trim();
  const title = story.epicTitle?.trim();
  if (id) return `id:${id}`;
  if (title) return `title:${title}`;
  return UNGROUPED_KEY;
}

/** Map numeric score to rating band (matches backend). */
export function scoreToRating(score: number): USQAStoryRating {
  if (score >= 86) return 'excellent';
  if (score >= 71) return 'good';
  if (score >= 51) return 'needs_improvement';
  return 'poor';
}

export interface EffectiveStoryView {
  score: number;
  rating: USQAStoryRating;
  accepted: boolean;
}

/** Score/rating for filters and display. Accept overrides score; otherwise use score bands. */
export function getEffectiveStoryView(
  ev: USQAStoryEvaluation,
  meta?: { accepted?: boolean; estimatedScore?: number },
): EffectiveStoryView {
  if (meta?.accepted && typeof meta.estimatedScore === 'number') {
    return {
      score: meta.estimatedScore,
      rating: scoreToRating(meta.estimatedScore),
      accepted: true,
    };
  }
  const score = ev.overallScore;
  return {
    score,
    rating: scoreToRating(score),
    accepted: false,
  };
}

export function ratingDistributionFromEffective(
  stories: USQAStoryEvaluation[],
  storyEditMeta: Record<string, { accepted?: boolean; estimatedScore?: number }>,
): USQAAssessmentResult['ratingDistribution'] {
  const dist = { excellent: 0, good: 0, needs_improvement: 0, poor: 0 };
  for (const s of stories) {
    dist[getEffectiveStoryView(s, storyEditMeta[s.storyId]).rating]++;
  }
  return dist;
}

/** Recompute dashboard metrics after BA accepts story rewrites. */
export function computeEffectiveSummary(
  result: USQAAssessmentResult,
  storyEditMeta: Record<string, { accepted?: boolean; estimatedScore?: number }>,
) {
  const evaluations = result.storyEvaluations;
  const ratingDistribution = ratingDistributionFromEffective(evaluations, storyEditMeta);
  const scores = evaluations.map(
    (ev) => getEffectiveStoryView(ev, storyEditMeta[ev.storyId]).score,
  );
  const overallScore = scores.length
    ? Math.round(scores.reduce((sum, n) => sum + n, 0) / scores.length)
    : result.overallScore;
  const acceptedCount = evaluations.filter((ev) => storyEditMeta[ev.storyId]?.accepted).length;
  return {
    overallScore,
    ratingDistribution,
    acceptedCount,
    needAttention: ratingDistribution.needs_improvement + ratingDistribution.poor,
    hasUpdates: acceptedCount > 0,
  };
}

export function epicGroupsFromResult(
  result: USQAAssessmentResult,
  filter: 'all' | USQAStoryRating = 'all',
  storyEditMeta?: Record<string, { accepted?: boolean; estimatedScore?: number }>,
): USQAEpicGroup[] {
  const filtered =
    filter === 'all'
      ? result.storyEvaluations
      : result.storyEvaluations.filter(
          (s) =>
            getEffectiveStoryView(s, storyEditMeta?.[s.storyId]).rating === filter,
        );

  const groups = groupStoriesByEpic(filtered);

  if (result.epicGroups?.length) {
    const order = new Map(
      result.epicGroups.map((g, i) => [`${g.epicId}::${g.epicTitle}`, i]),
    );
    groups.sort((a, b) => {
      const ka = `${a.epicId}::${a.epicTitle}`;
      const kb = `${b.epicId}::${b.epicTitle}`;
      return (order.get(ka) ?? 999) - (order.get(kb) ?? 999);
    });
  }

  return groups
    .map((g) => ({
      ...g,
      avgScore: g.stories.length
        ? Math.round(
            g.stories.reduce(
              (sum, s) =>
                sum + getEffectiveStoryView(s, storyEditMeta?.[s.storyId]).score,
              0,
            ) / g.stories.length,
          )
        : 0,
    }))
    .filter((g) => g.stories.length > 0);
}

export function looksLikeUngroupedAssessment(result: USQAAssessmentResult): boolean {
  if (result.epicGroups?.length && result.epicGroups.length > 1) return false;
  if (result.totalEpics > 1) return false;
  const sample = result.storyEvaluations.slice(0, 5);
  return sample.length > 0 && sample.every((s) => /^Story \d+$/i.test(s.storyTitle.trim()));
}

export function groupStoriesByEpic(stories: USQAStoryEvaluation[]): USQAEpicGroup[] {
  const map = new Map<string, USQAEpicGroup>();

  for (const story of stories) {
    const key = epicGroupKey(story);
    const epicId = story.epicId?.trim() ?? '';
    const epicTitle =
      story.epicTitle?.trim() ||
      epicId ||
      (key === UNGROUPED_KEY ? 'Other Stories' : 'Untitled Epic');

    if (!map.has(key)) {
      map.set(key, { epicId, epicTitle, stories: [], avgScore: 0 });
    }
    map.get(key)!.stories.push(story);
  }

  return Array.from(map.values()).map((group) => ({
    ...group,
    avgScore: group.stories.length
      ? Math.round(
          group.stories.reduce((sum, s) => sum + s.overallScore, 0) / group.stories.length,
        )
      : 0,
  }));
}

export type ACAcType = 'positive' | 'negative' | 'edge';

export function classifyAC(ac: string): ACAcType {
  const l = ac.toLowerCase();
  if (
    l.includes('invalid') ||
    l.includes('error') ||
    l.includes('fail') ||
    l.includes('locked') ||
    l.includes('denied') ||
    l.includes('not allowed')
  ) {
    return 'negative';
  }
  if (
    l.includes('mobile') ||
    l.includes('responsive') ||
    l.includes('accessibility') ||
    l.includes('edge') ||
    l.includes('timeout') ||
    l.includes('offline')
  ) {
    return 'edge';
  }
  return 'positive';
}

export function getEstimatedImprovedScore(ev: USQAStoryEvaluation): number | null {
  if (!ev.improvedVersion) return null;
  const est = ev.improvedVersion.estimatedScore;
  if (typeof est === 'number' && est > 0) return Math.min(100, Math.round(est));
  const base = ev.overallScore;
  if (base < 51) return Math.min(95, base + 22);
  if (base < 71) return Math.min(95, base + 18);
  if (base < 86) return Math.min(95, base + 12);
  return Math.min(95, base + 6);
}

export function getScoreUplift(ev: USQAStoryEvaluation): number | null {
  const est = getEstimatedImprovedScore(ev);
  if (est == null) return null;
  return Math.max(0, est - ev.overallScore);
}

export function countRewrittenStories(stories: USQAStoryEvaluation[]): number {
  return stories.filter((s) => s.improvedVersion).length;
}

export function averageScoreUplift(stories: USQAStoryEvaluation[]): number {
  const withRewrite = stories.filter((s) => s.improvedVersion);
  if (!withRewrite.length) return 0;
  const total = withRewrite.reduce((sum, s) => sum + (getScoreUplift(s) ?? 0), 0);
  return Math.round(total / withRewrite.length);
}

export function originalStoryText(ev: USQAStoryEvaluation): {
  asA: string;
  iWant: string;
  soThat: string;
} {
  return {
    asA: ev.asA?.trim() ?? '',
    iWant: ev.iWant?.trim() || ev.storyTitle?.trim() || '',
    soThat: ev.soThat?.trim() ?? '',
  };
}

export function getImprovement(
  ev: USQAStoryEvaluation,
  editedImprovements: Record<string, USQAImprovement>,
): USQAImprovement | null {
  if (editedImprovements[ev.storyId]) return editedImprovements[ev.storyId];
  if (ev.improvedVersion) {
    return {
      asA: ev.improvedVersion.asA,
      iWant: ev.improvedVersion.iWant,
      soThat: ev.improvedVersion.soThat,
      ac: [...ev.improvedVersion.suggestedAC],
      edited: false,
    };
  }
  return null;
}

export function parseRewrittenAcRows(acList: string[]): { id: string; text: string }[] {
  return acList.filter(Boolean).map((raw, i) => {
    const m = raw.trim().match(/^(AC-\d+)\s*[:.\-–]\s*(.+)$/i);
    if (m) return { id: m[1].toUpperCase(), text: m[2].trim() };
    return { id: `AC-${String(i + 1).padStart(2, '0')}`, text: raw.trim() };
  });
}

export async function downloadConsolidatedExcel(
  result: USQAAssessmentResult,
  editedImprovements: Record<string, USQAImprovement>,
  storyEditMeta: Record<string, { accepted?: boolean }>,
): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Consolidated Stories');

  const headers = ['Epic ID', 'Epic Title', 'User Story', 'AC ID', 'Acceptance Criteria'];

  ws.addRow(headers);
  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E293B' },
  };

  const groups = epicGroupsFromResult(result, 'all', storyEditMeta);
  for (const group of groups) {
    for (const ev of group.stories) {
      const meta = storyEditMeta[ev.storyId];
      const accepted = meta?.accepted;
      const imp = accepted ? getImprovement(ev, editedImprovements) : null;

      const userStory = accepted && imp
        ? (imp.iWant?.trim() || ev.storyTitle?.trim() || '')
        : (ev.iWant?.trim() || ev.storyTitle?.trim() || '');

      const acRows = accepted && imp
        ? parseRewrittenAcRows(imp.ac)
        : (ev.acDetails?.length
            ? ev.acDetails.map((a) => ({ id: a.id, text: a.text }))
            : parseRewrittenAcRows(ev.ac ?? []));

      if (acRows.length === 0) {
        ws.addRow([group.epicId, group.epicTitle, userStory, '', '']);
        continue;
      }

      for (let i = 0; i < acRows.length; i++) {
        const ac = acRows[i];
        ws.addRow([
          group.epicId,
          group.epicTitle,
          i === 0 ? userStory : '',
          ac.id,
          ac.text,
        ]);
      }
    }
  }

  ws.getColumn(1).width = 16;
  ws.getColumn(2).width = 36;
  ws.getColumn(3).width = 48;
  ws.getColumn(4).width = 10;
  ws.getColumn(5).width = 56;

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${result.projectName.replace(/\s+/g, '_')}_Consolidated_${new Date().toISOString().slice(0, 10)}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function downloadUSQAExcel(
  result: USQAAssessmentResult,
  editedImprovements: Record<string, USQAImprovement>,
): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Rewritten Stories');

  const headers = ['Epic ID', 'Epic Title', 'User Story', 'AC ID', 'Acceptance Criteria'];

  ws.addRow(headers);
  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E293B' },
  };

  const groups = epicGroupsFromResult(result, 'all');
  for (const group of groups) {
    for (const ev of group.stories) {
      const imp = getImprovement(ev, editedImprovements);
      if (!imp) continue;

      const userStory = imp.iWant?.trim() || ev.storyTitle?.trim() || '';
      const acRows = parseRewrittenAcRows(imp.ac);
      if (acRows.length === 0) {
        ws.addRow([group.epicId, group.epicTitle, userStory, '', '']);
        continue;
      }

      for (let i = 0; i < acRows.length; i++) {
        const ac = acRows[i];
        ws.addRow([
          group.epicId,
          group.epicTitle,
          i === 0 ? userStory : '',
          ac.id,
          ac.text,
        ]);
      }
    }
  }

  ws.getColumn(1).width = 16;
  ws.getColumn(2).width = 36;
  ws.getColumn(3).width = 48;
  ws.getColumn(4).width = 10;
  ws.getColumn(5).width = 56;

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${result.projectName.replace(/\s+/g, '_')}_Rewritten_${new Date().toISOString().slice(0, 10)}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}
