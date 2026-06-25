import { APP_BRAND_STEM } from '@/lib/appDisplayName';
import { cn } from '@/lib/utils';

/** Product wordmark: **PHTN** (uppercase) + gold `.ai`, optional suffix (sidebar uses `" QA"`). */
export function AppBrandWordmark({
  className,
  suffix = ' QA',
}: {
  className?: string;
  /** Plain text after `.ai`, e.g. `" QA"` for nav; `undefined` or `''` for logo-only line */
  suffix?: string;
}) {
  const showSuffix = suffix != null && suffix !== '';
  return (
    <span className={cn('font-bold tracking-tight', className)}>
      <span className="uppercase tracking-[0.04em] text-foreground">{APP_BRAND_STEM}</span>
      <span className="normal-case text-[#d4a574] dark:text-[#e8c088]">.ai</span>
      {showSuffix ? <span className="text-foreground">{suffix}</span> : null}
    </span>
  );
}
