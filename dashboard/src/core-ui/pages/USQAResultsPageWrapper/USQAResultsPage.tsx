import React, { useMemo, useState } from 'react';
import { useUSQAStore } from '@/core-api/redux/usqaStore';
import type { USQAImprovement } from '@/core-api/redux/usqaStore';
import type { USQAAssessmentResult, USQAStoryEvaluation, USQAStoryRating } from '@shared/schema';
import {
  classifyAC,
  computeEffectiveSummary,
  dimensionLabel,
  downloadConsolidatedExcel,
  epicGroupsFromResult,
  getDimensionAverages,
  getEffectiveStoryView,
  getEstimatedImprovedScore,
  getImprovement,
  getStoryDimensions,
  looksLikeUngroupedAssessment,
  normalizeRating,
  originalStoryText,
  ratingDistributionFromEffective,
  scoreToRating,
  USQA_DIMENSION_ORDER,
  type USQAEpicGroup,
} from '@/core-ui/utils/usqaEpics';
import { Card, CardContent, CardHeader, CardTitle } from '@/core-ui/components/atoms/ui/card';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Progress } from '@/core-ui/components/atoms/ui/progress';
import { Input } from '@/core-ui/components/atoms/ui/input';
import { Textarea } from '@/core-ui/components/atoms/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/core-ui/components/atoms/ui/tabs';
import { Badge } from '@/core-ui/components/atoms/ui/badge';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import {
  Download, RotateCcw, CheckCircle2, AlertTriangle, XCircle, ChevronDown, ChevronRight,
  Lightbulb, ClipboardList, BarChart3, FileDown, AlertCircle, Layers,
  ArrowRight, Sparkles, Check, Loader2, ChevronLeft, ArrowRightCircle, ShieldCheck,
} from 'lucide-react';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/core-ui/components/atoms/ui/dialog';
import {
  computeChangedFields,
  fieldHighlightClass,
  improvementFromRefine,
  refineStory,
  type USQAImprovementField,
} from '@/core-ui/utils/usqaStoryEdit';
import { useToast } from '@/core-ui/hooks/use-toast';

const RATING_CONFIG: Record<USQAStoryRating, { label: string; color: string; icon: React.ComponentType<{ className?: string }> }> = {
  excellent: { label: 'Excellent', color: 'text-emerald-500', icon: CheckCircle2 },
  good: { label: 'Good', color: 'text-sky-400', icon: CheckCircle2 },
  needs_improvement: { label: 'Needs Improvement', color: 'text-amber-500', icon: AlertTriangle },
  poor: { label: 'Poor', color: 'text-rose-400', icon: XCircle },
};
const RATING_BADGE: Record<USQAStoryRating, string> = {
  excellent: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/20',
  good: 'bg-sky-500/15 text-sky-400 border-sky-500/20',
  needs_improvement: 'bg-amber-500/15 text-amber-400 border-amber-500/20',
  poor: 'bg-rose-500/15 text-rose-400 border-rose-500/20',
};
const AC_BADGE: Record<ReturnType<typeof classifyAC>, string> = {
  positive: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/25',
  negative: 'bg-rose-500/15 text-rose-400 border-rose-500/25',
  edge: 'bg-amber-500/15 text-amber-400 border-amber-500/25',
};
const AC_LABEL: Record<ReturnType<typeof classifyAC>, string> = {
  positive: 'Positive',
  negative: 'Negative',
  edge: 'Edge Case',
};
const BAR_GOLD = '#E8B867';

function sc(n: number) {
  if (n >= 80) return 'text-green-500';
  if (n >= 60) return 'text-yellow-500';
  return 'text-red-500';
}

const LAYER_BADGE: Record<string, string> = {
  ARCH: 'bg-purple-500/15 text-purple-300 border-purple-500/25',
  FE: 'bg-blue-500/15 text-blue-300 border-blue-500/25',
  BE: 'bg-orange-500/15 text-orange-300 border-orange-500/25',
  INT: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/25',
};

function parseStoryLabel(ev: USQAStoryEvaluation) {
  const fromTitle = ev.storyTitle.match(/^(US-\d+)\s+(\w+)\s*\|\s*(.+)$/i);
  if (fromTitle) {
    return { id: fromTitle[1], layer: fromTitle[2].toUpperCase(), title: fromTitle[3].trim() };
  }
  const fromId = ev.storyId.match(/(US-\d+)$/i);
  return { id: fromId?.[1] ?? ev.storyId, layer: null as string | null, title: ev.storyTitle };
}

function hasPersonaFormat(ev: USQAStoryEvaluation) {
  return Boolean(ev.asA?.trim() || ev.soThat?.trim());
}

// ─── Summary ────────────────────────────────────────────────────────────────
function SummaryTab({ result }: { result: USQAAssessmentResult }) {
  const storyEditMeta = useUSQAStore((s) => s.storyEditMeta);
  const live = useMemo(
    () => computeEffectiveSummary(result, storyEditMeta),
    [result, storyEditMeta],
  );
  const dist = live.ratingDistribution;
  const distData = [
    { name: 'Excellent', count: dist.excellent, fill: '#22c55e' },
    { name: 'Good', count: dist.good, fill: BAR_GOLD },
    { name: 'Needs Work', count: dist.needs_improvement, fill: '#eab308' },
    { name: 'Poor', count: dist.poor, fill: '#ef4444' },
  ];
  const isPass = live.overallScore >= result.passThreshold;
  const scoreColors = isPass
    ? { text: 'text-green-500', border: 'border-green-500/20', cardBg: 'bg-green-500/5' }
    : { text: 'text-red-500', border: 'border-red-500/20', cardBg: 'bg-red-500/5' };
  return (
    <div className="space-y-5">
      {live.hasUpdates && (
        <div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>
            Dashboard updated — <strong>{live.acceptedCount}</strong> stor{live.acceptedCount === 1 ? 'y' : 'ies'} accepted with improved scores.
          </span>
        </div>
      )}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className={`${scoreColors.border} ${scoreColors.cardBg}`}>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className={`w-6 h-6 ${scoreColors.text}`} />
              Overall Score
            </CardTitle>
          </CardHeader>
          <CardContent className="text-center pb-4 pt-0 space-y-2">
            <div className={`text-5xl font-bold tabular-nums ${scoreColors.text}`}>
              {live.overallScore}
              {live.hasUpdates && live.overallScore !== result.overallScore && (
                <span className="text-base font-normal text-muted-foreground ml-1">
                  (was {result.overallScore})
                </span>
              )}
              <span className="text-lg text-muted-foreground font-normal">/100</span>
            </div>
            <div className={`text-sm font-medium ${isPass ? 'text-green-600' : 'text-red-600'}`}>
              {isPass ? 'PASS' : 'FAIL'}
              <span className="text-muted-foreground font-normal"> — ≥ {result.passThreshold} = Pass</span>
            </div>
          </CardContent>
        </Card>
        <Card className="text-center p-4"><div className="text-4xl font-bold">{result.totalStories}</div><div className="text-xs text-muted-foreground mt-1">Total Stories</div></Card>
        <Card className="text-center p-4"><div className="text-4xl font-bold">{result.totalEpics}</div><div className="text-xs text-muted-foreground mt-1">Total Epics</div></Card>
        <Card className="text-center p-4"><div className="text-4xl font-bold">{live.needAttention}</div><div className="text-xs text-muted-foreground mt-1">Need Attention</div></Card>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card>
          <CardHeader><CardTitle className="text-sm">Detailed Metrics</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {Object.entries(getDimensionAverages(result.dimensionAverages)).map(([k, v]) => (
              <div key={k} className="space-y-1.5">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{dimensionLabel(k)}</span>
                  <span className="font-mono font-medium">{v}%</span>
                </div>
                <Progress value={v} className="h-2" />
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm flex items-center gap-2"><BarChart3 className="w-4 h-4" />Rating Distribution</CardTitle></CardHeader>
          <CardContent>
            <div className="h-[200px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={distData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted/40" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} />
                  <Tooltip content={({ active, payload }) => { if (!active || !payload?.length) return null; const d = payload[0].payload as { name: string; count: number }; return <div className="rounded-md border bg-popover px-3 py-1.5 text-sm shadow">{d.name}: <strong>{d.count}</strong></div>; }} />
                  <Bar dataKey="count" maxBarSize={40} radius={[4, 4, 0, 0]}>{distData.map((e, i) => <Cell key={i} fill={e.fill} fillOpacity={0.85} />)}</Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>
      <Card><CardHeader><CardTitle className="text-sm">Executive Summary</CardTitle></CardHeader><CardContent><p className="text-sm text-muted-foreground leading-relaxed">{result.executiveSummary}</p></CardContent></Card>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card>
          <CardHeader><CardTitle className="text-sm flex items-center gap-2"><AlertCircle className="w-4 h-4 text-yellow-500" />Top Gaps</CardTitle></CardHeader>
          <CardContent><ul className="space-y-2">{result.topGaps.map((g, i) => <li key={i} className="flex items-start gap-2 text-sm text-muted-foreground"><span className="shrink-0 mt-0.5 text-yellow-500">•</span>{g}</li>)}</ul></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm flex items-center gap-2"><Lightbulb className="w-4 h-4 text-[#E8B867]" />Top Recommendations</CardTitle></CardHeader>
          <CardContent><ul className="space-y-2">{result.topRecommendations.map((r, i) => <li key={i} className="flex items-start gap-2 text-sm text-muted-foreground"><span className="shrink-0 mt-0.5 text-[#E8B867]">→</span>{r}</li>)}</ul></CardContent>
        </Card>
      </div>
    </div>
  );
}

// ─── Story Card (nested under epic → stories) ───────────────────────────────
function StoryCard({ ev }: { ev: USQAStoryEvaluation }) {
  const {
    form, editedImprovements, storyEditMeta,
    setImprovement, updateImprovement, setStoryEditMeta, initStoryBaseline,
    updateStoryEvaluation,
  } = useUSQAStore();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [aiEditOpen, setAiEditOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [busy, setBusy] = useState<'accept' | 'ai-edit' | null>(null);

  const meta = storyEditMeta[ev.storyId];
  const effective = getEffectiveStoryView(ev, meta);
  const rating = effective.rating;
  const cfg = RATING_CONFIG[rating];
  const label = parseStoryLabel(ev);
  const acItems = ev.acDetails?.length
    ? ev.acDetails
    : (ev.ac ?? []).map((text, i) => ({ id: `AC-${String(i + 1).padStart(2, '0')}`, text }));

  function makeFromAI(): USQAImprovement {
    return {
      asA: ev.improvedVersion?.asA ?? ev.asA ?? '',
      iWant: ev.improvedVersion?.iWant ?? ev.iWant ?? ev.storyTitle ?? '',
      soThat: ev.improvedVersion?.soThat ?? ev.soThat ?? '',
      ac: ev.improvedVersion?.suggestedAC ?? [],
      edited: false,
    };
  }

  function ensureInit() {
    if (!editedImprovements[ev.storyId] && ev.improvedVersion) {
      const baseline = makeFromAI();
      setImprovement(ev.storyId, baseline);
      initStoryBaseline(ev.storyId, baseline);
      const score = getEstimatedImprovedScore(ev);
      if (score != null) {
        setStoryEditMeta(ev.storyId, { estimatedScore: score });
      }
    }
  }

  function handleToggle() {
    if (!open) ensureInit();
    setOpen((o) => !o);
  }

  const imp = editedImprovements[ev.storyId] ?? (ev.improvedVersion ? makeFromAI() : null);
  const displayScore = effective.score;
  const estimatedScore = meta?.estimatedScore ?? getEstimatedImprovedScore(ev);
  const orig = originalStoryText(ev);
  const changedSet = new Set(meta?.changedFields ?? []);
  const accepted = meta?.accepted ?? false;
  const canResetAiEdit = Boolean(meta?.preAiEditSnapshot);

  function isFieldChanged(field: USQAImprovementField) {
    return changedSet.has(field);
  }

  function fieldClass(field: USQAImprovementField) {
    return fieldHighlightClass(isFieldChanged(field), accepted);
  }

  async function runRefine(userPrompt: string, mode: 'accept' | 'ai-edit') {
    if (!imp) return;
    setBusy(mode);
    try {
      const res = await refineStory({
        storyId: ev.storyId,
        epicTitle: ev.epicTitle ?? '',
        storyTitle: ev.storyTitle,
        originalScore: ev.overallScore,
        originalAc: ev.ac ?? [],
        currentRewrite: imp,
        userPrompt,
        projectName: form.projectName,
        domain: form.domain,
      });
      const next = improvementFromRefine(res);
      const baseline = meta?.aiBaseline ?? makeFromAI();
      const changedFields = computeChangedFields(baseline, next);
      setImprovement(ev.storyId, next);
      const metaPatch: Partial<import('@/core-api/redux/usqaStore').USQAStoryEditMeta> = {
        estimatedScore: res.estimatedScore,
        changedFields,
        accepted: mode === 'accept',
      };
      if (mode === 'ai-edit') {
        metaPatch.preAiEditSnapshot = { ...imp };
        metaPatch.preAiEditScore = meta?.estimatedScore ?? getEstimatedImprovedScore(ev) ?? undefined;
        metaPatch.accepted = false;
      }
      if (mode === 'accept') {
        metaPatch.preAiEditSnapshot = undefined;
        metaPatch.preAiEditScore = undefined;
        const newRating = scoreToRating(res.estimatedScore);
        updateStoryEvaluation(ev.storyId, {
          overallScore: res.estimatedScore,
          rating: newRating,
        });
      }
      setStoryEditMeta(ev.storyId, metaPatch);
      if (mode === 'ai-edit') {
        setAiEditOpen(false);
        setAiPrompt('');
        toast({ title: 'Changes applied', description: `Updated score: ${res.estimatedScore}%` });
      } else {
        toast({ title: 'Changes accepted', description: `Final score: ${res.estimatedScore}%` });
      }
    } catch (err) {
      toast({
        title: mode === 'accept' ? 'Accept failed' : 'AI edit failed',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  }

  function handleAccept() {
    runRefine(
      'Rescore the current rewrite exactly as written. Do not change any text unless a critical quality fix is required.',
      'accept',
    );
  }

  function handleAiEditApply() {
    if (!aiPrompt.trim()) {
      toast({ title: 'Enter instructions', description: 'Describe what you want changed.', variant: 'destructive' });
      return;
    }
    runRefine(aiPrompt.trim(), 'ai-edit');
  }

  function handleResetAiEdit() {
    const snap = meta?.preAiEditSnapshot;
    if (!snap) return;
    setImprovement(ev.storyId, { ...snap });
    const baseline = meta?.aiBaseline ?? makeFromAI();
    const changedFields = computeChangedFields(baseline, snap);
    setStoryEditMeta(ev.storyId, {
      preAiEditSnapshot: undefined,
      preAiEditScore: undefined,
      changedFields,
      accepted: false,
      estimatedScore: meta?.preAiEditScore ?? meta?.estimatedScore,
    });
    toast({ title: 'Reset to previous version', description: 'AI edit changes were reverted.' });
  }

  return (
    <div className="border border-border/80 rounded-lg overflow-hidden bg-card/50">
      <button
        type="button"
        onClick={handleToggle}
        className="w-full flex items-center gap-3 px-4 py-3 hover:bg-muted/20 transition-colors text-left"
      >
        {open ? <ChevronDown className="w-4 h-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 shrink-0 text-muted-foreground" />}
        <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
          <span className="text-xs font-mono text-muted-foreground shrink-0">{label.id}</span>
          {label.layer && (
            <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${LAYER_BADGE[label.layer] ?? 'border-border'}`}>
              {label.layer}
            </Badge>
          )}
          <span className="text-sm text-foreground/90 truncate">{label.title}</span>
          {accepted && (
            <Badge variant="outline" className="text-[10px] border-emerald-400/40 text-emerald-400 bg-emerald-500/10">
              Accepted
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Badge variant="outline" className={`text-xs px-2 py-0.5 ${RATING_BADGE[rating]}`}>
            {cfg.label}
          </Badge>
          <Badge variant="outline" className={`tabular-nums font-semibold ${sc(displayScore)} border-current/30`}>
            {displayScore}%
          </Badge>
        </div>
      </button>

      {open && (
        <div className="px-4 pb-5 space-y-4 border-t border-border bg-muted/5">
          <div className="space-y-1 mt-3">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Original</p>
            {hasPersonaFormat(ev) ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-lg border border-border bg-background p-3">
                  <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">As A</p>
                  <p className="text-sm font-medium">{ev.asA || '—'}</p>
                </div>
                <div className="rounded-lg border border-border bg-background p-3">
                  <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">I Want</p>
                  <p className="text-sm">{ev.iWant || '—'}</p>
                </div>
                <div className="rounded-lg border border-border bg-background p-3">
                  <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">So That</p>
                  <p className="text-sm">{ev.soThat || '—'}</p>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-border bg-background p-3">
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">User Story</p>
                <p className="text-sm leading-relaxed">{orig.iWant}</p>
              </div>
            )}
          </div>

          {acItems.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                Acceptance Criteria ({acItems.length})
              </p>
              <div className="space-y-2">
                {acItems.map((ac) => {
                  const kind = classifyAC(ac.text);
                  return (
                    <div key={ac.id} className="rounded-lg border border-border bg-background p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono text-muted-foreground">{ac.id}</span>
                        <Badge variant="outline" className={`text-[10px] ${AC_BADGE[kind]}`}>{AC_LABEL[kind]}</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground leading-relaxed">{ac.text}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
            {USQA_DIMENSION_ORDER.map((k) => {
              const v = getStoryDimensions(ev)[k];
              return (
              <div key={k} className="text-center p-2 rounded-md bg-muted/30">
                <div className={`text-base font-bold tabular-nums ${sc(v)}`}>{v}</div>
                <div className="text-[10px] text-muted-foreground mt-0.5 leading-tight">{dimensionLabel(k)}</div>
              </div>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <span className={`text-xs px-2 py-0.5 rounded-full border ${RATING_BADGE[rating]}`}>{cfg.label}</span>
          </div>

          {ev.gaps.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-amber-500 uppercase tracking-wide">Gaps Found</p>
              <ul className="space-y-1">{ev.gaps.map((g, i) => <li key={i} className="flex items-start gap-1.5 text-xs text-muted-foreground"><AlertTriangle className="w-3 h-3 mt-0.5 shrink-0 text-amber-500" />{g}</li>)}</ul>
            </div>
          )}

          {imp && (
            <div className={`space-y-3 p-3 rounded-md border ${accepted ? 'border-emerald-400/40 bg-emerald-500/5' : 'border-emerald-400/25 bg-emerald-500/5'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-emerald-400 uppercase tracking-wide">
                  Rewritten Version
                  {imp.edited && !accepted && <span className="text-[10px] font-normal text-muted-foreground normal-case ml-1">(edited)</span>}
                </p>
                {estimatedScore != null && (
                  <div className="flex items-center gap-1.5 text-sm tabular-nums">
                    <span className={`font-semibold ${sc(ev.overallScore)}`}>{ev.overallScore}%</span>
                    <ArrowRight className="w-3.5 h-3.5 text-emerald-400" />
                    <span className={`font-semibold ${sc(estimatedScore)}`}>{estimatedScore}%</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={accepted ? 'secondary' : 'default'}
                  className="gap-1.5 h-8"
                  disabled={busy !== null || accepted}
                  onClick={handleAccept}
                >
                  {busy === 'accept' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  {accepted ? 'Accepted' : 'Accept Changes'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="gap-1.5 h-8 border-violet-400/40 text-violet-300 hover:bg-violet-500/10"
                  disabled={busy !== null || accepted}
                  onClick={() => setAiEditOpen(true)}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  AI Edit
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="gap-1.5 h-8"
                  disabled={!canResetAiEdit || busy !== null || accepted}
                  onClick={handleResetAiEdit}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </Button>
              </div>

              <div className="grid gap-2">
                <div className={`space-y-1 rounded-md p-1 ${fieldClass('asA')}`}>
                  <label className="text-[11px] text-muted-foreground font-medium">As A (Persona)</label>
                  <Input
                    className="h-8 text-sm bg-background/80"
                    value={imp.asA}
                    onChange={(e) => updateImprovement(ev.storyId, { asA: e.target.value })}
                    placeholder="e.g. registered banking customer"
                  />
                </div>
                <div className={`space-y-1 rounded-md p-1 ${fieldClass('iWant')}`}>
                  <label className="text-[11px] text-muted-foreground font-medium">
                    {hasPersonaFormat(ev) ? 'I Want To' : 'User Story (improved)'}
                  </label>
                  <Textarea
                    className="text-sm min-h-[56px] bg-background/80"
                    value={imp.iWant}
                    onChange={(e) => updateImprovement(ev.storyId, { iWant: e.target.value })}
                    placeholder="describe the feature…"
                  />
                </div>
                <div className={`space-y-1 rounded-md p-1 ${fieldClass('soThat')}`}>
                  <label className="text-[11px] text-muted-foreground font-medium">So That (Business Value)</label>
                  <Textarea
                    className="text-sm min-h-[56px] bg-background/80"
                    value={imp.soThat}
                    onChange={(e) => updateImprovement(ev.storyId, { soThat: e.target.value })}
                    placeholder="describe the benefit…"
                  />
                </div>
                <div className={`space-y-1.5 rounded-md p-1 ${fieldClass('ac')}`}>
                  <label className="text-[11px] text-muted-foreground font-medium">Acceptance Criteria</label>
                  {imp.ac.map((ac, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <span className="text-xs text-muted-foreground mt-2 shrink-0">{i + 1}.</span>
                      <Input
                        className="h-8 text-xs flex-1 bg-background/80"
                        value={ac}
                        onChange={(e) => {
                          const next = [...imp.ac];
                          next[i] = e.target.value;
                          updateImprovement(ev.storyId, { ac: next });
                        }}
                        placeholder="AC-01: Given … When … Then …"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {changedSet.size > 0 && !accepted && (
                <p className="text-[10px] text-violet-300/80">
                  Violet highlight = changed from AI baseline. Score updates when you Accept or use AI Edit.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      <Dialog open={aiEditOpen} onOpenChange={setAiEditOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-400" />
              AI Edit — {label.id}
            </DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            Describe how to modify this rewrite. Changes will be highlighted and the score will be recalculated.
          </p>
          <Textarea
            className="min-h-[100px] text-sm"
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder="e.g. Make the persona more specific, add a negative AC for invalid login, shorten the I Want statement…"
          />
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setAiEditOpen(false)} disabled={busy === 'ai-edit'}>
              Cancel
            </Button>
            <Button onClick={handleAiEditApply} disabled={busy === 'ai-edit'} className="gap-1.5">
              {busy === 'ai-edit' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              Apply
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── Epic Section ─────────────────────────────────────────────────────────────
function EpicSection({
  group,
  defaultEpicOpen = false,
  activeFilter = 'all',
}: {
  group: USQAEpicGroup;
  defaultEpicOpen?: boolean;
  activeFilter?: 'all' | USQAStoryRating;
}) {
  const [epicOpen, setEpicOpen] = useState(defaultEpicOpen);
  const epicBadge =
    activeFilter !== 'all'
      ? { label: RATING_CONFIG[activeFilter].label, className: RATING_BADGE[activeFilter] }
      : { label: `Avg ${group.avgScore}%`, className: sc(group.avgScore) };

  return (
    <div className="border border-border rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => setEpicOpen((o) => !o)}
        className="w-full flex items-center gap-3 px-4 py-3.5 bg-muted/20 hover:bg-muted/30 transition-colors text-left"
      >
        {epicOpen ? <ChevronDown className="w-4 h-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 shrink-0 text-muted-foreground" />}
        <Layers className="w-4 h-4 shrink-0 text-primary" />
        <div className="flex-1 min-w-0">
          <span className="text-sm font-semibold truncate">{group.epicTitle || group.epicId}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Badge variant="secondary" className="text-xs">{group.stories.length} {group.stories.length === 1 ? 'Story' : 'Stories'}</Badge>
          <Badge variant="outline" className={`text-xs tabular-nums ${epicBadge.className}`}>{epicBadge.label}</Badge>
        </div>
      </button>

      {epicOpen && (
        <div className="border-t border-border bg-background/40 p-3 space-y-2">
          {group.stories.map((ev) => <StoryCard key={ev.storyId} ev={ev} />)}
        </div>
      )}
    </div>
  );
}

// ─── Stories Tab ─────────────────────────────────────────────────────────────
function StoriesTab({ result }: { result: USQAAssessmentResult }) {
  const storyEditMeta = useUSQAStore((s) => s.storyEditMeta);
  const [filter, setFilter] = useState<USQAStoryRating | 'all'>('all');
  const dist = useMemo(
    () => ratingDistributionFromEffective(result.storyEvaluations, storyEditMeta),
    [result.storyEvaluations, storyEditMeta],
  );

  const epicGroups = useMemo(
    () => epicGroupsFromResult(result, filter, storyEditMeta),
    [result, filter, storyEditMeta],
  );

  const needsRerun = looksLikeUngroupedAssessment(result);

  return (
    <div className="space-y-4">
      {needsRerun && (
        <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100/90">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">Epic mapping not detected</p>
            <p className="text-xs mt-1 opacity-90">
              This result was generated before epic parsing was available, or the Structuring agent needs a restart.
              Click <strong>New Assessment</strong>, re-upload your Excel, and run again. Epics like &quot;Login &amp; Authentication&quot; should appear — not &quot;Other Stories&quot; with Story 1, Story 2…
            </p>
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Review user stories mapped to each epic. Expand an epic to see its stories and quality results.
      </p>
      <div className="flex flex-wrap gap-2">
        {(['all', 'excellent', 'good', 'needs_improvement', 'poor'] as const).map((r) => {
          const label = r === 'all' ? 'All' : r === 'needs_improvement' ? 'Needs Work' : RATING_CONFIG[r].label;
          const count = r === 'all' ? result.storyEvaluations.length : dist[r];
          return (
            <button
              key={r}
              onClick={() => setFilter(r)}
              className={`px-3 py-1 rounded-full text-xs border transition-colors ${filter === r ? 'bg-primary text-primary-foreground border-primary' : 'border-border text-muted-foreground hover:border-primary/50'}`}
            >
              {label} <span className="opacity-70">({count})</span>
            </button>
          );
        })}
      </div>
      <div className="space-y-3">
        {epicGroups.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">No stories match this filter.</p>
        ) : (
          epicGroups.map((group, i) => (
            <EpicSection
              key={`${group.epicId}-${group.epicTitle}`}
              group={group}
              defaultEpicOpen={i === 0}
              activeFilter={filter}
            />
          ))
        )}
      </div>
    </div>
  );
}

// ─── Consolidated story row (read-only) ──────────────────────────────────────
function ConsolidatedStoryRow({
  ev,
  editedImprovements,
  storyEditMeta,
}: {
  ev: USQAStoryEvaluation;
  editedImprovements: Record<string, import('@/core-api/redux/usqaStore').USQAImprovement>;
  storyEditMeta: Record<string, import('@/core-api/redux/usqaStore').USQAStoryEditMeta>;
}) {
  const meta = storyEditMeta[ev.storyId];
  const accepted = meta?.accepted;
  const imp = accepted ? getImprovement(ev, editedImprovements) : null;
  const effective = getEffectiveStoryView(ev, meta);
  const label = parseStoryLabel(ev);
  const cfg = RATING_CONFIG[effective.rating];
  const storyText = accepted && imp
    ? (imp.iWant?.trim() || ev.storyTitle)
    : (ev.iWant?.trim() || ev.storyTitle);
  const acList = accepted && imp ? imp.ac : (ev.ac ?? []);

  return (
    <div className="border border-border/80 rounded-lg overflow-hidden bg-card/50 px-4 py-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-mono text-muted-foreground shrink-0">{label.id}</span>
        <span className="text-sm text-foreground/90 flex-1 min-w-0 truncate">{storyText}</span>
        <Badge
          variant="outline"
          className={`text-[10px] shrink-0 ${accepted ? 'border-emerald-400/40 text-emerald-400 bg-emerald-500/10' : 'border-amber-400/40 text-amber-400 bg-amber-500/10'}`}
        >
          {accepted ? 'Rewritten' : 'Original'}
        </Badge>
        <Badge variant="outline" className={`text-xs shrink-0 ${RATING_BADGE[effective.rating]}`}>
          {cfg.label}
        </Badge>
        <Badge variant="outline" className={`text-xs tabular-nums shrink-0 ${sc(effective.score)}`}>
          {effective.score}%
        </Badge>
      </div>
      {acList.length > 0 && (
        <div className="space-y-1.5 pl-2 border-l-2 border-border/60">
          {acList.map((ac, i) => (
            <p key={i} className="text-xs text-muted-foreground leading-relaxed">{ac}</p>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Consolidated epic section (same layout as Stories tab) ──────────────────
function ConsolidatedEpicSection({
  group,
  defaultEpicOpen = false,
  editedImprovements,
  storyEditMeta,
}: {
  group: USQAEpicGroup;
  defaultEpicOpen?: boolean;
  editedImprovements: Record<string, import('@/core-api/redux/usqaStore').USQAImprovement>;
  storyEditMeta: Record<string, import('@/core-api/redux/usqaStore').USQAStoryEditMeta>;
}) {
  const [epicOpen, setEpicOpen] = useState(defaultEpicOpen);
  const acceptedInEpic = group.stories.filter((s) => storyEditMeta[s.storyId]?.accepted).length;

  return (
    <div className="border border-border rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => setEpicOpen((o) => !o)}
        className="w-full flex items-center gap-3 px-4 py-3.5 bg-muted/20 hover:bg-muted/30 transition-colors text-left"
      >
        {epicOpen ? <ChevronDown className="w-4 h-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 shrink-0 text-muted-foreground" />}
        <Layers className="w-4 h-4 shrink-0 text-primary" />
        <div className="flex-1 min-w-0">
          <span className="text-sm font-semibold truncate">{group.epicTitle || group.epicId}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Badge variant="secondary" className="text-xs">
            {group.stories.length} {group.stories.length === 1 ? 'Story' : 'Stories'}
          </Badge>
          {acceptedInEpic > 0 && (
            <Badge variant="outline" className="text-xs border-emerald-400/40 text-emerald-400">
              {acceptedInEpic} rewritten
            </Badge>
          )}
        </div>
      </button>

      {epicOpen && (
        <div className="border-t border-border bg-background/40 p-3 space-y-2">
          {group.stories.map((ev) => (
            <ConsolidatedStoryRow
              key={ev.storyId}
              ev={ev}
              editedImprovements={editedImprovements}
              storyEditMeta={storyEditMeta}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Consolidated Tab (final output before export) ───────────────────────────
function ConsolidatedTab({ result }: { result: USQAAssessmentResult }) {
  const { editedImprovements, storyEditMeta } = useUSQAStore();
  const groups = useMemo(
    () => epicGroupsFromResult(result, 'all', storyEditMeta),
    [result, storyEditMeta],
  );

  const acceptedCount = result.storyEvaluations.filter((ev) => storyEditMeta[ev.storyId]?.accepted).length;
  const keptCount = result.storyEvaluations.length - acceptedCount;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">
            Final consolidated stories by epic — accepted rewrites plus originals kept as-is.
          </p>
          <div className="flex flex-wrap gap-3 mt-2 text-xs">
            <Badge variant="outline" className="border-emerald-400/40 text-emerald-400">
              {acceptedCount} accepted rewrites
            </Badge>
            <Badge variant="outline" className="border-amber-400/40 text-amber-400">
              {keptCount} kept as original
            </Badge>
          </div>
        </div>
        <Button
          size="sm"
          className="gap-2 shrink-0"
          onClick={() => downloadConsolidatedExcel(result, editedImprovements, storyEditMeta)}
        >
          <Download className="w-4 h-4" />
          Export Consolidated Excel
        </Button>
      </div>

      <div className="space-y-3">
        {groups.map((group, i) => (
          <ConsolidatedEpicSection
            key={`${group.epicId}-${group.epicTitle}`}
            group={group}
            defaultEpicOpen={i === 0}
            editedImprovements={editedImprovements}
            storyEditMeta={storyEditMeta}
          />
        ))}
      </div>
    </div>
  );
}

// ─── Root ────────────────────────────────────────────────────────────────────
export default function USQAResults() {
  const { result, activeResultTab, setActiveResultTab, reset } = useUSQAStore();
  if (!result) return null;

  const onConsolidated = activeResultTab === 'consolidated';
  const onSummary = activeResultTab === 'summary';
  const onStories = activeResultTab === 'stories';

  return (
    <div className="space-y-5 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">{result.projectName} — Quality Assessment</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            {result.totalStories} stories · {result.totalEpics} epics · {new Date(result.assessedAt).toLocaleString()}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {onSummary && (
            <Button size="sm" className="gap-2" onClick={() => setActiveResultTab('stories')}>
              Next: Review Stories <ArrowRightCircle className="w-4 h-4" />
            </Button>
          )}
          {onStories && (
            <Button size="sm" className="gap-2" onClick={() => setActiveResultTab('consolidated')}>
              Next: Consolidated <ArrowRightCircle className="w-4 h-4" />
            </Button>
          )}
          {onConsolidated && (
            <Button variant="outline" size="sm" className="gap-2" onClick={() => setActiveResultTab('stories')}>
              <ChevronLeft className="w-4 h-4" /> Back to Review
            </Button>
          )}
          <Button variant="outline" size="sm" className="gap-2" onClick={reset}>
            <RotateCcw className="w-4 h-4" />New Assessment
          </Button>
        </div>
      </div>
      <Tabs value={activeResultTab} onValueChange={(v) => setActiveResultTab(v as typeof activeResultTab)}>
        <TabsList className={`grid w-full ${onConsolidated ? 'grid-cols-1 max-w-xs' : 'grid-cols-2'}`}>
          {!onConsolidated && (
            <>
              <TabsTrigger value="summary" className="gap-1.5"><BarChart3 className="w-3.5 h-3.5" />Summary</TabsTrigger>
              <TabsTrigger value="stories" className="gap-1.5"><ClipboardList className="w-3.5 h-3.5" />Stories</TabsTrigger>
            </>
          )}
          {onConsolidated && (
            <TabsTrigger value="consolidated" className="gap-1.5"><FileDown className="w-3.5 h-3.5" />Consolidated Output</TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="summary" className="mt-5"><SummaryTab result={result} /></TabsContent>
        <TabsContent value="stories" className="mt-5"><StoriesTab result={result} /></TabsContent>
        <TabsContent value="consolidated" className="mt-5"><ConsolidatedTab result={result} /></TabsContent>
      </Tabs>
    </div>
  );
}
