import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '@/core-api/redux/authStore';
import { useProjectsList } from '@/core-ui/hooks/useProjectsList';
import { Card, CardContent, CardHeader, CardTitle } from '@/core-ui/components/atoms/ui/card';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Checkbox } from '@/core-ui/components/atoms/ui/checkbox';
import { ChevronDown, Info, Star, Zap, MessageSquare } from 'lucide-react';
import { cn } from '@/core-ui/utils/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/core-ui/components/atoms/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/core-ui/components/atoms/ui/tooltip';
import { apiFetchInit } from '@/core-api/api/axiosInstance';
import type { DashboardMetricsResponse } from '@shared/dashboardMetrics';
import {
  type AppliedFilters,
  defaultAppliedFilters,
  dashboardMetricDefs,
  dashboardTimePresets,
  dashboardGenTimeColors,
  dashboardStoryTypeColors,
} from '@/core-ui/interface/dashboard/dashboardPage.interface';
import './DashboardPageWrapper.css';

export function formatGenTime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

export function storyBarColor(type: string): string {
  return dashboardStoryTypeColors[type] ?? '#64748b';
}

export function genTimeColor(bucket: string): string {
  return dashboardGenTimeColors[bucket] ?? '#888';
}

async function fetchDashboardMetrics(filters: AppliedFilters): Promise<DashboardMetricsResponse> {
  const p = new URLSearchParams();
  if (filters.domains.length) p.set('domains', filters.domains.join(','));
  if (filters.platforms.length) p.set('platforms', filters.platforms.join(','));
  if (filters.projectIds.length) p.set('projectIds', filters.projectIds.join(','));
  p.set('preset', filters.preset);
  const res = await fetch(`/api/dashboard/metrics?${p.toString()}`, apiFetchInit());
  const raw = await res.text();
  if (raw.trimStart().startsWith('<')) {
    throw new Error(
      'Dashboard API returned HTML instead of JSON. Use npm run dev (Express + Vite together), not vite alone, so /api routes are served.',
    );
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('Dashboard API returned invalid JSON.');
  }
  if (res.status === 503) {
    const body = data as { message?: string };
    throw new Error(body.message || 'Database required for dashboard metrics.');
  }
  if (!res.ok) {
    const body = data as { message?: string };
    throw new Error(body.message || 'Failed to load dashboard metrics.');
  }
  return data as DashboardMetricsResponse;
}

function InfoIcon({ metricName }: { metricName: string }) {
  const def = dashboardMetricDefs[metricName] || '';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="inline-flex cursor-default text-muted-foreground hover:text-foreground rounded p-0 border-0 bg-transparent"
          aria-label={`Info: ${metricName}`}
        >
          <Info size={14} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" align="end" className="max-w-[280px] text-sm leading-relaxed">
        {def}
      </TooltipContent>
    </Tooltip>
  );
}

function GenTimeDonut({ data }: { data: { name: string; value: number; color: string }[] }) {
  const r = 40;
  const strokeWidth = 14;
  const c = 2 * Math.PI * r;
  const gap = 4;
  const total = data.reduce((s, d) => s + d.value, 0);
  if (total <= 0) {
    return (
      <div className="flex h-full min-h-[100px] items-center justify-center text-xs text-muted-foreground text-center px-2">
        No generation timing data for this range
      </div>
    );
  }
  const lengths = data.map((d) => Math.max(1, ((c - data.length * gap) * d.value) / total));

  const startOffset = 0;
  const segments = data.map((entry, i) => {
    let offset = startOffset;
    for (let j = 0; j < i; j++) offset += lengths[j] + gap;
    return { ...entry, dashLength: lengths[i], dashOffset: offset };
  });

  return (
    <svg viewBox="0 0 100 100" className="w-full h-full" preserveAspectRatio="xMidYMid meet">
      <g transform="rotate(-90 50 50)">
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke="hsl(var(--muted))"
          strokeWidth={strokeWidth}
          opacity={0.25}
        />
        {segments.map((seg) => (
          <circle
            key={seg.name}
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke={seg.color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={`${seg.dashLength} ${c - seg.dashLength}`}
            strokeDashoffset={-seg.dashOffset}
          />
        ))}
      </g>
    </svg>
  );
}

function GaugeChart({ value }: { value: number }) {
  const radius = 70;
  const strokeWidth = 16;
  const circumference = Math.PI * radius;
  const progress = (value / 100) * circumference;
  return (
    <div className="flex flex-col items-center w-full">
      <svg width={160} height={100} viewBox="0 0 160 100" className="overflow-visible block">
        <path
          d={`M 20 90 A ${radius} ${radius} 0 0 1 140 90`}
          fill="none"
          stroke="hsl(var(--muted))"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />
        <path
          d={`M 20 90 A ${radius} ${radius} 0 0 1 140 90`}
          fill="none"
          stroke="var(--dashboard-accent, #E8B867)"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference - progress}
          className="transition-all"
        />
      </svg>
      <div className="flex flex-col items-center mt-2">
        <span className="text-2xl font-bold text-foreground">{value}%</span>
        <span className="text-xs text-muted-foreground">Automated</span>
      </div>
    </div>
  );
}


function MultiselectFilter<T extends string>({
  label,
  options,
  selected,
  onSelect,
  onDeselect,
  onClear,
  displayLabel,
  excludeValue,
}: {
  label: string;
  options: { value: T; label: string }[];
  selected: Set<T>;
  onSelect: (val: T) => void;
  onDeselect: (val: T) => void;
  onClear: () => void;
  displayLabel?: (vals: T[]) => string;
  excludeValue?: T;
}) {
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
  }, []);

  const opts = options.filter((o) => o.value !== excludeValue);
  const optionCount = opts.length;
  const isAll = selected.size === 0;
  const summary = isAll
    ? `All (${optionCount})`
    : displayLabel
      ? displayLabel(Array.from(selected))
      : `${selected.size} selected`;

  const flushClickTimer = () => {
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
  };

  const handleRowClick = (val: T) => {
    flushClickTimer();
    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null;
      if (isAll || !selected.has(val)) {
        onSelect(val);
      }
    }, 280);
  };

  const handleRowDoubleClick = (val: T, e: React.MouseEvent) => {
    e.preventDefault();
    flushClickTimer();
    if (!isAll && selected.has(val)) {
      onDeselect(val);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-9 gap-1">
          {label}: {summary} <ChevronDown size={14} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[320px] overflow-y-auto min-w-[220px] p-2">
        {opts.map((opt) => {
          const isHighlighted = !isAll && selected.has(opt.value as T);
          return (
            <div
              key={opt.value}
              role="button"
              tabIndex={0}
              onClick={() => handleRowClick(opt.value as T)}
              onDoubleClick={(e) => handleRowDoubleClick(opt.value as T, e)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleRowClick(opt.value as T);
                }
              }}
              className={cn(
                'flex items-center py-2 px-3 rounded-md cursor-pointer select-none text-sm transition-colors border',
                isHighlighted
                  ? 'dashboard-page__filter-selected text-foreground'
                  : 'border-transparent hover:bg-muted/50 text-foreground'
              )}
            >
              {opt.label}
            </div>
          );
        })}
        <div className="border-t border-border/60 mt-2 pt-2">
          <Button variant="ghost" size="sm" className="w-full h-8" onClick={onClear}>
            Clear
          </Button>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function DashboardPageWrapper() {
  const displayName = useAuthStore((s) => s.displayName);
  const userId = useAuthStore((s) => s.userId);
  const { projects } = useProjectsList();

  const [appliedFilters, setAppliedFilters] = useState<AppliedFilters>(defaultAppliedFilters);

  const [draftDomains, setDraftDomains] = useState<Set<string>>(new Set());
  const [draftProjects, setDraftProjects] = useState<Set<string>>(new Set());
  const [draftPlatforms, setDraftPlatforms] = useState<Set<string>>(new Set());
  const [draftPreset, setDraftPreset] = useState<AppliedFilters['preset']>('7d');

  // Only show dashboard-eligible projects in filters (completed + published, respecting time filter)
  const completedProjects = useMemo(
    () =>
      projects.filter((p) => {
        // A project is dashboard-eligible if it is published (completed is implied by published)
        const isPublished = (p as any).projectPublished != null
          || (p as any).jiraPayload?.syncStatus === 'synced'
          || (p as any).jiraPayload?.syncStatus === 'complete'
          || (p as any).jiraPayload?.syncStatus === 'partial'
          || (p as any).pipelineStatus === 'jira_pushed'
          || (p as any).pipelineStatus === 'jira_synced';
        if (!isPublished) return false;
        // Apply the same time filter as the server so dropdown count matches metrics
        if (draftPreset !== 'all' && p.createdAt) {
          const created = new Date(p.createdAt);
          const now = new Date();
          const from = new Date(now);
          const days = draftPreset === '7d' ? 7 : draftPreset === '30d' ? 30 : 90;
          from.setDate(from.getDate() - days);
          from.setHours(0, 0, 0, 0);
          if (created < from) return false;
        }
        return true;
      }),
    [projects, draftPreset]
  );

  const domainOptions = useMemo(() => {
    const u = [...new Set(completedProjects.map((p) => p.domain).filter(Boolean))].sort();
    return u.map((d) => ({ value: d, label: d }));
  }, [completedProjects]);

  const platformOptions = useMemo(() => {
    const u = [...new Set(completedProjects.map((p) => p.platform).filter(Boolean))].sort();
    return u.map((x) => ({ value: x, label: x }));
  }, [completedProjects]);

  const projectOptions =
    completedProjects.length > 0
      ? completedProjects.map((p) => ({ value: p.id, label: p.name }))
      : [{ value: 'none' as const, label: 'No projects yet' }];

  const timeLabel = dashboardTimePresets.find((t) => t.preset === draftPreset)?.label ?? 'Last 7 days';

  const metricsQuery = useQuery({
    queryKey: ['dashboard-metrics', userId, appliedFilters],
    queryFn: () => fetchDashboardMetrics(appliedFilters),
    enabled: !!userId,
    staleTime: 0,
    refetchOnMount: 'always',
  });

  const m = metricsQuery.data;

  const selectDomain = (val: string) => {
    setDraftDomains((prev) => {
      if (prev.has(val)) return prev;
      const next = new Set(prev);
      next.add(val);
      return next;
    });
  };
  const deselectDomain = (val: string) => {
    setDraftDomains((prev) => {
      const next = new Set(prev);
      next.delete(val);
      return next;
    });
  };
  const selectProject = (val: string) => {
    if (val === 'none') return;
    setDraftProjects((prev) => {
      if (prev.has(val)) return prev;
      const next = new Set(prev);
      next.add(val);
      return next;
    });
  };
  const deselectProject = (val: string) => {
    if (val === 'none') return;
    setDraftProjects((prev) => {
      const next = new Set(prev);
      next.delete(val);
      return next;
    });
  };
  const selectPlatform = (val: string) => {
    setDraftPlatforms((prev) => {
      if (prev.has(val)) return prev;
      const next = new Set(prev);
      next.add(val);
      return next;
    });
  };
  const deselectPlatform = (val: string) => {
    setDraftPlatforms((prev) => {
      const next = new Set(prev);
      next.delete(val);
      return next;
    });
  };

  const applyFilters = () => {
    setAppliedFilters({
      domains: [...draftDomains],
      platforms: [...draftPlatforms],
      projectIds: [...draftProjects],
      preset: draftPreset,
    });
  };

  const clearAllFilters = () => {
    setDraftDomains(new Set());
    setDraftProjects(new Set());
    setDraftPlatforms(new Set());
    setDraftPreset('7d');
    setAppliedFilters(defaultAppliedFilters);
  };

  const genTimeForDonut = useMemo(() => {
    if (!m?.generationTime?.length) return [];
    return m.generationTime.map((g) => ({
      name: g.bucket,
      value: g.avgSeconds ?? 0,
      color: dashboardGenTimeColors[g.bucket] ?? '#888',
    }));
  }, [m]);

  const filledStars =
    m?.feedback.averageRating != null ? Math.min(5, Math.max(0, Math.round(m.feedback.averageRating))) : 0;

  return (
    <TooltipProvider delayDuration={200}>
      <div className="dashboard-page p-8 max-w-6xl mx-auto space-y-6 animate-in fade-in duration-300">
        <h1 className="text-xl font-bold text-foreground">
          Welcome,{' '}
          <span className="dashboard-page__welcome-name">{displayName}</span>
        </h1>

        <div className="flex flex-wrap items-center gap-2">
          <MultiselectFilter
            label="Domain"
            options={domainOptions}
            selected={draftDomains}
            onSelect={selectDomain}
            onDeselect={deselectDomain}
            onClear={() => setDraftDomains(new Set())}
            displayLabel={(vals) => `${vals.length} domain${vals.length === 1 ? '' : 's'} selected`}
          />
          <MultiselectFilter
            label="Projects"
            options={projectOptions}
            selected={draftProjects}
            onSelect={selectProject}
            onDeselect={deselectProject}
            onClear={() => setDraftProjects(new Set())}
            excludeValue="none"
          />
          <MultiselectFilter
            label="Platform"
            options={platformOptions}
            selected={draftPlatforms}
            onSelect={selectPlatform}
            onDeselect={deselectPlatform}
            onClear={() => setDraftPlatforms(new Set())}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-9 gap-1">
                Time: {timeLabel} <ChevronDown size={14} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {dashboardTimePresets.map(({ label, preset }) => (
                <button
                  key={preset}
                  type="button"
                  className="flex w-full items-center gap-2 py-2 px-3 text-sm hover:bg-muted rounded cursor-pointer"
                  onClick={() => setDraftPreset(preset)}
                >
                  <Checkbox checked={draftPreset === preset} className="rounded-full pointer-events-none" />
                  {label}
                </button>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" className="h-9" type="button" onClick={applyFilters}>
            Apply
          </Button>
          <Button variant="outline" size="sm" className="h-9" type="button" onClick={clearAllFilters}>
            Clear all
          </Button>
        </div>

        {metricsQuery.isLoading && (
          <div className="text-sm text-muted-foreground py-8 text-center">Loading dashboard metrics…</div>
        )}

        {metricsQuery.isError && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 text-destructive text-sm px-4 py-3">
            {metricsQuery.error instanceof Error ? metricsQuery.error.message : 'Failed to load metrics.'}
          </div>
        )}

        {m && !metricsQuery.isLoading && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <Card>
                <CardContent className="pt-5 pb-5">
                  <div className="flex items-center justify-between w-full text-xs font-semibold text-muted-foreground uppercase mb-2">
                    <span>Average PRD Quality</span>
                    <InfoIcon metricName="Average PRD Quality" />
                  </div>
                  <div className="text-3xl font-bold">
                    {m.summary.avgPrdQualityPercent != null ? `${m.summary.avgPrdQualityPercent}%` : '--'}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1 min-h-[2.25rem]">
                    For {m.summary.projectCount} projects
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-5 pb-5">
                  <div className="flex items-center justify-between w-full text-xs font-semibold text-muted-foreground uppercase mb-2">
                    <span>Average User Story Quality</span>
                    <InfoIcon metricName="Average User Story Quality" />
                  </div>
                  <div className="text-3xl font-bold">
                    {m.summary.avgStoryQuality != null ? `${m.summary.avgStoryQuality} / 100` : '--'}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1 min-h-[2.25rem]">
                    For {m.summary.userStoriesCount} User Stories
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-5 pb-5">
                  <div className="flex items-center justify-between w-full text-xs font-semibold text-muted-foreground uppercase mb-2">
                    <span>Story AC Quality</span>
                    <InfoIcon metricName="Story AC Quality" />
                  </div>
                  <div className="text-3xl font-bold">
                    {m.summary.avgStoryQuality != null ? `${m.summary.avgStoryQuality} / 100` : '--'}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1 min-h-[2.25rem]">
                    {m.summary.lowestStoryQuality != null ? (
                      <>
                        With <span className="font-semibold">{m.summary.lowestStoryQuality}</span> having the lowest score
                      </>
                    ) : (
                      'No data yet'
                    )}
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-5 pb-5">
                  <div className="flex items-center justify-between w-full text-xs font-semibold text-muted-foreground uppercase mb-2">
                    <span>US Governance</span>
                    <InfoIcon metricName="US Governance Score" />
                  </div>
                  <div className="text-3xl font-bold">
                    {m.summary.avgUsGovernanceScore != null ? `${m.summary.avgUsGovernanceScore} / 100` : '--'}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1 min-h-[2.25rem]">
                    {m.summary.usGovernanceRatingLabel != null ? (
                      <>
                        With avg. rating being <span className="font-semibold">{m.summary.usGovernanceRatingLabel}</span>
                      </>
                    ) : (
                      'No data yet'
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold flex items-center justify-between w-full">
                    <span>Human in the Loop Analytics</span>
                    <InfoIcon metricName="Human in the Loop Analytics" />
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    {(
                      [
                        ['PRD Edits', m.hil.prdEdits],
                        ['Epic Edits', m.hil.epicEdits],
                        ['US Edits', m.hil.usEdits],
                        ['Legacy QA/TC edits', m.hil.testCaseEdits],
                      ] as const
                    ).map(([field, count]) => (
                      <div key={field} className="flex justify-between py-2 border-b border-border/50 last:border-0 text-sm">
                        <span className="text-muted-foreground">{field}</span>
                        <span className="font-semibold">{count}</span>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold flex items-center justify-between w-full">
                    <span>Average Generation Time</span>
                    <InfoIcon metricName="Average Generation Time" />
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-8">
                    <div className="relative flex-1 h-[140px] min-w-0 flex items-center justify-center">
                      <div className="w-[120px] h-[120px] shrink-0">
                        <GenTimeDonut data={genTimeForDonut} />
                      </div>
                      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                        <div className="text-center">
                          <div className="text-sm font-bold text-foreground">Avg</div>
                          <div className="text-xs text-muted-foreground">Gen Time</div>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-col gap-3 shrink-0">
                      {m.generationTime.map((entry) => (
                        <div key={entry.bucket} className="flex items-center gap-2 text-sm">
                          <span
                            className="w-2.5 h-2.5 rounded-md shrink-0"
                            style={{ backgroundColor: dashboardGenTimeColors[entry.bucket] ?? '#888' }}
                          />
                          <span className="text-muted-foreground">{entry.bucket}:</span>
                          <span className="font-bold">{entry.avgSeconds != null ? formatGenTime(entry.avgSeconds) : '—'}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold flex items-center justify-between w-full">
                    <span>Average Story Quality by Type</span>
                    <InfoIcon metricName="Average Story Quality by Type" />
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {m.storyQualityByType.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No typed stories in this range.</p>
                  ) : (
                    <div className="space-y-3">
                      {m.storyQualityByType.map((d) => (
                        <div key={d.storyType} className="flex items-center gap-3">
                          <span className="w-12 text-right text-xs font-semibold text-muted-foreground">{d.storyType}</span>
                          <div className="flex-1 h-7 rounded-full bg-muted/50 overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${Math.min(100, Math.max(0, d.avgQuality))}%`,
                                backgroundColor: storyBarColor(d.storyType),
                              }}
                            />
                          </div>
                          <span className="w-8 text-right text-sm font-bold">{d.avgQuality}%</span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold flex items-center justify-between w-full">
                    <span>Automation Coverage</span>
                    <InfoIcon metricName="Automation Coverage" />
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {m.automation.automatedPercent != null && m.automation.hilPercent != null ? (
                    <div className="flex flex-col items-center w-full gap-4">
                      <GaugeChart value={m.automation.automatedPercent} />
                      <div className="flex flex-col items-center gap-2 text-sm">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full dashboard-page__gauge-fill bg-[var(--dashboard-accent)] shrink-0" /> {m.automation.automatedPercent}%
                          Automated
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-muted shrink-0" /> {m.automation.hilPercent}% Edited
                          (HIL)
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground text-center py-6">
                      Not enough agent run and edit data for this range.
                    </p>
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="overflow-hidden">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold flex items-center justify-between w-full">
                    <span className="flex items-center gap-2">
                      <Zap size={16} className="dashboard-page__productivity-zap" />
                      Productivity Gain
                    </span>
                    <InfoIcon metricName="Productivity Gain" />
                  </CardTitle>
                </CardHeader>
                <CardContent className="pt-0">
                  <div className="relative flex min-h-[120px] items-center rounded-md overflow-hidden">
                    <div
                      className="relative w-[28%] max-w-[100px] shrink-0 min-h-[100px] flex items-center justify-center overflow-hidden"
                      aria-hidden
                    >
                      <Zap
                        className="dashboard-page__productivity-icon pointer-events-none"
                        strokeWidth={1.25}
                        size={88}
                      />
                    </div>
                    <div className="flex flex-1 min-w-0 flex-col justify-center py-2 pl-1 sm:pl-3 z-[1]">
                      <div className="text-4xl font-bold tabular-nums">
                        {m.productivityMultiplier != null ? `${m.productivityMultiplier}x` : '—'}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                        Teams complete PRD workflows faster with the agent
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold flex items-center justify-between w-full">
                    <span>Average Feedback</span>
                    <InfoIcon metricName="Average Feedback" />
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-2 flex-wrap">
                    {[1, 2, 3, 4, 5].map((i) => (
                      <Star
                        key={i}
                        size={24}
                        fill={i <= filledStars ? 'var(--dashboard-accent, #E8B867)' : 'none'}
                        stroke={i <= filledStars ? 'var(--dashboard-accent, #E8B867)' : 'currentColor'}
                        className="text-muted-foreground/30"
                      />
                    ))}
                    <span className="text-2xl font-bold ml-2">
                      {m.feedback.averageRating != null ? m.feedback.averageRating.toFixed(1) : '—'}
                    </span>
                    <span className="text-sm text-muted-foreground">/ 5</span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">
                    From Jira export step feedback when users submit a rating.
                  </p>
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold flex items-center justify-between w-full">
                  <span className="flex items-center gap-2">
                    <MessageSquare size={16} className="text-muted-foreground" />
                    Latest User Feedback
                  </span>
                  <InfoIcon metricName="Latest User Feedback" />
                </CardTitle>
              </CardHeader>
              <CardContent>
                {m.feedback.recentComments.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No user comments yet for this filter.</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {m.feedback.recentComments.map((comment, i) => (
                      <div key={i} className="text-sm text-muted-foreground py-2 border-b border-border/30 last:border-0">
                        &quot;{comment}&quot;
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </TooltipProvider>
  );
}
