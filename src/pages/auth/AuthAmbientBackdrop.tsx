import {
  Bug,
  Cpu,
  FlaskConical,
  GitBranch,
  Sparkles,
  Zap,
} from 'lucide-react';
import { APP_DISPLAY_NAME_PRIMARY } from '@/lib/appDisplayName';
import { cn } from '@/lib/utils';

const FLOAT_ICONS = [Sparkles, Cpu, Zap, GitBranch, Bug, FlaskConical] as const;

/** Grid + glow + drifting glyphs behind login / forgot-password flows */
export function AuthAmbientBackdrop({ className }: { className?: string }) {
  const parts = APP_DISPLAY_NAME_PRIMARY.split('.');
  const brandUpper =
    parts.length >= 2
      ? `${parts[0].toUpperCase()}.${parts.slice(1).join('.').toUpperCase()}`
      : APP_DISPLAY_NAME_PRIMARY.toUpperCase();

  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-0 overflow-hidden',
        className
      )}
      aria-hidden
    >
      {/* Fine grid */}
      <div
        className="absolute inset-0 opacity-[0.06]"
        style={{
          backgroundImage: `
            linear-gradient(to right, #fafafa 1px, transparent 1px),
            linear-gradient(to bottom, #fafafa 1px, transparent 1px)
          `,
          backgroundSize: '48px 48px',
        }}
      />

      {/* Radial vignette */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_72%_52%_at_50%_40%,transparent_0%,#0b0b0d_80%)]" />

      {/* Warm center glow — accent ~ #d9a773 */}
      <div className="absolute left-1/2 top-[40%] h-[min(88vw,580px)] w-[min(88vw,580px)] -translate-x-1/2 rounded-full bg-[#d9a773]/22 blur-[108px] animate-qa-auth-glow" />

      {/* Drifting particles */}
      <div className="absolute inset-0">
        {Array.from({ length: 20 }).map((_, i) => (
          <div
            key={i}
            className="absolute h-1 w-1 rounded-full bg-[#d9a773]/35 animate-qa-auth-drift"
            style={{
              left: `${6 + (i * 43) % 88}%`,
              top: `${10 + (i * 29) % 72}%`,
              animationDelay: `${i * 0.32}s`,
              animationDuration: `${11 + (i % 6)}s`,
            }}
          />
        ))}
      </div>

      {/* Floating tech icons */}
      {FLOAT_ICONS.map((Icon, i) => (
        <div
          key={i}
          className="absolute text-[#d9a773]/12 animate-qa-auth-drift"
          style={{
            /* Keep glyphs off the top-left brand strip so they never read as “extra” UI next to the lockup */
            left: `${12 + (i * 17) % 76}%`,
            top: `${32 + (i % 3) * 16}%`,
            animationDelay: `${1 + i * 0.75}s`,
            animationDuration: `${15 + i}s`,
          }}
        >
          <Icon className="h-8 w-8 sm:h-10 sm:w-10" strokeWidth={1} />
        </div>
      ))}

      {/* Footer watermark — matches mock */}
      <div className="absolute bottom-5 left-5 hidden text-[10px] font-medium uppercase tracking-[0.32em] text-[#d4d4d8]/40 sm:left-6 lg:bottom-6 lg:left-8 lg:block">
        {brandUpper} QA pipeline intelligence
      </div>
    </div>
  );
}
