import React, { useMemo } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer
} from 'recharts';

const CustomTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length || !label) return null;
  const total = payload.reduce((s, p) => s + (p.value ?? 0), 0);
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-label">{label}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="chart-tooltip-item">
          {p.name}: <span className="chart-tooltip-value">{p.value}</span>
        </div>
      ))}
      <div className="chart-tooltip-item">
        Total: <span className="chart-tooltip-value">{total}</span>
      </div>
    </div>
  );
};

function TestExecutionChart({ data }) {
  const safeData = useMemo(() => (Array.isArray(data) ? data : []), [data]);
  const hasData = safeData.length > 0;

  if (!hasData) {
    return (
      <div className="test-execution-chart chart-empty-wrapper">
        <div className="chart-empty-state">Run tests to see results by feature</div>
      </div>
    );
  }

  return (
    <div className="test-execution-chart charts-dark">
      <ResponsiveContainer width="100%" height={380}>
        <BarChart
          data={safeData}
          margin={{ top: 16, right: 20, bottom: 56, left: 16 }}
          barGap={2}
          barCategoryGap="18%"
        >
          <defs>
            <linearGradient id="bar-passed" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#22c55e" stopOpacity={1} />
              <stop offset="100%" stopColor="#16a34a" stopOpacity={1} />
            </linearGradient>
            <linearGradient id="bar-failed" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ef4444" stopOpacity={1} />
              <stop offset="100%" stopColor="#dc2626" stopOpacity={1} />
            </linearGradient>
            <linearGradient id="bar-pending" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#eab308" stopOpacity={1} />
              <stop offset="100%" stopColor="#ca8a04" stopOpacity={1} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="4 6" stroke="#25282e" vertical={false} />
          <XAxis
            dataKey="name"
            tick={{ fill: '#9ca3af', fontSize: 12 }}
            axisLine={{ stroke: '#2f333a' }}
            tickLine={{ stroke: '#2f333a' }}
            angle={safeData.length > 4 ? -35 : 0}
            textAnchor={safeData.length > 4 ? 'end' : 'middle'}
          />
          <YAxis
            tick={{ fill: '#9ca3af', fontSize: 12 }}
            axisLine={{ stroke: '#2f333a' }}
            tickLine={{ stroke: '#2f333a' }}
          />
          <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(42,42,42,0.4)' }} />
          <Legend />
          <Bar dataKey="passed" name="Passed" stackId="a" fill="url(#bar-passed)" radius={[0, 0, 0, 0]} />
          <Bar dataKey="failed" name="Failed" stackId="a" fill="url(#bar-failed)" radius={[0, 0, 0, 0]} />
          <Bar dataKey="pending" name="Pending" stackId="a" fill="url(#bar-pending)" radius={[0, 4, 4, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export default TestExecutionChart;
