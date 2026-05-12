/** Keys aligned with QA-Agent-Governance `coverage_analysis_logic.COVERAGE_DIMENSION_KEYS`. */
export const GOVERNANCE_DIMENSION_KEYS = [
  'requirement_coverage',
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
  negative_testing: 'Negative testing',
  edge_boundary_coverage: 'Edge & boundary coverage',
  integration_coverage: 'Integration coverage',
  security_scenario_coverage: 'Security scenarios',
  performance_considerations: 'Performance considerations',
  regression_readiness: 'Regression readiness',
  test_design_quality_clear: 'Test design clarity',
};

export type GovernanceCoveragePayload = {
  overall_score?: number;
  risk_level?: string;
  dimensions?: Partial<Record<(typeof GOVERNANCE_DIMENSION_KEYS)[number], number>>;
  dimension_notes?: Record<string, string>;
};

export function pickCoverageAnalysisFromHierarchy(bulkHierarchy: unknown[]): GovernanceCoveragePayload | null {
  for (const epic of bulkHierarchy || []) {
    const e = epic as { stories?: { coverage_analysis?: unknown }[] };
    for (const st of e.stories || []) {
      const ca = st?.coverage_analysis;
      if (ca && typeof ca === 'object' && !Array.isArray(ca)) {
        return ca as GovernanceCoveragePayload;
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
      className: 'text-[#f97316] font-bold tracking-wide uppercase text-[11px] sm:text-xs',
    };
  }
  return { label: 'Unknown risk', className: 'text-muted-foreground font-medium' };
}

const BAR_CLASSES = [
  'bg-emerald-500',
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
  return GOVERNANCE_DIMENSION_KEYS.map((key, i) => ({
    key,
    label: GOVERNANCE_DIMENSION_LABELS[key],
    value: Math.max(0, Math.min(100, Math.round(Number(coverage.dimensions![key]) || 0))),
    barClass: BAR_CLASSES[i % BAR_CLASSES.length],
    note: typeof notes[key] === 'string' ? notes[key] : undefined,
  }));
}
