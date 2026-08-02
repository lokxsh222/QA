import { useLayoutEffect, useRef } from 'react';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { cn } from '@/core-ui/utils/utils';
import { Check, ChevronRight } from 'lucide-react';

/** Scope creep workflow — same step numbers, labels focused on incremental work. */
const SCOPE_CREEP_STEPS = [
  { id: 1, label: 'Session Setup' },
  { id: 2, label: 'New Requirements' },
  { id: 3, label: 'PRD Delta' },
  { id: 4, label: 'Epic Delta' },
  { id: 5, label: 'Story Delta' },
  { id: 6, label: 'Governance' },
  { id: 7, label: 'Jira Push' },
];

export function ScopeCreepStepper() {
  const currentStep = useWizardStore((state) => state.currentStep);
  const highestCompletedStep = useWizardStore((state) => state.highestCompletedStep);
  const workflowCurrentStepBusy = useWizardStore((state) => state.workflowCurrentStepBusy);
  const setStep = useWizardStore((state) => state.setStep);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const stepItemRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const displayCurrentStep =
    currentStep === 3.5
      ? 3
      : currentStep === 7.5 || currentStep === 9.5 || currentStep >= 8
        ? 7
        : currentStep;

  const maxReachable = Math.max(highestCompletedStep, displayCurrentStep);

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    const stepEl = stepItemRefs.current.get(displayCurrentStep);
    if (!container || !stepEl) return;
    const cRect = container.getBoundingClientRect();
    const sRect = stepEl.getBoundingClientRect();
    const delta = sRect.left + sRect.width / 2 - (cRect.left + cRect.width / 2);
    container.scrollBy({ left: delta, behavior: 'smooth' });
  }, [displayCurrentStep]);

  return (
    <div
      ref={scrollContainerRef}
      className="w-full overflow-x-auto border-b bg-card/50 backdrop-blur-sm sticky top-0 z-10 h-[4.5rem] min-h-[4.5rem] flex items-center box-border"
    >
      <div className="flex items-center min-w-max px-4 py-1 w-full">
        {SCOPE_CREEP_STEPS.map((step, index) => {
          const isCompleted = step.id < currentStep || step.id <= highestCompletedStep;
          const isCurrent = step.id === displayCurrentStep;
          const isReachable = step.id <= maxReachable;
          const backNavBlocked = workflowCurrentStepBusy && step.id < currentStep;
          const canNavigate = (isReachable || isCurrent) && !backNavBlocked;

          return (
            <div
              key={step.id}
              ref={(el) => {
                if (el) stepItemRefs.current.set(step.id, el);
                else stepItemRefs.current.delete(step.id);
              }}
              className="flex items-center shrink-0"
            >
              <div
                className={cn(
                  'flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium transition-colors',
                  canNavigate ? 'cursor-pointer' : 'cursor-not-allowed opacity-50',
                  isCompleted && !isCurrent && canNavigate && 'text-primary hover:bg-primary/10',
                  isCurrent && 'bg-primary text-primary-foreground shadow-sm',
                  !isReachable && !isCurrent && 'text-muted-foreground',
                )}
                onClick={() => {
                  if (canNavigate) setStep(step.id);
                }}
                tabIndex={canNavigate ? 0 : -1}
                aria-disabled={!canNavigate}
                title={backNavBlocked ? 'Wait for this step to finish before going back' : undefined}
              >
                <div
                  className={cn(
                    'w-5 h-5 rounded-full flex items-center justify-center text-xs border',
                    isCompleted && !isCurrent && 'border-primary bg-primary text-primary-foreground',
                    isCurrent && 'border-transparent bg-background text-foreground',
                    !isReachable && !isCurrent && 'border-muted-foreground',
                  )}
                >
                  {isCompleted && !isCurrent ? <Check className="w-3 h-3" /> : step.id}
                </div>
                <span>{step.label}</span>
              </div>
              {index < SCOPE_CREEP_STEPS.length - 1 && (
                <div className="mx-2 text-primary/35" aria-hidden>
                  <ChevronRight className="w-4 h-4" />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
