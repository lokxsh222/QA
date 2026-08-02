import { Badge } from '@/core-ui/components/atoms/ui/badge';

export function IncrementalBadge({ className }: { className?: string }) {
  return (
    <Badge
      variant="outline"
      className={`bg-green-500/10 text-green-700 border-green-500/30 dark:text-green-400 shrink-0 ${className ?? ''}`}
    >
      New
    </Badge>
  );
}
