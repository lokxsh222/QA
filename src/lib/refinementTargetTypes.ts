/** Align with QA-Agent-Frontend-Testing/refinement_scope.py */

export type ScenarioKind = 'positive' | 'negative' | 'edge';

const SCENARIO_KINDS: ScenarioKind[] = ['positive', 'negative', 'edge'];

const EDGE_PHRASES = [
  'edge case',
  'edge cases',
  'edge boundary',
  'boundary',
  'boundaries',
  'edge coverage',
  'edge_boundary',
];
const NEGATIVE_PHRASES = [
  'negative',
  'negative test',
  'negative testing',
  'invalid',
  'error path',
  '4xx',
  '401',
  '403',
  '400',
  '422',
];
const POSITIVE_PHRASES = ['positive', 'positive test', 'positive testing', 'happy path', 'happy-path'];

function splitTypes(raw: string): ScenarioKind[] {
  const out: ScenarioKind[] = [];
  for (const part of raw.split(/[,;\s]+/)) {
    const p = part.trim().toLowerCase();
    if ((SCENARIO_KINDS as string[]).includes(p) && !out.includes(p as ScenarioKind)) {
      out.push(p as ScenarioKind);
    }
  }
  return out;
}

/** Structured line wins; else infer from free-text governance note. */
export function parseRefinementTargetTypes(text: string): ScenarioKind[] | null {
  const blob = (text || '').trim();
  if (!blob) return null;

  const structured = blob.match(/^REFINEMENT_TARGET_TYPES:\s*(.+)$/im);
  if (structured?.[1]) {
    const typed = splitTypes(structured[1]);
    return typed.length ? typed : null;
  }

  const lower = blob.toLowerCase();
  const found: ScenarioKind[] = [];
  if (EDGE_PHRASES.some((p) => lower.includes(p))) found.push('edge');
  if (NEGATIVE_PHRASES.some((p) => lower.includes(p))) found.push('negative');
  if (POSITIVE_PHRASES.some((p) => lower.includes(p))) found.push('positive');
  return found.length ? found : null;
}

export function formatRefinementScopeBlock(
  note: string,
  targetTypes: ScenarioKind[] | null,
  mode: 'add_only' | 'full_suite' = 'add_only'
): string {
  const types =
    targetTypes && targetTypes.length ? targetTypes.join(', ') : 'positive, negative, edge';
  const lines = [
    'GENERATION_REFINEMENT (follow strictly):',
    (note || '').trim(),
    `REFINEMENT_TARGET_TYPES: ${types}`,
    `REFINEMENT_MODE: ${mode}`,
  ];
  if (targetTypes?.length) {
    lines.push(
      `SCOPE RULE: Output ONLY new scenarios with scenario_kind in [${targetTypes.join(', ')}]. ` +
        'Do NOT add or rewrite scenarios of other kinds.'
    );
  }
  return lines.join('\n');
}

export function classificationFromTags(tags: string[] | undefined): ScenarioKind {
  const names = (tags || []).map((t) => t.replace(/^@/, '').toLowerCase());
  if (names.includes('negative')) return 'negative';
  if (names.includes('edge')) return 'edge';
  return 'positive';
}
