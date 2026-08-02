import { Badge } from '@/core-ui/components/atoms/ui/badge';

export function BaselineBadge({ className }: { className?: string }) {
  return (
    <Badge variant="secondary" className={`shrink-0 ${className ?? ''}`}>
      Existing
    </Badge>
  );
}
