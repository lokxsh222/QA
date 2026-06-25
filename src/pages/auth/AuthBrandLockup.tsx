import { AppBrandWordmark } from '@/components/AppBrandWordmark';

/** Logo + stacked brand line + subtitle (auth screens — avoids inline “pasted” run-on with ambient glyphs). */
export function AuthBrandLockup({ subtitle }: { subtitle: string }) {
  return (
    <div className="relative z-20 mb-8 flex items-start gap-3">
      <img
        src={`${import.meta.env.BASE_URL}phtn-logo-dark-theme.svg`}
        alt=""
        className="mt-0.5 h-10 w-10 shrink-0 object-contain opacity-95"
      />
      <div className="flex min-w-0 flex-col gap-1">
        <div className="text-[#fafafa] [&_.text-foreground]:text-[#fafafa]">
          <AppBrandWordmark className="text-base leading-snug" suffix="" />
        </div>
        <p className="max-w-[16rem] text-[11px] leading-snug text-[#a1a1aa]">{subtitle}</p>
      </div>
    </div>
  );
}
