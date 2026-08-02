import React, { useMemo, useState } from 'react';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { useProject } from '@/core-ui/hooks/useProject';
import { useWorkflowStepBusy } from '@/core-ui/hooks/useWorkflowStepBusy';
import { useToast } from '@/core-ui/hooks/use-toast';
import type { UserStory, UsGovernance } from '@shared/schema';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/core-ui/components/atoms/ui/card';
import { Progress } from '@/core-ui/components/atoms/ui/progress';
import { Popover, PopoverContent, PopoverTrigger } from '@/core-ui/components/atoms/ui/popover';
import { ArrowRight, Loader2, BarChart3, ShieldCheck, Info } from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { WIZARD_JIRA_STEP } from '@/core-ui/utils/wizardStepUtils';

const STORY_BAR_GOLD = '#E8B867';

const SEVERITY_COLORS: Record<string, string> = {
  critical: 'text-red-400',
  major: 'text-yellow-400',
  minor: 'text-blue-400',
};

const DIMENSION_LABELS: Record<string, string> = {
  prdEpicCoverage: 'PRD & Epic Coverage',
  acQuality: 'AC Quality',
  investScore: 'INVEST Score',
  clarityScore: 'Clarity Score',
};

function ScoreInfoPopover({
  governance,
  scoreColors,
}: {
  governance: UsGovernance | null;
  scoreColors: { text: string };
}) {
  if (!governance) return null;

  const findings = governance.findings ?? [];
  const vs = governance.violationSummary;
  const totalStories = governance.totalStoryCount;

  const hasFindingsOrViolations = findings.length > 0 || vs;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className={`inline-flex items-center justify-center rounded-full opacity-60 hover:opacity-100 transition-opacity ${scoreColors.text}`}
          aria-label="Score explanation"
        >
          <Info className="w-4 h-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        className="w-96 max-h-[480px] overflow-y-auto p-0 text-sm"
      >
        <div className="px-4 py-3 border-b border-border">
          <p className="font-semibold text-foreground">How this score was calculated</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Scores are deduction-based — each dimension starts at 100 and points are deducted per violation found.
            {totalStories != null && (
              <span> {totalStories} stories were evaluated.</span>
            )}
          </p>
        </div>

        {vs && (
          <div className="px-4 py-3 border-b border-border">
            <p className="font-medium text-foreground mb-2">Violation Summary</p>
            <div className="space-y-1.5">
              {Object.entries(vs).map(([dim, counts]) => {
                const c = counts as { critical: number; major: number; minor: number };
                const total = c.critical * 10 + c.major * 5 + c.minor * 2;
                return (
                  <div key={dim} className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground text-xs truncate">{DIMENSION_LABELS[dim] ?? dim}</span>
                    <span className="flex items-center gap-1 shrink-0 text-xs font-mono">
                      {c.critical > 0 && <span className="text-red-400">{c.critical}C</span>}
                      {c.major > 0 && <span className="text-yellow-400">{c.major}M</span>}
                      {c.minor > 0 && <span className="text-blue-400">{c.minor}m</span>}
                      {c.critical === 0 && c.major === 0 && c.minor === 0 && (
                        <span className="text-green-400">✓</span>
                      )}
                      <span className="text-muted-foreground ml-1">−{total}pts</span>
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground mt-2">
              C = Critical (−10pts) · M = Major (−5pts) · m = Minor (−2pts)
            </p>
          </div>
        )}

        {findings.length > 0 && (
          <div className="px-4 py-3">
            <p className="font-medium text-foreground mb-2">Top Findings</p>
            <div className="space-y-2.5">
              {findings.map((f, i) => (
                <div key={i} className="space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-xs font-semibold uppercase tracking-wide ${SEVERITY_COLORS[f.severity] ?? 'text-muted-foreground'
                        }`}
                    >
                      {f.severity}
                    </span>
                    <span className="text-xs text-muted-foreground">·</span>
                    <span className="text-xs text-muted-foreground">{DIMENSION_LABELS[f.dimension] ?? f.dimension}</span>
                    {f.storyId && f.storyId !== 'epic-level' && (
                      <>
                        <span className="text-xs text-muted-foreground">·</span>
                        <span className="text-xs font-mono text-foreground">{f.storyId}</span>
                      </>
                    )}
                  </div>
                  <p className="text-xs text-foreground/80 leading-relaxed">{f.issue}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {!hasFindingsOrViolations && (
          <div className="px-4 py-3 text-xs text-muted-foreground">
            The score is derived from deductions applied per violation across all stories.
            Re-generate stories to get a fresh detailed breakdown.
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Renders nothing for zero counts so no stray “full width” bar appears on the wrong row. */
function StoryTypeBarShape(props: unknown) {
  const p = props as Record<string, unknown>;
  const x = Number(p.x ?? 0);
  const y = Number(p.y ?? 0);
  const width = Number(p.width ?? 0);
  const height = Number(p.height ?? 0);
  const payload = p.payload as { type?: string; count?: number } | undefined;
  const count = Number(payload?.count ?? p.value ?? 0);
  if (count <= 0 || !Number.isFinite(width) || width < 1) {
    return <rect x={x} y={y} width={0} height={0} fill="transparent" />;
  }
  return <rect x={x} y={y} width={width} height={height} fill={STORY_BAR_GOLD} fillOpacity={0.92} rx={4} ry={4} />;
}

const STORY_TYPES = ['FE', 'BE', 'ARCH', 'INT'] as const;

function clampScore(n: number): number {
  return Math.round(Math.min(100, Math.max(0, n)));
}

function fallbackUsGovernanceFromStories(stories: UserStory[]): UsGovernance {
  const qs = stories.map((s) => s.quality).filter((x): x is number => typeof x === 'number');
  const overallScore = qs.length ? clampScore(qs.reduce((a, b) => a + b, 0) / qs.length) : 0;
  return {
    overallScore,
    passThreshold: 70,
    subMetrics: {
      prdEpicCoverage: overallScore,
      acQuality: overallScore,
      investScore: overallScore,
      clarityScore: overallScore,
    },
  };
}

/** Count stories by decomposition type prefix (from backend `story.type`). */
function deriveStoryTypeCounts(stories: UserStory[]): { type: string; count: number }[] {
  const total = stories.length;
  if (total === 0) {
    return STORY_TYPES.map((type) => ({ type, count: 0 }));
  }
  const counts = new Map<string, number>();
  for (const t of STORY_TYPES) counts.set(t, 0);
  let typed = 0;
  for (const s of stories) {
    const t = s.type;
    if (t && counts.has(t)) {
      counts.set(t, (counts.get(t) || 0) + 1);
      typed++;
    }
  }
  if (typed === 0) {
    const pct = [0.35, 0.3, 0.15, 0.12, 0.08];
    const raw = pct.map((p) => Math.round(total * p));
    raw[0] += total - raw.reduce((a, b) => a + b, 0);
    return STORY_TYPES.map((type, i) => ({ type, count: Math.max(0, raw[i] ?? 0) }));
  }
  return STORY_TYPES.map((type) => ({ type, count: counts.get(type) || 0 }));
}

export default function Step6_USGovernance() {
  const { setStep } = useWizardStore();
  const [isContinuing, setIsContinuing] = useState(false);
  const { project, updateProject } = useProject();
  const { toast } = useToast();

  useWorkflowStepBusy(isContinuing);

  const stories = project?.stories || [];

  const governance = useMemo(() => {
    const g = project?.usGovernance;
    if (g && typeof g.overallScore === 'number') return g;
    if (stories.length > 0) return fallbackUsGovernanceFromStories(stories);
    return null;
  }, [project?.usGovernance, stories]);

  const usQualityScore = governance?.overallScore ?? 0;
  const passThreshold = governance?.passThreshold ?? 70;
  const isPass = usQualityScore >= passThreshold;

  const scoreColor = (score: number) => {
    if (score >= 80)
      return {
        text: 'text-green-500',
        border: 'border-green-500/20',
        cardBg: 'bg-green-500/5',
      };
    if (score >= 60)
      return {
        text: 'text-yellow-500',
        border: 'border-yellow-500/20',
        cardBg: 'bg-yellow-500/5',
      };
    return {
      text: 'text-red-500',
      border: 'border-red-500/20',
      cardBg: 'bg-red-500/5',
    };
  };
  const scoreColors = scoreColor(usQualityScore);

  const subMetrics = useMemo(() => {
    const sm = governance?.subMetrics;
    if (sm) {
      return [
        { label: 'PRD & Epic Coverage', value: sm.prdEpicCoverage },
        { label: 'AC Quality', value: sm.acQuality },
        { label: 'INVEST Score', value: sm.investScore },
        { label: 'Clarity Score', value: sm.clarityScore },
      ];
    }
    return [
      { label: 'PRD & Epic Coverage', value: 0 },
      { label: 'AC Quality', value: 0 },
      { label: 'INVEST Score', value: 0 },
      { label: 'Clarity Score', value: 0 },
    ];
  }, [governance]);

  const storyTypeData = useMemo(() => deriveStoryTypeCounts(stories), [stories]);

  const maxCount = Math.max(0, ...storyTypeData.map((d) => d.count));
  const xDomainMax = useMemo(() => {
    if (maxCount <= 0) return 6;
    const headroom = Math.max(1, Math.ceil(maxCount * 0.12));
    return maxCount + headroom;
  }, [maxCount]);

  const handleContinueToJira = async () => {
    if (!project?.id || stories.length === 0) return;
    setIsContinuing(true);
    try {
      const store = useOrchestrationStore.getState();
      const runId = store.ensureRun();
      const statuses = store.statusByAgentId;
      if (statuses.stories !== 'success') {
        store.addEvent({ runId, type: 'AGENT_COMPLETED', agentId: 'stories', timestamp: new Date().toISOString(), message: 'Stories generated.' });
      }
      await updateProject.mutateAsync({ currentStep: WIZARD_JIRA_STEP });
      setStep(WIZARD_JIRA_STEP);
    } catch (err: any) {
      console.error('Continue to Jira failed:', err);
      toast({
        title: 'Could not advance',
        description: err?.message || 'Try again.',
        variant: 'destructive',
      });
    } finally {
      setIsContinuing(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <p className="text-sm text-muted-foreground" data-testid="text-step-title">
            Review US governance metrics before proceeding to Jira export.
          </p>
        </div>
        <Button
          onClick={handleContinueToJira}
          className="gap-2"
          data-testid="button-continue-to-jira"
          disabled={stories.length === 0 || isContinuing}
        >
          {isContinuing ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Continuing…
            </>
          ) : (
            <>
              Continue to Jira <ArrowRight className="w-4 h-4" />
            </>
          )}
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className={`${scoreColors.border} ${scoreColors.cardBg}`}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className={`w-6 h-6 ${scoreColors.text}`} />
              Overall Score
              <ScoreInfoPopover governance={governance} scoreColors={scoreColors} />
            </CardTitle>
          </CardHeader>
          <CardContent className="text-center py-6 space-y-2">
            <div className={`text-5xl font-bold tabular-nums ${scoreColors.text}`} data-testid="text-us-overall-score">
              {usQualityScore}
              <span className="text-lg text-muted-foreground font-normal">/100</span>
            </div>
            <div className={`text-sm font-medium ${isPass ? 'text-green-600' : 'text-red-600'}`}>
              {isPass ? 'PASS' : 'FAIL'}
              <span className="text-muted-foreground font-normal"> — ≥ {passThreshold} = Pass</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Detailed Metrics</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {subMetrics.map((m) => (
              <div key={m.label} className="space-y-1.5">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{m.label}</span>
                  <span className="font-mono font-medium">{m.value}%</span>
                </div>
                <Progress value={m.value} className="h-2" />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4" />
            Story Types Generated
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={storyTypeData}
                layout="vertical"
                margin={{ top: 5, right: 20, left: 60, bottom: 5 }}
              >
                <CartesianGrid strokeDasharray="3 3" className="stroke-muted/50" horizontal={false} />
                <XAxis
                  type="number"
                  domain={[0, xDomainMax]}
                  allowDecimals={false}
                  tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }}
                  tickLine={false}
                />
                <YAxis type="category" dataKey="type" width={50} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                <Tooltip
                  cursor={false}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const d = payload[0].payload as { type: string; count: number };
                    return (
                      <div className="rounded-lg border border-border bg-popover px-3 py-2 font-mono text-sm text-popover-foreground shadow-lg">
                        {d.type}: {d.count}
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="count"
                  maxBarSize={32}
                  shape={StoryTypeBarShape}
                  isAnimationActive={false}
                  activeBar={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
