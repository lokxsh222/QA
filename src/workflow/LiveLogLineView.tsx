import type { ReactNode } from 'react';

export type LiveLogKind = 'run' | 'pass' | 'fail' | 'info';

export type LiveLogLine = {
  t: string;
  kind: LiveLogKind;
  msg: string;
  videoUrl?: string;
};

export function LiveLogLineView({ line }: { line: LiveLogLine }): ReactNode {
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-x-2 gap-y-0.5">
        <span className="text-zinc-600 shrink-0 tabular-nums">[{line.t}]</span>
        {line.kind === 'pass' ? (
          <>
            <span className="text-emerald-400 font-semibold shrink-0">PASS:</span>
            <span className="text-zinc-300">{line.msg}</span>
          </>
        ) : line.kind === 'fail' ? (
          <>
            <span className="text-red-400 font-semibold shrink-0">FAIL:</span>
            <span className="text-zinc-300">{line.msg}</span>
          </>
        ) : line.kind === 'run' ? (
          <>
            <span className="text-zinc-500 shrink-0">Running:</span>
            <span className="text-zinc-200">{line.msg}</span>
          </>
        ) : (
          <span className="text-zinc-500">{line.msg}</span>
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
