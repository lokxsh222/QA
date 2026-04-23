import React, { useMemo } from 'react';
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  Tooltip,
  Legend
} from 'recharts';

const COLORS = ['#22c55e', '#ef4444', '#eab308'];
const COLORS_STROKE = ['#14532d', '#7f1d1d', '#713f12'];

const CustomTooltip = ({ active, payload }) => {
  if (!active || !payload?.length) return null;
  const item = payload[0];
  const total = payload.reduce((s, p) => s + (p.payload?.value ?? 0), 0);
  const pct = total ? Math.round((item.payload?.value / total) * 100) : 0;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-label">{item.name}</div>
      <div className="chart-tooltip-item">
        Count: <span className="chart-tooltip-value">{item.value}</span>
      </div>
      <div className="chart-tooltip-item">
        Share: <span className="chart-tooltip-value">{pct}%</span>
      </div>
    </div>
  );
};

function TestDistributionChart({ data }) {
  const totals = useMemo(() => {
    return (data || []).reduce(
      (acc, item) => {
        acc.passed += item.passed || 0;
        acc.failed += item.failed || 0;
        acc.pending += item.pending || 0;
        return acc;
      },
      { passed: 0, failed: 0, pending: 0 }
    );
  }, [data]);

  const hasData = totals.passed + totals.failed + totals.pending > 0;
  const pieData = useMemo(
    () =>
      [
        { name: 'Passed', value: totals.passed },
        { name: 'Failed', value: totals.failed },
        { name: 'Pending', value: totals.pending }
      ].filter((d) => d.value > 0),
    [totals.passed, totals.failed, totals.pending]
  );

  if (!hasData) {
    return (
      <div className="test-distribution-chart chart-empty-wrapper">
        <div className="chart-empty-state">Run tests to see distribution</div>
      </div>
    );
  }

  return (
    <div className="test-distribution-chart charts-dark">
      <ResponsiveContainer width="100%" height={320}>
        <PieChart margin={{ top: 16, right: 16, bottom: 16, left: 16 }}>
          <defs>
            {COLORS.map((color, i) => (
              <linearGradient key={i} id={`dist-gradient-${i}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={1} />
                <stop offset="100%" stopColor={color} stopOpacity={0.75} />
              </linearGradient>
            ))}
          </defs>
          <Pie
            data={pieData}
            dataKey="value"
            nameKey="name"
            cx="50%"
            cy="50%"
            innerRadius="52%"
            outerRadius="82%"
            paddingAngle={2}
            strokeWidth={2}
            stroke="#1a1a1a"
          >
            {pieData.map((_, index) => (
              <Cell key={`cell-${index}`} fill={`url(#dist-gradient-${index})`} stroke={COLORS_STROKE[index]} />
            ))}
          </Pie>
          <Tooltip content={<CustomTooltip />} />
          <Legend layout="horizontal" align="center" verticalAlign="bottom" />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

export default TestDistributionChart;
