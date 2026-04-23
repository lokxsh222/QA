import React, { useMemo } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer
} from 'recharts';

const CustomTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length || !label) return null;
  const value = payload[0]?.value;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-label">{label}</div>
      <div className="chart-tooltip-item">
        Test cases: <span className="chart-tooltip-value">{value}</span>
      </div>
    </div>
  );
};

function TestCaseMethodChart({ data }) {
  const safeData = useMemo(() => (Array.isArray(data) ? data : []), [data]);
  const hasData = safeData.length > 0;

  if (!hasData) {
    return (
      <div className="test-case-method-chart chart-empty-wrapper">
        <div className="chart-empty-state">No test case data</div>
      </div>
    );
  }

  return (
    <div className="test-case-method-chart charts-dark">
      <ResponsiveContainer width="100%" height={320}>
        <BarChart
          data={safeData}
          margin={{ top: 16, right: 20, bottom: 40, left: 16 }}
          barCategoryGap="22%"
        >
          <defs>
            <linearGradient id="method-bar-gold" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#D2A657" stopOpacity={1} />
              <stop offset="100%" stopColor="#b8924a" stopOpacity={1} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="4 6" stroke="#25282e" vertical={false} />
          <XAxis
            dataKey="method"
            tick={{ fill: '#9ca3af', fontSize: 12 }}
            axisLine={{ stroke: '#2f333a' }}
            tickLine={{ stroke: '#2f333a' }}
          />
          <YAxis
            tick={{ fill: '#9ca3af', fontSize: 12 }}
            axisLine={{ stroke: '#2f333a' }}
            tickLine={{ stroke: '#2f333a' }}
          />
          <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(42,42,42,0.4)' }} />
          <Bar dataKey="count" fill="url(#method-bar-gold)" radius={[6, 6, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export default TestCaseMethodChart;
