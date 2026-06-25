import { Bug, Code2, FileText, Lightbulb, ListChecks } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface AuthFlowDiagramProps {
  /** 0–3 cycle synced with left-column QA pipeline steps */
  activePhase: number;
  className?: string;
}

const OUTPUTS = [
  { label: 'Test cases', icon: ListChecks },
  { label: 'Automation scripts', icon: Code2 },
  { label: 'Bug reports', icon: Bug },
] as const;

/** Animated QA funnel: requirements → AI QA hub → tests / automation / defects. */
export function AuthFlowDiagram({ activePhase, className }: AuthFlowDiagramProps) {
  const inputLit = activePhase === 0;
  const hubLit = activePhase === 1;
  const outputsLit = activePhase === 2;
  const finaleLit = activePhase === 3;

  return (
    <div
      className={cn(
        'relative mx-auto flex w-full flex-col items-center px-2 py-4 sm:py-6',
        className
      )}
    >
      {/* Orbital rings behind hub — outer wrapper handles position; inner rotates */}
      <div className="pointer-events-none absolute left-1/2 top-[46%] -translate-x-1/2 -translate-y-1/2">
        <div
          className={cn(
            'flex h-[200px] w-[200px] items-center justify-center transition-opacity duration-700 animate-[spin_28s_linear_infinite]',
            hubLit || finaleLit ? 'opacity-70' : 'opacity-25'
          )}
        >
          <div
            className="h-full w-full rounded-full border"
            style={{ borderColor: 'rgba(217,167,115,0.35)' }}
          />
        </div>
      </div>
      <div className="pointer-events-none absolute left-1/2 top-[46%] -translate-x-1/2 -translate-y-1/2">
        <div
          className={cn(
            'flex h-[260px] w-[260px] items-center justify-center transition-opacity duration-700 animate-[spin_38s_linear_infinite_reverse]',
            hubLit ? 'opacity-45' : 'opacity-15'
          )}
        >
          <div
            className="h-full w-full rounded-full border"
            style={{ borderColor: 'rgba(217,167,115,0.28)' }}
          />
        </div>
      </div>

      {/* Source — what QA consumes */}
      <div
        className={cn(
          'relative z-[2] flex w-full max-w-[min(100%,300px)] items-center gap-2 rounded-xl border px-4 py-3 transition-all duration-700 ease-out sm:text-sm',
          inputLit || finaleLit
            ? 'scale-[1.02] border-[#d9a773]/55 bg-[#27272a] shadow-[0_0_36px_-10px_rgba(217,167,115,0.5)]'
            : 'scale-100 border-[#3f3f46] bg-[#27272a]/90 opacity-85'
        )}
      >
        <FileText
          className={cn(
            'h-4 w-4 shrink-0 transition-colors duration-500 sm:h-5 sm:w-5',
            inputLit ? 'text-[#d9a773]' : 'text-[#d9a773]/55'
          )}
          aria-hidden
        />
        <span className="text-center text-[11px] font-medium leading-snug text-[#d4d4d8] sm:text-xs">
          Requirements &amp; user stories
        </span>
      </div>

      {/* Vertical connector + flowing packet */}
      <div className="relative z-[1] flex h-14 w-full flex-col items-center justify-center overflow-visible">
        <div className="absolute top-1 bottom-2 w-px bg-gradient-to-b from-[#d9a773]/55 via-[#3f3f46] to-[#3f3f46]/80" />
        <span
          className="animate-qa-flow-packet absolute top-1 h-2 w-2 rounded-full bg-[#d9a773] shadow-[0_0_12px_2px_rgba(217,167,115,0.55)]"
          aria-hidden
        />
      </div>

      {/* QA AI hub */}
      <div className="relative z-[2] flex flex-col items-center">
        <div
          className={cn(
            'relative flex h-[7.25rem] w-[7.25rem] items-center justify-center rounded-full border-2 transition-all duration-700 ease-out sm:h-[8rem] sm:w-[8rem]',
            hubLit || finaleLit
              ? 'scale-105 border-[#d9a773]/70 shadow-[0_0_56px_-14px_rgba(217,167,115,0.55)]'
              : 'scale-100 border-[#d9a773]/35 shadow-[0_0_32px_-18px_rgba(217,167,115,0.25)]'
          )}
          style={{
            background:
              'radial-gradient(circle at 32% 28%, rgba(217,167,115,0.22), transparent 58%), #1c1c1f',
          }}
        >
          <div
            className={cn(
              'absolute inset-2 rounded-full blur-md transition-opacity duration-500',
              hubLit ? 'animate-qa-hub-inner-glow opacity-90' : 'opacity-40'
            )}
            style={{ backgroundColor: 'rgba(217,167,115,0.15)' }}
          />
          <div className="relative flex flex-col items-center gap-1">
            <Lightbulb
              className={cn(
                'h-8 w-8 transition-all duration-500 sm:h-9 sm:w-9',
                hubLit || finaleLit ? 'scale-110 text-[#d9a773]' : 'text-[#d9a773]/75'
              )}
              aria-hidden
            />
            <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#fafafa]">
              AI QA Agents
            </span>
          </div>
        </div>
      </div>

      {/* Fork */}
      <div className="relative z-[1] flex h-16 w-full max-w-[min(100%,340px)] flex-col items-center pt-1">
        <div className="h-6 w-px bg-gradient-to-b from-[#d9a773]/45 to-[#3f3f46]" />
        <div className="relative h-3 w-[85%] max-w-[min(100%,300px)]">
          <div className="absolute left-[17%] right-[17%] top-1/2 h-px -translate-y-1/2 bg-gradient-to-r from-transparent via-[#d9a773]/35 to-transparent" />
          <div className="absolute left-[17%] top-0 h-3 w-px -translate-x-1/2 bg-gradient-to-b from-[#d9a773]/35 to-[#3f3f46]" />
          <div className="absolute left-1/2 top-0 h-3 w-px -translate-x-1/2 bg-gradient-to-b from-[#d9a773]/35 to-[#3f3f46]" />
          <div className="absolute right-[17%] top-0 h-3 w-px translate-x-1/2 bg-gradient-to-b from-[#d9a773]/35 to-[#3f3f46]" />
        </div>
      </div>

      <div className="relative z-[2] grid w-full max-w-[min(100%,380px)] grid-cols-3 gap-2 sm:gap-3">
        {OUTPUTS.map(({ label, icon: Icon }, i) => (
          <div
            key={label}
            className={cn(
              'flex flex-col items-center gap-1.5 rounded-lg border px-2 py-2.5 text-center transition-all duration-700 ease-out sm:gap-2 sm:py-3',
              outputsLit || finaleLit
                ? 'translate-y-0 border-[#d9a773]/40 bg-[#18181b] opacity-100 shadow-[0_0_20px_-8px_rgba(217,167,115,0.35)]'
                : 'translate-y-1 border-[#3f3f46] bg-[#18181b]/75 opacity-65'
            )}
            style={{
              transitionDelay: outputsLit || finaleLit ? `${i * 90}ms` : '0ms',
            }}
          >
            <Icon
              className={cn(
                'h-4 w-4 shrink-0 transition-colors duration-500 sm:h-5 sm:w-5',
                outputsLit || finaleLit ? 'text-[#d9a773]' : 'text-[#d9a773]/45'
              )}
              aria-hidden
            />
            <span className="text-[9px] font-medium leading-tight text-[#d4d4d8] sm:text-[10px]">{label}</span>
          </div>
        ))}
      </div>

      <p
        className={cn(
          'mt-9 text-center text-[10px] font-semibold uppercase tracking-[0.42em] transition-all duration-700 sm:tracking-[0.48em]',
          finaleLit
            ? 'text-[#d9a773] drop-shadow-[0_0_12px_rgba(217,167,115,0.45)]'
            : 'text-[#d9a773]/65'
        )}
      >
        Minutes · not weeks
      </p>
    </div>
  );
}
