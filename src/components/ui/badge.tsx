import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary text-primary-foreground hover:bg-primary/80',
        secondary: 'border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80',
        outline: 'text-foreground',
        success:
          'border-emerald-500/40 bg-emerald-500/[0.12] text-emerald-700 dark:text-emerald-400',
        readiness:
          'border-[#2d5a27]/55 bg-[#142814]/95 text-emerald-400 dark:text-emerald-400 font-semibold',
        tcPositive:
          'border-emerald-600/45 bg-emerald-950/35 text-emerald-400 font-semibold normal-case',
        tcNegative:
          'border-teal-600/45 bg-teal-950/25 text-teal-300 font-semibold normal-case',
        tcEdge:
          'border-amber-600/40 bg-amber-950/25 text-amber-200 font-semibold normal-case',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
);

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
