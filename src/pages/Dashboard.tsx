import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChevronDown, Info, Loader2 } from 'lucide-react';
import {
  fetchDashboardExecutions,
  fetchDashboardMetrics,
  timePresetToRangeStart,
  type DashboardExecutionRow,
  type DashboardMetrics,
} from '@/api/dashboard';
import { WelcomeHeaderBar } from '@/components/WelcomeHeaderBar';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/** Chart + severity colors aligned with the QA dashboard mock */
const EXEC_COLORS = {
  passed: '#22c55e',
  failed: '#ef4444',
  blocked: '#f97316',
  notExecuted: '#71717a',
} as const;

const BUG_COLORS = {
  critical: '#ef4444',
  high: '#f97316',
  medium: '#d4a574',
  low: '#3b82f6',
} as const;

const ACCENT_BTN = 'bg-[#d4a574] text-[#1a1a1a] hover:bg-[#c49a6c] dark:bg-[#d4a574] dark:text-[#1a1a1a]';

/** Industry domains — complete catalog for dashboard filtering (demo data). */
const DOMAIN_OPTIONS: string[] = [
  'All',
  'Banking & Financial Services (BFSI)',
  'Healthcare',
  'Healthcare & Life Sciences',
  'Retail',
  'Retail & E-Commerce',
  'Telecom',
  'Telecommunications',
  'Manufacturing',
  'Manufacturing & Supply Chain',
  'Logistics',
  'Logistics & Transportation',
  'Education',
  'Education & EdTech',
  'Insurance',
  'Government',
  'Government & Public Sector',
  'IT-SaaS',
  'Information Technology & SaaS',
  'AI-Analytics',
  'Data & Analytics / AI',
  'Gaming-Media',
  'Gaming & Media',
  'Energy',
  'Energy & Utilities',
  'RealEstate',
  'Real Estate & Construction',
  'Travel',
  'Travel & Hospitality',
  'HR-Payroll',
  'HR & Payroll Systems',
  'FMCG',
  'FMCG & Consumer Goods',
  'CapitalMarkets',
  'Capital Markets',
  'Cybersecurity',
  'Automotive',
  'Automotive & Mobility',
];

/** Domain rows shown in multi-select (excludes aggregate “All”). */
const DOMAIN_MULTI_OPTIONS = DOMAIN_OPTIONS.filter((d) => d !== 'All');

const PLATFORM_OPTIONS = ['All', 'Web', 'iOS', 'Android', 'API'];
/** Platform values for multi-select (excludes “All”). */
const PLATFORM_MULTI_VALUES = PLATFORM_OPTIONS.slice(1);

/**
 * Demo catalog — projects tagged with domains & platforms they run under.
 * Projects dropdown lists only rows matching selected domains ∪ platforms (AND logic across facets).
 */
const PROJECT_CATALOG: { name: string; domains: string[]; platforms: string[] }[] = [
  {
    name: 'Customer Onboarding',
    domains: ['Banking & Financial Services (BFSI)', 'Retail & E-Commerce'],
    platforms: ['Web', 'iOS', 'Android'],
  },
  {
    name: 'Payments Reconciliation',
    domains: ['Banking & Financial Services (BFSI)', 'Information Technology & SaaS'],
    platforms: ['Web', 'API'],
  },
  {
    name: 'Identity Verification',
    domains: ['Healthcare & Life Sciences', 'Cybersecurity', 'Government & Public Sector'],
    platforms: ['Web', 'API'],
  },
  {
    name: 'Loan Origination',
    domains: ['Banking & Financial Services (BFSI)', 'Capital Markets'],
    platforms: ['Web', 'iOS'],
  },
  {
    name: 'Fraud Detection Engine',
    domains: ['Data & Analytics / AI', 'Cybersecurity', 'Banking & Financial Services (BFSI)'],
    platforms: ['API', 'Web'],
  },
  {
    name: 'Telecom Billing Portal',
    domains: ['Telecommunications', 'IT-SaaS'],
    platforms: ['Web', 'Android'],
  },
  {
    name: 'Supply Chain Tracker',
    domains: ['Manufacturing & Supply Chain', 'Logistics & Transportation'],
    platforms: ['Web', 'API'],
  },
  {
    name: 'E-Commerce Checkout',
    domains: ['Retail', 'Retail & E-Commerce'],
    platforms: ['Web', 'iOS', 'Android'],
  },
  {
    name: 'EHR Integration Hub',
    domains: ['Healthcare', 'Healthcare & Life Sciences'],
    platforms: ['API', 'Web'],
  },
  {
    name: 'EdTech LMS',
    domains: ['Education', 'Education & EdTech'],
    platforms: ['Web', 'iOS'],
  },
  {
    name: 'Insurance Claims',
    domains: ['Insurance'],
    platforms: ['Web', 'API'],
  },
  {
    name: 'Smart Meter Dashboard',
    domains: ['Energy', 'Energy & Utilities'],
    platforms: ['Web'],
  },
  {
    name: 'Travel Booking Mobile',
    domains: ['Travel', 'Travel & Hospitality'],
    platforms: ['iOS', 'Android'],
  },
  {
    name: 'HR Payroll SaaS',
    domains: ['HR-Payroll', 'HR & Payroll Systems', 'Information Technology & SaaS'],
    platforms: ['Web', 'API'],
  },
  {
    name: 'Government Permit Portal',
    domains: ['Government', 'Government & Public Sector'],
    platforms: ['Web'],
  },
  {
    name: 'Gaming Loyalty App',
    domains: ['Gaming-Media', 'Gaming & Media'],
    platforms: ['Android', 'iOS'],
  },
  {
    name: 'Real Estate Listings',
    domains: ['RealEstate', 'Real Estate & Construction'],
    platforms: ['Web', 'iOS'],
  },
  {
    name: 'FMCG Field Sales',
    domains: ['FMCG', 'FMCG & Consumer Goods', 'Logistics'],
    platforms: ['Android', 'Web'],
  },
  {
    name: 'Automotive Telematics',
    domains: ['Automotive', 'Automotive & Mobility'],
    platforms: ['API', 'Android'],
  },
  {
    name: 'AI Analytics Workspace',
    domains: ['AI-Analytics', 'Data & Analytics / AI'],
    platforms: ['Web', 'API'],
  },
  {
    name: 'Cyber Threat Monitor',
    domains: ['Cybersecurity'],
    platforms: ['API', 'Web'],
  },
  {
    name: 'Telecom Network OSS',
    domains: ['Telecom', 'Telecommunications'],
    platforms: ['API', 'Web'],
  },
  {
    name: 'Manufacturing MES Bridge',
    domains: ['Manufacturing', 'Manufacturing & Supply Chain'],
    platforms: ['Web', 'API'],
  },
  {
    name: 'Logistics Fleet Mobile',
    domains: ['Logistics', 'Logistics & Transportation'],
    platforms: ['Android', 'iOS'],
  },
  {
    name: 'Capital Markets Trading UI',
    domains: ['CapitalMarkets', 'Capital Markets', 'Banking & Financial Services (BFSI)'],
    platforms: ['Web'],
  },
];

const TIME_OPTIONS = [
  { label: 'Last 7 days', value: '7d' },
  { label: 'Last 30 days', value: '30d' },
  { label: 'Last 90 days', value: '90d' },
  { label: 'All time', value: 'all' },
] as const;

/** Tooltip copy for KPI tiles (values from `GET /api/qa/dashboard/metrics`). */
const METRIC_INFO = {
  avgTestCaseQuality: {
    info: 'Composite AI score for generated tests: structure, assertions, traceability to requirements, and maintainability.',
  },
  requirementReadiness: {
    info: 'Share of Jira stories marked ready for test vs needing clarification or incomplete acceptance criteria.',
  },
  projectsExecuted: {
    info: 'Distinct projects with at least one execution in the filtered time range.',
  },
  totalCasesExecuted: {
    info: 'Distinct test cases linked to executions in the filtered population.',
  },
  totalStories: {
    info: 'Distinct Jira stories linked to executions in scope.',
  },
  generatedTests: {
    info: 'Test cases stored from generation and execute workflows.',
  },
  testsExecuted: {
    info: 'Test cases with passed or failed status in scope.',
  },
  passRate: {
    info: 'Passed cases divided by executed (passed + failed) cases.',
  },
  bugsFound: {
    info: 'Failed test cases in scope (from Postgres `test_case`).',
  },
  qaConfidence: {
    info: 'Weighted readiness from pass rate, quality score, and critical failures.',
  },
} as const;

type MetricKey = keyof typeof METRIC_INFO;

function formatMetricValue(key: MetricKey, m: DashboardMetrics): string {
  switch (key) {
    case 'avgTestCaseQuality':
    case 'requirementReadiness':
    case 'passRate':
      return `${Number(m[key]).toFixed(1)}%`;
    case 'qaConfidence':
      return `${Math.round(m.qaConfidence)}/100`;
    default:
      return String(m[key] ?? 0);
  }
}

function metricHint(key: MetricKey, m: DashboardMetrics | null): string {
  if (!m) return 'Loading…';
  const h = m.hints?.[key];
  return (typeof h === 'string' && h.trim()) || '—';
}

function metricDisplayValue(key: MetricKey, m: DashboardMetrics | null, loading: boolean): string {
  if (loading && !m) return '—';
  if (!m) return '—';
  return formatMetricValue(key, m);
}

function buildQaRecommendations(m: DashboardMetrics | null, loading: boolean): string[] {
  if (loading && !m) return ['Loading metrics from the database…'];
  if (!m) return ['Metrics could not be loaded. Check that the BFF is running on port 8080 and click Apply.'];
  const recs: string[] = [];
  if (m.testsExecuted === 0) {
    recs.push('No executed test cases in the selected filters. Run Execute Workflow or widen the time range to All time.');
  } else {
    if (m.passRate < 80) {
      recs.push(
        `Pass rate is ${m.passRate.toFixed(1)}% across ${m.testsExecuted} executed case(s). Review failures in Execute Workflow or Defect Retesting.`
      );
    } else {
      recs.push(`Pass rate is ${m.passRate.toFixed(1)}% (${m.testsExecuted} executed case(s) in scope).`);
    }
    if (m.bugsFound > 0) {
      const crit = m.bugSeverity?.critical ?? 0;
      recs.push(
        `${m.bugsFound} failed case(s) stored in the database${crit > 0 ? ` (${crit} critical)` : ''}.`
      );
    }
    if (m.generatedTests > 0 && m.testsExecuted < m.generatedTests) {
      const pct = Math.round((m.testsExecuted / m.generatedTests) * 100);
      recs.push(`Execution coverage is ${pct}% of ${m.generatedTests} generated test case(s).`);
    }
    if (m.requirementReadiness < 100) {
      recs.push(`Requirement readiness is ${m.requirementReadiness.toFixed(1)}% across ${m.totalStories} stories.`);
    }
  }
  if (recs.length === 0) {
    recs.push('No actionable signals for the current filter. Adjust domain, project, or time range.');
  }
  return recs;
}

function ChartEmptyState({ message }: { message: string }) {
  return (
    <div className="flex h-full min-h-[200px] items-center justify-center rounded-md border border-dashed border-border/60 bg-muted/20 px-4 text-center text-sm text-muted-foreground">
      {message}
    </div>
  );
}

const CHART_SECTION_TOOLTIPS = {
  projectExecutionSummary:
    'Stacked bars show daily execution volume by outcome: Passed, Failed, Blocked, and Not executed. Dashboard filters narrow scope; hover a bar for exact counts.',
  executionStatus:
    'Distribution of executions as Passed, Failed, Blocked, and Not executed. The center shows total volume; the legend lists counts per category.',
  bugSeverity:
    'Open defects grouped by severity (Critical → Low). Bar length is proportional to count in this snapshot.',
  qaRecommendations:
    'Suggestions derived from live Postgres metrics (pass rate, failures, coverage) for the current filters.',
} as const;

const METRIC_INFO_BTN =
  'shrink-0 rounded-full p-0.5 text-muted-foreground transition-colors hover:text-[#d4a574] dark:hover:text-[#e8c088] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

function DashboardChartTitle({ title, info }: { title: string; info: string }) {
  return (
    <div className="flex items-start justify-between gap-2">
      <CardTitle className="min-w-0 flex-1 pr-1 text-base font-semibold leading-snug">{title}</CardTitle>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={cn(METRIC_INFO_BTN, 'mt-0.5')}
            aria-label={`About this section: ${title}`}
          >
            <Info className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" align="end" className="max-w-[min(100vw-2rem,18rem)]">
          <p className="mb-1 font-semibold text-foreground">{title}</p>
          <p className="font-normal text-muted-foreground">{info}</p>
        </TooltipContent>
      </Tooltip>
    </div>
  );
}

function MetricTile({
  label,
  value,
  hint,
  info,
}: {
  label: string;
  value: string;
  hint: string;
  info: string;
}) {
  return (
    <Card className={cn('border-border/60 shadow-sm', 'dark:border-border')}>
      <CardContent className="p-4 sm:p-5">
        <div className="mb-2 flex items-start justify-between gap-2">
          <p className="min-w-0 flex-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground leading-snug pr-1">
            {label}
          </p>
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className={METRIC_INFO_BTN} aria-label={`What this metric means: ${label}`}>
                <Info className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" align="end" className="max-w-[min(100vw-2rem,18rem)]">
              <p className="mb-1 font-semibold text-foreground">{label}</p>
              <p className="font-normal text-muted-foreground">{info}</p>
            </TooltipContent>
          </Tooltip>
        </div>
        <p className="text-2xl sm:text-[26px] font-bold tabular-nums tracking-tight text-foreground">{value}</p>
        <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">{hint}</p>
      </CardContent>
    </Card>
  );
}

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { name: string; value: number; color: string }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-md">
      {label != null && <p className="font-semibold text-foreground mb-1">{label}</p>}
      <ul className="space-y-0.5">
        {payload.map((p) => (
          <li key={p.name} className="flex items-center gap-2 text-muted-foreground">
            <span className="h-2 w-2 rounded-sm shrink-0" style={{ backgroundColor: p.color }} />
            <span>
              {p.name}: <span className="font-medium text-foreground">{p.value}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function Dashboard({ onQuickNew }: { onQuickNew?: () => void }) {
  const [selectedDomains, setSelectedDomains] = useState<string[]>([]);
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>([]);
  const [project, setProject] = useState('All');
  const [timePreset, setTimePreset] = useState<(typeof TIME_OPTIONS)[number]['value']>('all');

  const [executions, setExecutions] = useState<DashboardExecutionRow[]>([]);
  const [selectedExecutionUid, setSelectedExecutionUid] = useState('');
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [apiLoading, setApiLoading] = useState(false);
  const [apiError, setApiError] = useState('');

  const loadDashboard = useCallback(
    async (filterOverride?: {
      timePreset?: (typeof TIME_OPTIONS)[number]['value'];
      project?: string;
      domains?: string[];
      platforms?: string[];
    }) => {
      const preset = filterOverride?.timePreset ?? timePreset;
      const projectFilter = filterOverride?.project ?? project;
      const domainFilter = filterOverride?.domains ?? selectedDomains;
      const platformFilter = filterOverride?.platforms ?? selectedPlatforms;

      setApiLoading(true);
      setApiError('');
      try {
        const range = timePresetToRangeStart(preset);
        const [metricsData, list] = await Promise.all([
          fetchDashboardMetrics({
            rangeStartIso: range,
            project: projectFilter,
            domains: domainFilter,
            platforms: platformFilter,
          }),
          fetchDashboardExecutions(range),
        ]);
        setMetrics(metricsData);
        setExecutions(list);
        if (list.length === 0) {
          setSelectedExecutionUid('');
        } else {
          setSelectedExecutionUid((cur) => {
            const has = list.some((item) => item.execution_uid === cur);
            return has ? cur : list[0].execution_uid;
          });
        }
      } catch (e) {
        setMetrics(null);
        setExecutions([]);
        setSelectedExecutionUid('');
        setApiError(e instanceof Error ? e.message : 'Failed to load dashboard');
      } finally {
        setApiLoading(false);
      }
    },
    [timePreset, project, selectedDomains, selectedPlatforms]
  );

  const loadDashboardRef = useRef(loadDashboard);
  loadDashboardRef.current = loadDashboard;

  useEffect(() => {
    void loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial load only
  }, []);

  useEffect(() => {
    const onFocus = () => {
      void loadDashboardRef.current();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  const executionOptions = useMemo(() => {
    return executions.map((ex) => {
      const label = [ex.jira_issue_key, ex.jira_test_execution_key].filter(Boolean).join(' · ');
      const short = ex.execution_uid ? `${ex.execution_uid.slice(0, 8)}…` : '';
      return {
        uid: ex.execution_uid,
        label: label || short || ex.execution_uid,
      };
    });
  }, [executions]);

  const filteredProjectNames = useMemo(() => {
    let rows = PROJECT_CATALOG;
    if (selectedDomains.length > 0) {
      rows = rows.filter((r) => r.domains.some((d) => selectedDomains.includes(d)));
    }
    if (selectedPlatforms.length > 0) {
      rows = rows.filter((r) => r.platforms.some((p) => selectedPlatforms.includes(p)));
    }
    return [...rows.map((r) => r.name)].sort((a, b) => a.localeCompare(b));
  }, [selectedDomains, selectedPlatforms]);

  const projectOptions = useMemo(() => ['All', ...filteredProjectNames], [filteredProjectNames]);

  useEffect(() => {
    if (project !== 'All' && !filteredProjectNames.includes(project)) {
      setProject('All');
    }
  }, [filteredProjectNames, project]);

  const timeLabel = TIME_OPTIONS.find((t) => t.value === timePreset)?.label ?? 'Last 30 days';

  const barExecutionData = useMemo(() => {
    const raw = metrics?.chart_data;
    if (!Array.isArray(raw) || raw.length === 0) return [];
    return raw.map((row) => {
      const label = row.day != null ? String(row.day) : row.name != null ? String(row.name) : '—';
      const day = label.length > 14 ? `${label.slice(0, 12)}…` : label;
      return {
        day,
        passed: Number(row.passed) || 0,
        failed: Number(row.failed) || 0,
        blocked: Number(row.blocked) || 0,
        notExecuted: Number(row.notExecuted ?? row.pending) || 0,
      };
    });
  }, [metrics]);

  const hasBarChartData = useMemo(
    () => barExecutionData.some((r) => r.passed + r.failed + r.blocked + r.notExecuted > 0),
    [barExecutionData]
  );

  const barStackMax = useMemo(() => {
    let m = 0;
    for (const r of barExecutionData) {
      m = Math.max(m, r.passed + r.failed + r.blocked + r.notExecuted);
    }
    return m > 0 ? Math.ceil(m * 1.1) : 220;
  }, [barExecutionData]);

  const donutData = useMemo(() => {
    const status = metrics?.test_case_status_data;
    if (!Array.isArray(status) || status.length === 0) {
      return [];
    }
    const colorMap: Record<string, string> = {
      passed: EXEC_COLORS.passed,
      failed: EXEC_COLORS.failed,
      blocked: EXEC_COLORS.blocked,
      pending: EXEC_COLORS.notExecuted,
      skipped: EXEC_COLORS.notExecuted,
      not_executed: EXEC_COLORS.notExecuted,
    };
    return status.map((s) => {
      const key = String(s.status || 'unknown').toLowerCase();
      return {
        name: String(s.status || 'Unknown'),
        value: Number(s.value) || 0,
        color: colorMap[key] || EXEC_COLORS.notExecuted,
      };
    });
  }, [metrics]);

  const totalExecution = donutData.reduce((s, d) => s + d.value, 0);

  const qaRecommendations = useMemo(
    () => buildQaRecommendations(metrics, apiLoading),
    [metrics, apiLoading]
  );

  const bugRows = useMemo(() => {
    const sev = metrics?.bugSeverity;
    return [
      { label: 'Critical', count: sev?.critical ?? 0, color: BUG_COLORS.critical },
      { label: 'High', count: sev?.high ?? 0, color: BUG_COLORS.high },
      { label: 'Medium', count: sev?.medium ?? 0, color: BUG_COLORS.medium },
      { label: 'Low', count: sev?.low ?? 0, color: BUG_COLORS.low },
    ];
  }, [metrics]);
  const bugMax = Math.max(...bugRows.map((b) => b.count), 1);

  return (
    <div className="min-h-full bg-background text-foreground">
      <WelcomeHeaderBar onQuickNew={onQuickNew} />

      <div className="px-4 sm:px-6 lg:px-8 py-6 space-y-6 max-w-[1600px] mx-auto animate-in fade-in duration-300">
        <div className="flex flex-wrap items-center gap-2">
          <MultiSelectFilter
            label="Domain"
            options={DOMAIN_MULTI_OPTIONS}
            selected={selectedDomains}
            onChange={setSelectedDomains}
            menuClassName="min-w-[min(100vw-2rem,26rem)] max-h-[min(70vh,22rem)] overflow-y-auto"
            triggerClassName="max-w-[min(92vw,280px)] justify-between"
          />
          <FilterDropdown label="Projects" value={project} options={projectOptions} onChange={setProject} />
          <MultiSelectFilter
            label="Platform"
            options={PLATFORM_MULTI_VALUES}
            selected={selectedPlatforms}
            onChange={setSelectedPlatforms}
            triggerClassName="max-w-[min(92vw,220px)] justify-between"
          />
          <TimePresetDropdown value={timePreset} onChange={setTimePreset} />
          {executionOptions.length > 0 && (
            <FilterDropdown
              label="Run"
              value={selectedExecutionUid}
              options={executionOptions.map((e) => e.uid)}
              optionLabels={Object.fromEntries(executionOptions.map((e) => [e.uid, e.label]))}
              onChange={setSelectedExecutionUid}
              triggerClassName="max-w-[min(92vw,320px)] justify-between"
            />
          )}
          <Button
            type="button"
            size="sm"
            className={cn('h-9 font-medium gap-2', ACCENT_BTN)}
            disabled={apiLoading}
            onClick={() => void loadDashboard()}
          >
            {apiLoading ? <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden /> : null}
            Apply
          </Button>
          <button
            type="button"
            className="text-sm text-muted-foreground hover:text-[#d4a574] px-2 py-1.5"
            onClick={() => {
              setSelectedDomains([]);
              setSelectedPlatforms([]);
              setProject('All');
              setTimePreset('all');
              void loadDashboard({
                timePreset: 'all',
                project: 'All',
                domains: [],
                platforms: [],
              });
            }}
          >
            Clear all
          </button>
          <span className="text-xs text-muted-foreground ml-auto hidden lg:inline">Showing: {timeLabel}</span>
          {metrics && !apiError ? (
            <span className="text-xs text-emerald-600 dark:text-emerald-400 w-full lg:w-auto">
              Live metrics from database
            </span>
          ) : null}
          {apiError ? (
            <span className="text-xs text-destructive w-full lg:w-auto">{apiError}</span>
          ) : null}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
          {(Object.keys(METRIC_INFO) as MetricKey[]).map((key) => (
            <MetricTile
              key={key}
              label={
                {
                  avgTestCaseQuality: 'Avg test case quality',
                  requirementReadiness: 'Requirement readiness',
                  projectsExecuted: 'Projects executed',
                  totalCasesExecuted: 'Total cases executed',
                  totalStories: 'Total stories',
                  generatedTests: 'Generated tests',
                  testsExecuted: 'Tests executed',
                  passRate: 'Pass rate',
                  bugsFound: 'Bugs found',
                  qaConfidence: 'QA confidence',
                }[key]
              }
              value={metricDisplayValue(key, metrics, apiLoading)}
              hint={metricHint(key, metrics)}
              info={METRIC_INFO[key].info}
            />
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-6">
          <Card
            className={cn(
              'lg:col-span-2 border-border/60 dark:border-border'
            )}
          >
            <CardHeader className="pb-2 pt-5 px-5">
              <DashboardChartTitle
                title="Project execution summary"
                info={CHART_SECTION_TOOLTIPS.projectExecutionSummary}
              />
            </CardHeader>
            <CardContent className="px-2 sm:px-5 pb-5">
              <div className="h-[300px] w-full min-w-0">
                {!hasBarChartData ? (
                  <ChartEmptyState message="No daily execution activity in the selected time range. Try All time or run Execute Workflow." />
                ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={barExecutionData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border/40" vertical={false} />
                    <XAxis dataKey="day" tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis
                      tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }}
                      axisLine={false}
                      tickLine={false}
                      domain={[0, barStackMax]}
                    />
                    <RechartsTooltip
                      cursor={false}
                      content={({ active, payload, label }) => (
                        <ChartTooltip
                          active={active}
                          label={label}
                          payload={payload?.map((p) => {
                            const fill = (p as { fill?: string }).fill;
                            return {
                              name: String(p.name ?? p.dataKey ?? ''),
                              value: Number(p.value),
                              color: fill || String(p.color ?? '#888'),
                            };
                          })}
                        />
                      )}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} formatter={(value) => <span className="text-muted-foreground">{value}</span>} />
                    <Bar dataKey="passed" name="Passed" stackId="exec" fill={EXEC_COLORS.passed} radius={[0, 0, 0, 0]} />
                    <Bar dataKey="failed" name="Failed" stackId="exec" fill={EXEC_COLORS.failed} radius={[0, 0, 0, 0]} />
                    <Bar dataKey="blocked" name="Blocked" stackId="exec" fill={EXEC_COLORS.blocked} radius={[0, 0, 0, 0]} />
                    <Bar
                      dataKey="notExecuted"
                      name="Not executed"
                      stackId="exec"
                      fill={EXEC_COLORS.notExecuted}
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className={cn('border-border/60 dark:border-border')}>
            <CardHeader className="pb-2 pt-5 px-5">
              <DashboardChartTitle title="Execution status" info={CHART_SECTION_TOOLTIPS.executionStatus} />
            </CardHeader>
            <CardContent className="pb-5 px-5">
              <div className="relative mx-auto h-[240px] w-full max-w-[280px]">
                {totalExecution <= 0 ? (
                  <ChartEmptyState message="No test case status data for the current filters." />
                ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={donutData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={68}
                      outerRadius={96}
                      paddingAngle={1}
                      strokeWidth={0}
                    >
                      {donutData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <RechartsTooltip
                      cursor={false}
                      content={({ active, payload }) =>
                        active && payload?.[0] ? (
                          <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-md">
                            <span className="font-medium text-foreground">{String(payload[0].name)}</span>:{' '}
                            <span className="tabular-nums">{payload[0].value as number}</span>
                          </div>
                        ) : null
                      }
                    />
                  </PieChart>
                </ResponsiveContainer>
                )}
                {totalExecution > 0 ? (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pt-2">
                  <span className="text-[11px] uppercase tracking-wide text-muted-foreground">Total execution</span>
                  <span className="text-2xl font-bold tabular-nums text-foreground">{totalExecution}</span>
                </div>
                ) : null}
              </div>
              <ul className="mt-4 flex flex-col gap-2 text-xs">
                {donutData.map((d) => (
                  <li key={d.name} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <span className="h-2.5 w-2.5 rounded-sm shrink-0" style={{ backgroundColor: d.color }} />
                      {d.name}
                    </span>
                    <span className="font-medium tabular-nums text-foreground">{d.value}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-6">
          <Card className={cn('border-border/60 dark:border-border')}>
            <CardHeader className="pb-2 pt-5 px-5">
              <DashboardChartTitle
                title="Bug severity distribution"
                info={CHART_SECTION_TOOLTIPS.bugSeverity}
              />
            </CardHeader>
            <CardContent className="space-y-4 px-5 pb-5">
              {bugRows.map((row) => (
                <div key={row.label}>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="font-medium text-foreground">{row.label}</span>
                    <span className="tabular-nums text-muted-foreground">{row.count}</span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted/60">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${(row.count / bugMax) * 100}%`,
                        backgroundColor: row.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card className={cn('border-border/60 dark:border-border')}>
            <CardHeader className="pb-2 pt-5 px-5">
              <DashboardChartTitle title="QA recommendations" info={CHART_SECTION_TOOLTIPS.qaRecommendations} />
            </CardHeader>
            <CardContent className="px-5 pb-5">
              <ul className="list-disc space-y-3 pl-4 text-sm text-muted-foreground leading-relaxed marker:text-[#d4a574]">
                {qaRecommendations.map((text) => (
                  <li key={text}>
                    <span className="text-foreground/90">{text}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function MultiSelectFilter({
  label,
  options,
  selected,
  onChange,
  menuClassName,
  triggerClassName,
}: {
  label: string;
  options: string[];
  selected: string[];
  onChange: (next: string[]) => void;
  menuClassName?: string;
  triggerClassName?: string;
}) {
  const summary =
    selected.length === 0
      ? 'All'
      : selected.length === 1
        ? selected[0]
        : `${selected.length} selected`;

  const triggerDisplay =
    selected.length === 1 && selected[0].length > 42 ? `${selected[0].slice(0, 40)}…` : summary;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(
            'inline-flex h-9 shrink-0 items-center gap-1 border-border/80 bg-background font-normal',
            triggerClassName
          )}
        >
          <span className="min-w-0 truncate text-left" title={selected.length === 1 ? selected[0] : undefined}>
            {label}: {triggerDisplay}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className={cn('min-w-[220px] max-h-[min(60vh,18rem)] overflow-y-auto p-1', menuClassName)}
      >
        {options.map((opt) => (
          <DropdownMenuCheckboxItem
            key={opt}
            checked={selected.includes(opt)}
            onCheckedChange={(checked) => {
              onChange(
                checked ? [...selected, opt] : selected.filter((x) => x !== opt)
              );
            }}
            className="py-2"
          >
            {opt}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function FilterDropdown({
  label,
  value,
  options,
  onChange,
  menuClassName,
  triggerClassName,
  optionLabels,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
  /** Wider / scrollable menus (e.g. long domain labels) */
  menuClassName?: string;
  triggerClassName?: string;
  /** Map option value → display label (e.g. execution_uid → human label) */
  optionLabels?: Record<string, string>;
}) {
  const displayValue = (optionLabels && value && optionLabels[value]) || value || '—';

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(
            'inline-flex h-9 shrink-0 items-center gap-1 border-border/80 bg-background font-normal',
            triggerClassName
          )}
        >
          <span className="min-w-0 truncate text-left">
            {label}: {displayValue}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className={cn('min-w-[200px] max-h-[min(60vh,18rem)] overflow-y-auto p-1', menuClassName)}>
        {options.map((opt) => (
          <button
            key={opt}
            type="button"
            className={cn(
              'flex w-full items-center rounded-md px-3 py-2 text-left text-sm transition-colors whitespace-normal break-words',
              opt === value ? 'bg-muted font-medium' : 'hover:bg-muted/70'
            )}
            onClick={() => onChange(opt)}
          >
            {(optionLabels && optionLabels[opt]) || opt}
          </button>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TimePresetDropdown({
  value,
  onChange,
}: {
  value: (typeof TIME_OPTIONS)[number]['value'];
  onChange: (v: (typeof TIME_OPTIONS)[number]['value']) => void;
}) {
  const label = TIME_OPTIONS.find((t) => t.value === value)?.label ?? 'Last 30 days';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-9 gap-1 border-border/80 bg-background font-normal">
          Time: {label} <ChevronDown className="h-4 w-4 opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[220px] p-2">
        {TIME_OPTIONS.map(({ label: l, value: v }) => (
          <button
            key={v}
            type="button"
            className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-muted"
            onClick={() => onChange(v)}
          >
            <Checkbox checked={value === v} onCheckedChange={() => onChange(v)} className="rounded-full pointer-events-none" />
            {l}
          </button>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
