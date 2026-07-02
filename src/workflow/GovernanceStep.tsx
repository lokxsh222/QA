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
  governanceSimpleOverallLabel,
  pickCoverageAnalysisFromHierarchy,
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
  const dimensionRows = useMemo(() => dimensionRowsForUi(coverage), [coverage]);
  const overallLabel = useMemo(
    () => (typeof overallScore === 'number' ? governanceSimpleOverallLabel(overallScore) : null),
    [overallScore]
  );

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
    <div className="flex flex-col gap-4 min-w-0 pb-3">
      <div className="space-y-1.5">
        <h3 className="text-lg font-semibold text-foreground tracking-tight">QA Governance</h3>
        <p className="text-xs text-muted-foreground leading-snug max-w-2xl">
          Nine governance dimensions including positive (happy-path) and negative testing, CLEAR design quality, and
          cross-cutting areas. Detail scores below; the headline score is a weighted blend.{' '}
          <strong className="font-medium text-foreground/90">Run QA Governance</strong> (Generate step) always scores all
          nine dimensions on the current suite. Refinement notes under{' '}
          <strong className="font-medium text-foreground/90">Refine &amp; Regenerate</strong> only steer test generation,
          not scoring.
        </p>
        <div
          className={cn(
            'flex flex-col gap-3 md:flex-row md:items-stretch md:gap-4',
            hasScores && 'md:items-center'
          )}
        >
          <div className="min-w-0 flex-1 space-y-1.5">
            {generateStatus && (generateStatus.type === 'loading' || generateStatus.type === 'error') && (
              <p
                className={cn(
                  'text-xs rounded-md border px-2.5 py-1.5 max-w-2xl',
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
              <p className="text-xs rounded-md border border-emerald-500/30 bg-emerald-950/20 text-emerald-100 px-2.5 py-1.5 md:max-w-none">
                {generateStatus.message}
              </p>
            ) : null}
            {!hasScores && generateStatus?.type !== 'loading' ? (
              <p className="text-xs text-muted-foreground border border-dashed border-border/60 rounded-md px-2.5 py-1.5 max-w-2xl leading-snug">
                No governance scores loaded yet. From the Generate step, click <strong>Run QA Governance</strong> (or ensure
                the full pipeline returned <span className="font-mono">coverage_analysis</span>).
              </p>
            ) : null}
          </div>

          {hasScores ? (
            <div className="flex shrink-0 flex-col gap-3 rounded-md border border-[#d4a574]/40 bg-card/60 px-4 py-3 sm:flex-row sm:items-center sm:gap-4 dark:bg-black/25 md:min-w-[260px]">
              <div className="flex items-center justify-center gap-2 sm:justify-start">
                <div
                  className={cn(
                    'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                    'bg-[#d4a574]/15 text-[#d4a574] ring-1 ring-[#d4a574]/35'
                  )}
                  aria-hidden
                >
                  <ShieldCheck className="h-[1.125rem] w-[1.125rem]" strokeWidth={2} />
                </div>
                <span className="text-xs font-semibold text-foreground tracking-tight">Overall Score</span>
              </div>
              <div className="flex flex-1 flex-col items-center gap-1.5 sm:items-end">
                <div className="flex items-baseline gap-0.5 tabular-nums leading-none">
                  <span className="text-2xl font-bold tracking-tight text-[#e8c088] sm:text-3xl">
                    {overallScore}
                  </span>
                  <span className="text-sm font-semibold text-[#d4a574]/80">/100</span>
                </div>
                {overallLabel ? (
                  <p className={cn('text-center text-base sm:text-right w-full', overallLabel.className)}>
                    {overallLabel.label}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <Card
        className={cn(
          'min-w-0 border-2 border-[#d4a574]/45 shadow-[0_0_28px_rgba(212,165,116,0.12)] bg-card/95',
          'dark:border-[#d4a574]/40 dark:bg-black/35 dark:shadow-[0_0_32px_rgba(212,165,116,0.08)]'
        )}
      >
        <CardContent className="p-4 sm:p-5">
          <div className="min-w-0">
            <h4 className="text-sm font-semibold text-foreground tracking-tight mb-1">Coverage dimensions</h4>
            <p className="text-[11px] text-muted-foreground leading-snug mb-3 max-w-3xl">
              Each value is the model&apos;s 0–100 score for that governance area. Rows are ordered with the lowest scores
              first.
            </p>

            {dimensionRows.length === 0 ? (
              <p className="text-xs text-muted-foreground leading-snug">
                Dimension scores will appear here after a successful governance run.
              </p>
            ) : (
              <ul className="space-y-3.5">
                {dimensionRows.map((m) => (
                  <li key={m.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1 items-baseline">
                    <span className="text-xs font-medium text-foreground leading-snug min-w-0 break-words">
                      {m.label}
                    </span>
                    <span className="text-xs font-semibold tabular-nums text-foreground shrink-0 text-right">
                      {m.value}%
                    </span>
                    <div className="col-span-2 h-1.5 w-full min-w-0 rounded-full bg-muted/50 dark:bg-black/45 overflow-hidden ring-1 ring-inset ring-black/5 dark:ring-white/5">
                      <div
                        className={cn('h-full rounded-full transition-all duration-700 ease-out', m.barClass)}
                        style={{ width: `${m.value}%` }}
                      />
                    </div>
                    {m.note ? (
                      <p className="col-span-2 text-[11px] sm:text-xs text-muted-foreground leading-snug">
                        {m.note}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </CardContent>
      </Card>

      <footer className="flex flex-col-reverse gap-2 pt-2 border-t border-border/50 dark:border-border sm:flex-row sm:items-center sm:justify-between">
        <Button
          type="button"
          variant="ghost"
          className="text-muted-foreground hover:text-foreground justify-start px-0 sm:px-4"
          onClick={onBack}
        >
          Back
        </Button>
        <div className="flex flex-col gap-2 sm:flex-row sm:gap-2 sm:justify-end sm:ml-auto">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={cn(
              'gap-1.5 border-border/90 bg-transparent hover:bg-muted/30 h-9',
              'dark:border-white/20 dark:text-foreground dark:hover:bg-white/5'
            )}
            onClick={openRefine}
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden />
            Refine &amp; Regenerate
          </Button>
          <Button
            type="button"
            size="sm"
            className={cn(
              'gap-1.5 h-9 px-5 rounded-lg font-semibold shadow-sm',
              'bg-emerald-600 text-white hover:bg-emerald-500',
              'dark:bg-emerald-600 dark:hover:bg-emerald-500'
            )}
            onClick={onExecute}
            aria-label="Execute"
          >
            <Play className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} aria-hidden />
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
              Tell us what to improve—e.g. &quot;increase edge case coverage&quot;, expand negative paths,
              or clarify acceptance criteria. Only the requested test types (positive, negative, or edge)
              will be added on regeneration.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label htmlFor="governance-refine-note" className="text-sm font-medium text-foreground">
              Refinement instructions
            </label>
            <Textarea
              id="governance-refine-note"
              placeholder="e.g. Increase edge case coverage for pagination limits and empty states…"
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
