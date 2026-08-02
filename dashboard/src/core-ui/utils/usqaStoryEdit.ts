import type { USQAImprovement } from '@/core-api/redux/usqaStore';

export type USQAImprovementField = 'asA' | 'iWant' | 'soThat' | 'ac';

export interface USQARefineResponse {
  asA: string;
  iWant: string;
  soThat: string;
  suggestedAC: string[];
  estimatedScore: number;
  estimatedRating?: string;
}

export function improvementFromRefine(r: USQARefineResponse): USQAImprovement {
  return {
    asA: r.asA ?? '',
    iWant: r.iWant ?? '',
    soThat: r.soThat ?? '',
    ac: [...(r.suggestedAC ?? [])],
    edited: true,
  };
}

export function computeChangedFields(
  baseline: USQAImprovement | undefined,
  current: USQAImprovement,
): USQAImprovementField[] {
  if (!baseline) return [];
  const changed: USQAImprovementField[] = [];
  if ((current.asA ?? '').trim() !== (baseline.asA ?? '').trim()) changed.push('asA');
  if ((current.iWant ?? '').trim() !== (baseline.iWant ?? '').trim()) changed.push('iWant');
  if ((current.soThat ?? '').trim() !== (baseline.soThat ?? '').trim()) changed.push('soThat');
  const bAc = (baseline.ac ?? []).join('\n').trim();
  const cAc = (current.ac ?? []).join('\n').trim();
  if (cAc !== bAc) changed.push('ac');
  return changed;
}

export function fieldHighlightClass(changed: boolean, accepted?: boolean): string {
  if (accepted) return 'border-emerald-400/40 bg-emerald-500/5';
  if (changed) return 'border-violet-400/50 bg-violet-500/10 ring-1 ring-violet-400/25';
  return '';
}

export async function refineStory(payload: {
  storyId: string;
  epicTitle: string;
  storyTitle: string;
  originalScore: number;
  originalAc: string[];
  currentRewrite: USQAImprovement;
  userPrompt: string;
  projectName: string;
  domain: string;
}): Promise<USQARefineResponse> {
  const res = await fetch('/api/usqa/refine-story', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      currentRewrite: {
        asA: payload.currentRewrite.asA,
        iWant: payload.currentRewrite.iWant,
        soThat: payload.currentRewrite.soThat,
        ac: payload.currentRewrite.ac,
      },
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(text || `Refine failed (${res.status})`);
  }
  return res.json() as Promise<USQARefineResponse>;
}
