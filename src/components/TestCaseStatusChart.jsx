import React, { useMemo } from 'react';
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  Tooltip,
  Legend
} from 'recharts';

const STATUS_COLORS = {
  Passed: '#22c55e',
  Failed: '#ef4444',
  Pending: '#eab308',
  Blocked: '#64748b',
  Unknown: '#6b7280'
};

const STATUS_ORDER = ['Passed', 'Failed', 'Pending', 'Blocked', 'Unknown'];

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

function TestCaseStatusChart({ data }) {
  const pieData = useMemo(() => {
    if (!Array.isArray(data) || data.length === 0) return [];
    const ordered = [...data].filter((d) => d.value > 0);
    ordered.sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
    return ordered;
  }, [data]);

  const hasData = pieData.length > 0;
  const colors = useMemo(
    () => pieData.map((d) => STATUS_COLORS[d.status] || STATUS_COLORS.Unknown),
    [pieData]
  );

  if (!hasData) {
    return (
      <div className="test-case-status-chart chart-empty-wrapper">
        <div className="chart-empty-state">No test case data</div>
      </div>
    );
  }

  return (
    <div className="test-case-status-chart charts-dark">
      <ResponsiveContainer width="100%" height={320}>
        <PieChart margin={{ top: 16, right: 16, bottom: 16, left: 16 }}>
          <defs>
            {colors.map((color, i) => (
              <linearGradient key={i} id={`status-gradient-${i}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={1} />
                <stop offset="100%" stopColor={color} stopOpacity={0.75} />
              </linearGradient>
            ))}
          </defs>
          <Pie
            data={pieData}
            dataKey="value"
            nameKey="status"
            cx="50%"
            cy="50%"
            innerRadius="52%"
            outerRadius="82%"
            paddingAngle={2}
            strokeWidth={2}
            stroke="#1a1a1a"
          >
            {pieData.map((_, index) => (
              <Cell key={`cell-${index}`} fill={`url(#status-gradient-${index})`} />
            ))}
          </Pie>
          <Tooltip content={<CustomTooltip />} />
          <Legend layout="horizontal" align="center" verticalAlign="bottom" />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

export default TestCaseStatusChart;
