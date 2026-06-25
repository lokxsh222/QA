/** Keys aligned with QA-Agent-Governance `coverage_analysis_logic.COVERAGE_DIMENSION_KEYS`. */
export const GOVERNANCE_DIMENSION_KEYS = [
  'requirement_coverage',
  'positive_testing',
  'negative_testing',
  'edge_boundary_coverage',
  'integration_coverage',
  'security_scenario_coverage',
  'performance_considerations',
  'regression_readiness',
  'test_design_quality_clear',
] as const;

export const GOVERNANCE_DIMENSION_LABELS: Record<(typeof GOVERNANCE_DIMENSION_KEYS)[number], string> = {
  requirement_coverage: 'Requirement coverage',
  positive_testing: 'Positive testing',
  negative_testing: 'Negative testing',
  edge_boundary_coverage: 'Edge & boundary coverage',
  integration_coverage: 'Integration coverage',
  security_scenario_coverage: 'Security scenarios',
  performance_considerations: 'Performance considerations',
  regression_readiness: 'Regression readiness',
  test_design_quality_clear: 'Test design clarity (CLEAR)',
};

const CAMEL_TO_SNAKE: Record<string, (typeof GOVERNANCE_DIMENSION_KEYS)[number]> = {
  requirementCoverage: 'requirement_coverage',
  positiveTesting: 'positive_testing',
  negativeTesting: 'negative_testing',
  edgeBoundary: 'edge_boundary_coverage',
  integration: 'integration_coverage',
  security: 'security_scenario_coverage',
  performance: 'performance_considerations',
  regressionReadiness: 'regression_readiness',
  testDesignQuality: 'test_design_quality_clear',
};

export type GovernanceCoveragePayload = {
  overall_score?: number;
  risk_level?: string;
  dimensions?: Partial<Record<(typeof GOVERNANCE_DIMENSION_KEYS)[number], number>>;
  dimension_notes?: Record<string, string>;
};

function clampInt0to100(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/** Map raw API / LLM shapes (camelCase, coverageByType) to the canonical payload the UI consumes. */
export function normalizeGovernanceCoveragePayload(raw: unknown): GovernanceCoveragePayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;

  const overallRaw = o.overall_score ?? o.overallScore;
  const overall_score =
    typeof overallRaw === 'number' && Number.isFinite(overallRaw) ? clampInt0to100(overallRaw) : undefined;

  const riskRaw = o.risk_level ?? o.riskLevel;
  const risk_level = typeof riskRaw === 'string' && riskRaw.trim() ? riskRaw.trim().toUpperCase() : undefined;

  const dimsOut: Partial<Record<(typeof GOVERNANCE_DIMENSION_KEYS)[number], number>> = {};

  const inner = o.dimensions;
  if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
    for (const k of GOVERNANCE_DIMENSION_KEYS) {
      const v = (inner as Record<string, unknown>)[k];
      if (typeof v === 'number' && Number.isFinite(v)) dimsOut[k] = clampInt0to100(v);
    }
  }

  const cbt = o.coverageByType;
  if (cbt && typeof cbt === 'object' && !Array.isArray(cbt)) {
    for (const [rawKey, val] of Object.entries(cbt as Record<string, unknown>)) {
      const snake =
        CAMEL_TO_SNAKE[rawKey] ??
        ((GOVERNANCE_DIMENSION_KEYS as readonly string[]).includes(rawKey)
          ? (rawKey as (typeof GOVERNANCE_DIMENSION_KEYS)[number])
          : null);
      if (!snake || typeof val !== 'number' || !Number.isFinite(val)) continue;
      dimsOut[snake] = clampInt0to100(val);
    }
  }

  for (const k of GOVERNANCE_DIMENSION_KEYS) {
    if (dimsOut[k] !== undefined) continue;
    const v = o[k];
    if (typeof v === 'number' && Number.isFinite(v)) dimsOut[k] = clampInt0to100(v);
  }

  const notesRaw = o.dimension_notes;
  let dimension_notes: Record<string, string> | undefined;
  if (notesRaw && typeof notesRaw === 'object' && !Array.isArray(notesRaw)) {
    dimension_notes = {};
    for (const k of GOVERNANCE_DIMENSION_KEYS) {
      const v = (notesRaw as Record<string, unknown>)[k];
      if (typeof v === 'string' && v.trim()) dimension_notes[k] = v.trim();
    }
    if (Object.keys(dimension_notes).length === 0) dimension_notes = undefined;
  }

  const hasDims = GOVERNANCE_DIMENSION_KEYS.some((k) => dimsOut[k] !== undefined);
  const out: GovernanceCoveragePayload = {};
  if (overall_score !== undefined) out.overall_score = overall_score;
  if (risk_level) out.risk_level = risk_level;
  if (hasDims) out.dimensions = dimsOut;
  if (dimension_notes) out.dimension_notes = dimension_notes;

  if (out.overall_score === undefined && !hasDims) return null;
  return out;
}

export function pickCoverageAnalysisFromHierarchy(bulkHierarchy: unknown[]): GovernanceCoveragePayload | null {
  for (const epic of bulkHierarchy || []) {
    const e = epic as { stories?: { coverage_analysis?: unknown }[] };
    for (const st of e.stories || []) {
      const ca = st?.coverage_analysis;
      if (ca && typeof ca === 'object' && !Array.isArray(ca)) {
        const n = normalizeGovernanceCoveragePayload(ca);
        if (n) return n;
      }
    }
  }
  return null;
}

export function riskPresentationFromLevel(level: string | undefined): { label: string; className: string } {
  const u = (level || '').toUpperCase();
  if (u === 'LOW') {
    return { label: 'Low risk', className: 'text-emerald-400 font-semibold' };
  }
  if (u === 'MEDIUM') {
    return { label: 'Elevated risk', className: 'text-amber-400 font-semibold' };
  }
  if (u === 'HIGH') {
    return {
      label: 'High risk',
      className: 'text-[#f97316] font-semibold text-xs sm:text-sm',
    };
  }
  if (u === 'CRITICAL') {
    return {
      label: 'Critical risk',
      className: 'text-red-500 font-semibold text-xs sm:text-sm',
    };
  }
  return { label: 'Unknown risk', className: 'text-muted-foreground font-medium' };
}

/** Single headline label for the overall score card (Good / Fair / Poor). */
export function governanceSimpleOverallLabel(score: number): { label: string; className: string } {
  const s = clampInt0to100(score);
  if (s >= 70) return { label: 'Good', className: 'text-emerald-400 font-semibold text-sm' };
  if (s >= 45) return { label: 'Fair', className: 'text-amber-300 font-semibold text-sm' };
  return { label: 'Poor', className: 'text-red-400 font-semibold text-sm' };
}

const BAR_CLASSES = [
  'bg-emerald-500',
  'bg-lime-500',
  'bg-blue-500',
  'bg-violet-500',
  'bg-cyan-500',
  'bg-amber-500',
  'bg-rose-500',
  'bg-indigo-500',
  'bg-teal-500',
] as const;

export function dimensionRowsForUi(coverage: GovernanceCoveragePayload | null): {
  key: string;
  label: string;
  value: number;
  barClass: string;
  note?: string;
}[] {
  if (!coverage?.dimensions) return [];
  const notes = coverage.dimension_notes || {};
  const rows = GOVERNANCE_DIMENSION_KEYS.map((key, i) => ({
    key,
    label: GOVERNANCE_DIMENSION_LABELS[key],
    value: Math.max(0, Math.min(100, Math.round(Number(coverage.dimensions![key]) || 0))),
    barClass: BAR_CLASSES[i % BAR_CLASSES.length],
    note: typeof notes[key] === 'string' ? notes[key] : undefined,
  }));
  return rows.sort((a, b) => a.value - b.value);
}

/** Lowest-scoring dimension (for diagnostics or future UI). */
export function weakestGovernanceDimension(coverage: GovernanceCoveragePayload | null): {
  key: (typeof GOVERNANCE_DIMENSION_KEYS)[number];
  label: string;
  value: number;
} | null {
  if (!coverage?.dimensions) return null;
  let best: (typeof GOVERNANCE_DIMENSION_KEYS)[number] | null = null;
  let minVal = 101;
  for (const k of GOVERNANCE_DIMENSION_KEYS) {
    const v = Math.max(0, Math.min(100, Math.round(Number(coverage.dimensions[k]) || 0)));
    if (v < minVal) {
      minVal = v;
      best = k;
    }
  }
  if (best === null) return null;
  return { key: best, label: GOVERNANCE_DIMENSION_LABELS[best], value: minVal };
}
