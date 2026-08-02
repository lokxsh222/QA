import { cn } from '@/core-ui/utils/utils';

/** Shared green styling when Jira / Atlassian OAuth is connected. */
export const JIRA_CONNECTED_BADGE =
  'text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20';

export function jiraConnectedDotClass(connected: boolean): string {
  return connected ? 'bg-emerald-500' : 'bg-muted-foreground/50';
}

export function jiraConnectedTextClass(connected: boolean): string {
  return connected
    ? 'text-emerald-600 dark:text-emerald-400 font-medium'
    : 'text-red-500 dark:text-red-400 font-medium';
}

export function jiraConnectedPanelClass(connected: boolean): string {
  return cn(
    'rounded-xl border bg-card/90 px-4 py-3 flex items-center gap-2',
    connected ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-border/60',
  );
}

export function jiraConnectedCardClass(connected: boolean): string {
  return connected ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-border';
}

export function jiraConnectedTitleClass(connected: boolean): string {
  return connected ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground';
}
