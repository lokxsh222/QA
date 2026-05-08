import React, { useMemo } from 'react';

const DIMENSION_ROWS = [
  { key: 'requirement_coverage', label: 'Requirement Coverage' },
  { key: 'negative_testing', label: 'Negative Testing' },
  { key: 'edge_boundary_coverage', label: 'Edge / Boundary Coverage' },
  { key: 'integration_coverage', label: 'Integration Coverage' },
  { key: 'security_scenario_coverage', label: 'Security Scenario Coverage' },
  { key: 'performance_considerations', label: 'Performance Considerations' },
  { key: 'regression_readiness', label: 'Regression Readiness' },
  { key: 'test_design_quality_clear', label: 'Test Design Quality (CLEAR)' },
];

const BAR_COLORS = [
  '#4ade80',
  '#fdba74',
  '#c084fc',
  '#7dd3fc',
  '#fb923c',
  '#fb7185',
  '#d4a574',
  '#86efac',
];

function riskDisplayLabel(riskLevel) {
  const r = String(riskLevel || '').toUpperCase();
  if (r === 'LOW') return 'Low RISK';
  if (r === 'HIGH') return 'High RISK';
  return 'Medium RISK';
}

function riskToneClass(riskLevel) {
  const r = String(riskLevel || '').toUpperCase();
  if (r === 'LOW') return 'coverage-risk-low';
  if (r === 'HIGH') return 'coverage-risk-high';
  return 'coverage-risk-medium';
}

/**
 * @param {{ overall_score?: number, risk_level?: string, dimensions?: Record<string, number> } | null | undefined} analysis
 */
export default function CoverageAnalysisDashboard({ analysis }) {
  const dims = analysis?.dimensions;

  const rows = useMemo(() => {
    if (!dims || typeof dims !== 'object') return [];
    return DIMENSION_ROWS.map((row, i) => ({
      ...row,
      value: Math.max(0, Math.min(100, Number(dims[row.key]) || 0)),
      color: BAR_COLORS[i % BAR_COLORS.length],
    }));
  }, [dims]);

  if (!analysis || typeof analysis.overall_score !== 'number' || !rows.length) {
    return null;
  }

  const overall = Math.max(0, Math.min(100, Math.round(Number(analysis.overall_score))));
  const risk = analysis.risk_level || 'MEDIUM';

  return (
    <div className="coverage-dashboard">
      <div className="coverage-dashboard-grid">
        <div className="coverage-card coverage-overall-card">
          <div className="coverage-overall-header">
            <span className="coverage-shield-icon" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path
                  d="M12 2L4 5v6c0 5.25 3.5 10.15 8 11 4.5-.85 8-5.75 8-11V5l-8-3z"
                  fill="currentColor"
                  opacity="0.25"
                />
                <path
                  d="M9.5 12.5l1.8 1.8 3.7-3.7"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <h3 className="coverage-overall-title">Overall Score</h3>
          </div>
          <div className={`coverage-overall-score ${riskToneClass(risk)}`}>{overall}/100</div>
          <div className={`coverage-risk-label ${riskToneClass(risk)}`}>{riskDisplayLabel(risk)}</div>
        </div>

        <div className="coverage-card coverage-breakdown-card">
          <h3 className="coverage-breakdown-title">Coverage Analysis</h3>
          <ul className="coverage-dimension-list">
            {rows.map((row) => (
              <li key={row.key} className="coverage-dimension-row">
                <div className="coverage-dimension-label">{row.label}</div>
                <div className="coverage-dimension-bar-wrap">
                  <div
                    className="coverage-dimension-bar"
                    style={{ width: `${row.value}%`, backgroundColor: row.color }}
                  />
                </div>
                <div className="coverage-dimension-pct">{row.value}%</div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

/** Aggregate per-story coverage objects from bulk hierarchy (mean per dimension). */
export function aggregateCoverageFromBulkHierarchy(bulkHierarchy) {
  if (!Array.isArray(bulkHierarchy)) return null;
  const analyses = [];
  for (const epic of bulkHierarchy) {
    const stories = Array.isArray(epic?.stories) ? epic.stories : [];
    for (const s of stories) {
      const ca = s?.coverage_analysis;
      if (ca && typeof ca === 'object' && ca.dimensions) analyses.push(ca);
    }
  }
  if (!analyses.length) return null;
  const dimensions = {};
  for (const { key } of DIMENSION_ROWS) {
    const vals = analyses.map((a) => Number(a.dimensions[key])).filter((n) => !Number.isNaN(n));
    dimensions[key] = vals.length ? Math.round(vals.reduce((x, y) => x + y, 0) / vals.length) : 0;
  }
  const overallVals = DIMENSION_ROWS.map(({ key }) => dimensions[key]);
  const overall_score = Math.round(overallVals.reduce((a, b) => a + b, 0) / overallVals.length);
  let risk_level = 'MEDIUM';
  if (overall_score >= 80) risk_level = 'LOW';
  else if (overall_score < 60) risk_level = 'HIGH';
  return { overall_score, risk_level, dimensions };
}
