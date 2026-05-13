import { useMemo, useState } from 'react';
import { Loader2, Play, RotateCw, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useWizardStore } from '@/store/wizardStore';
import { useOrchestrationStore } from '@/store/orchestrationStore';
import { cn } from '@/lib/utils';
import { runGovernanceRefinement } from '@/workflow/runGovernanceRefinement';
import {
  dimensionRowsForUi,
  pickCoverageAnalysisFromHierarchy,
  riskPresentationFromLevel,
} from '@/lib/governanceCoverageUi';

const ACCENT_BTN =
  'bg-[#d4a574] text-[#1a1a1a] hover:bg-[#c49a6c] dark:bg-[#d4a574] dark:text-[#1a1a1a] font-semibold';

export function GovernanceStep({
  onBack,
  onExecute,
}: {
  onBack: () => void;
  /** Go to Execute Test Suite (workflow step 5). */
  onExecute: () => void;
}) {
  const setGovernanceRefinementNote = useWizardStore((s) => s.setGovernanceRefinementNote);
  const setWorkflowStep = useWizardStore((s) => s.setWorkflowStep);
  const setPendingRevealGenerateTestTree = useWizardStore((s) => s.setPendingRevealGenerateTestTree);
  const storedNote = useWizardStore((s) => s.governanceRefinementNote);
  const generateStatus = useOrchestrationStore((s) => s.generateStatus);
  const bulkHierarchy = useOrchestrationStore((s) => s.bulkHierarchy);

  const [refineOpen, setRefineOpen] = useState(false);
  const [draftNote, setDraftNote] = useState(storedNote);
  const [refineBusy, setRefineBusy] = useState(false);
  const [refineErr, setRefineErr] = useState<string | null>(null);

  const coverage = useMemo(() => pickCoverageAnalysisFromHierarchy(bulkHierarchy), [bulkHierarchy]);
  const overallScore = coverage?.overall_score;
  const hasScores = typeof overallScore === 'number' && Number.isFinite(overallScore);
  const risk = useMemo(() => riskPresentationFromLevel(coverage?.risk_level), [coverage?.risk_level]);
  const dimensionRows = useMemo(() => dimensionRowsForUi(coverage), [coverage]);

  const openRefine = () => {
    setDraftNote(storedNote);
    setRefineOpen(true);
  };

  const applyRefinement = async () => {
    setRefineErr(null);
    setGovernanceRefinementNote(draftNote.trim());
    setRefineBusy(true);
    try {
      const { anySuccess } = await runGovernanceRefinement({ message: draftNote });
      setRefineOpen(false);
      if (anySuccess) {
        setPendingRevealGenerateTestTree(true);
        setWorkflowStep(3);
      }
    } catch (e) {
      setRefineErr(e instanceof Error ? e.message : String(e));
    } finally {
      setRefineBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-8 min-w-0 pb-4">
      <div className="space-y-2">
        <h3 className="text-xl font-semibold text-foreground tracking-tight">QA Governance</h3>
        <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
          Review coverage scores from the QA-Governance agent (LLM-backed analysis of your story, intent plan, and
          generated feature files).
        </p>
        {generateStatus && (generateStatus.type === 'loading' || generateStatus.type === 'error') && (
          <p
            className={cn(
              'text-sm rounded-md border px-3 py-2 max-w-2xl',
              generateStatus.type === 'error'
                ? 'border-red-500/35 bg-red-950/25 text-red-200'
                : 'border-[#d4a574]/35 bg-[#d4a574]/10 text-foreground'
            )}
            role="status"
          >
            {generateStatus.message}
          </p>
        )}
        {generateStatus?.type === 'success' && generateStatus.message ? (
          <p className="text-sm rounded-md border border-emerald-500/30 bg-emerald-950/20 text-emerald-100 px-3 py-2 max-w-2xl">
            {generateStatus.message}
          </p>
        ) : null}
        {!hasScores && generateStatus?.type !== 'loading' ? (
          <p className="text-sm text-muted-foreground border border-dashed border-border/60 rounded-md px-3 py-2 max-w-2xl">
            No governance scores loaded yet. From the Generate step, click <strong>Run QA Governance</strong> (or ensure
            the full pipeline returned <span className="font-mono">coverage_analysis</span>).
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)] lg:items-stretch lg:min-h-0">
        <Card
          className={cn(
            'border-2 border-[#d4a574]/45 shadow-[0_0_28px_rgba(212,165,116,0.12)] bg-card/95',
            'dark:border-[#d4a574]/40 dark:bg-black/35 dark:shadow-[0_0_32px_rgba(212,165,116,0.08)]'
          )}
        >
          <CardContent className="flex flex-col items-center text-center gap-8 p-6 sm:p-8">
            <div className="flex items-center justify-center gap-3">
              <div
                className={cn(
                  'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl',
                  'bg-[#d4a574]/15 text-[#d4a574] ring-1 ring-[#d4a574]/35'
                )}
                aria-hidden
              >
                <ShieldCheck className="h-6 w-6" strokeWidth={2} />
              </div>
              <span className="text-sm font-semibold text-foreground tracking-tight">Overall Score</span>
            </div>

            <div className="flex flex-col items-center text-center w-full pt-1">
              <div className="flex items-baseline gap-1 tabular-nums leading-none">
                <span className="text-5xl font-bold tracking-tight text-[#e8c088] sm:text-[3.25rem]">
                  {hasScores ? overallScore : '—'}
                </span>
                <span className="text-xl font-semibold text-[#d4a574]/80">/100</span>
              </div>
              <p className={cn('mt-4 text-center', risk.className)}>{hasScores ? risk.label : 'Awaiting analysis'}</p>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/60 dark:border-border/80 bg-card/80 dark:bg-black/25 shadow-sm min-w-0 flex flex-col max-h-[min(26rem,calc(100dvh-13rem))] lg:max-h-[min(28rem,calc(100dvh-12rem))]">
          <CardContent className="p-6 sm:p-8 flex flex-col min-h-0 flex-1 gap-6 overflow-hidden">
            <h4 className="text-base font-semibold text-foreground tracking-tight shrink-0">Coverage dimensions</h4>

            {dimensionRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">Dimension scores will appear here after a successful governance run.</p>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain pr-1 [-webkit-overflow-scrolling:touch]">
                <ul className="space-y-6 pb-0.5">
                  {dimensionRows.map((m) => (
                    <li key={m.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 items-baseline">
                      <span className="text-sm font-medium text-foreground leading-snug min-w-0 break-words">
                        {m.label}
                      </span>
                      <span className="text-sm font-semibold tabular-nums text-foreground shrink-0 text-right">
                        {m.value}%
                      </span>
                      <div className="col-span-2 h-1.5 w-full min-w-0 rounded-full bg-muted/40 dark:bg-black/50 overflow-hidden">
                        <div
                          className={cn('h-full rounded-full transition-all duration-700 ease-out', m.barClass)}
                          style={{ width: `${m.value}%` }}
                        />
                      </div>
                      {m.note ? (
                        <p className="col-span-2 text-xs text-muted-foreground leading-relaxed">{m.note}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <footer className="flex flex-col-reverse gap-3 pt-2 border-t border-border/50 dark:border-border sm:flex-row sm:items-center sm:justify-between">
        <Button
          type="button"
          variant="ghost"
          className="text-muted-foreground hover:text-foreground justify-start px-0 sm:px-4"
          onClick={onBack}
        >
          Back
        </Button>
        <div className="flex flex-col gap-3 sm:flex-row sm:gap-3 sm:justify-end sm:ml-auto">
          <Button
            type="button"
            variant="outline"
            className={cn(
              'gap-2 border-border/90 bg-transparent hover:bg-muted/30',
              'dark:border-white/20 dark:text-foreground dark:hover:bg-white/5'
            )}
            onClick={openRefine}
          >
            <RotateCw className="h-4 w-4" aria-hidden />
            Refine &amp; Regenerate
          </Button>
          <Button
            type="button"
            className={cn(
              'gap-2 h-11 px-7 rounded-xl font-semibold shadow-sm',
              'bg-emerald-600 text-white hover:bg-emerald-500',
              'dark:bg-emerald-600 dark:hover:bg-emerald-500'
            )}
            onClick={onExecute}
            aria-label="Execute"
          >
            <Play className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden />
            Execute
          </Button>
        </div>
      </footer>

      <Dialog open={refineOpen} onOpenChange={setRefineOpen}>
        <DialogContent
          className={cn(
            'dark:bg-[#1e1e1e] dark:border-border max-w-lg',
            'sm:max-w-[520px]'
          )}
        >
          <DialogHeader>
            <DialogTitle>Refine &amp; Regenerate</DialogTitle>
            <DialogDescription>
              Tell us what to improve—ambiguous requirements, weak coverage, flaky scenarios, or test data concerns.
              We&apos;ll use this to steer the next regeneration pass.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label htmlFor="governance-refine-note" className="text-sm font-medium text-foreground">
              Refinement instructions
            </label>
            <Textarea
              id="governance-refine-note"
              placeholder="e.g. Expand negative paths for OTP expiry; clarify lock-out messaging in AC-03; add API 429 coverage…"
              value={draftNote}
              onChange={(e) => setDraftNote(e.target.value)}
              className="min-h-[140px] dark:bg-black/35 dark:border-border"
            />
            {refineErr ? (
              <p className="text-sm text-red-400" role="alert">
                {refineErr}
              </p>
            ) : null}
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => setRefineOpen(false)} disabled={refineBusy}>
              Cancel
            </Button>
            <Button type="button" className={cn(ACCENT_BTN)} onClick={() => void applyRefinement()} disabled={refineBusy}>
              {refineBusy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin inline mr-2" aria-hidden />
                  Regenerating…
                </>
              ) : (
                <>Apply &amp; queue regeneration</>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
