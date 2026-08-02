import { GitBranchPlus } from 'lucide-react';
import { useScopeCreepContext } from '@/core-ui/hooks/useScopeCreepContext';

export function ScopeCreepBanner() {
  const { isScopeCreepMode, originalProjectName } = useScopeCreepContext();

  if (!isScopeCreepMode) return null;

  return (
    <div className="mb-6 rounded-lg border border-green-500/30 bg-green-500/5 px-4 py-3">
      <div className="flex items-start gap-3">
        <GitBranchPlus className="h-5 w-5 text-green-600 dark:text-green-400 mt-0.5 shrink-0" />
        <div className="min-w-0">
          <p className="font-semibold text-sm text-green-800 dark:text-green-300">
            Scope creep session
          </p>
          <p className="text-sm text-muted-foreground mt-0.5">
            Based on published project{' '}
            <span className="font-medium text-foreground">{originalProjectName ?? 'original project'}</span>.
            Items marked <span className="text-green-600 dark:text-green-400 font-medium">New</span> were
            added in this session; <span className="font-medium">Existing</span> items are unchanged from the baseline.
          </p>
        </div>
      </div>
    </div>
  );
}
