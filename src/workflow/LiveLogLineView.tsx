import type { ReactNode } from 'react';

import type { LiveLogKind } from '@/lib/liveLogUtils';

export type { LiveLogKind };

export type LiveLogLine = {
  t: string;
  kind: LiveLogKind;
  msg: string;
  videoUrl?: string;
};

function kindPrefix(kind: LiveLogKind): { label: string; className: string } | null {
  switch (kind) {
    case 'pass':
      return { label: 'PASS:', className: 'text-emerald-400 font-semibold' };
    case 'fail':
      return { label: 'FAIL:', className: 'text-red-400 font-semibold' };
    case 'run':
      return { label: 'Running:', className: 'text-zinc-500' };
    default:
      return null;
  }
}

export function LiveLogLineView({ line }: { line: LiveLogLine }): ReactNode {
  const prefix = kindPrefix(line.kind);
  const msgClass =
    line.kind === 'pass' ? 'text-zinc-300' : line.kind === 'fail' ? 'text-zinc-300' : line.kind === 'run' ? 'text-zinc-200' : 'text-zinc-500';

  return (
    <div className="space-y-1.5">
      <div
        className={
          prefix
            ? 'grid grid-cols-[auto_auto_minmax(0,1fr)] gap-x-2 items-baseline min-w-0'
            : 'grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 items-baseline min-w-0'
        }
      >
        <span className="text-zinc-600 shrink-0 tabular-nums whitespace-nowrap">[{line.t}]</span>
        {prefix ? (
          <>
            <span className={`shrink-0 whitespace-nowrap ${prefix.className}`}>{prefix.label}</span>
            <span className={`min-w-0 break-words ${msgClass}`}>{line.msg}</span>
          </>
        ) : (
          <span className={`min-w-0 break-words col-start-2 ${msgClass}`}>{line.msg}</span>
        )}
      </div>
      {line.videoUrl ? (
        <video
          src={line.videoUrl}
          controls
          playsInline
          preload="metadata"
          className="w-full max-w-md rounded border border-white/15 bg-black/80"
        />
      ) : null}
    </div>
  );
}
