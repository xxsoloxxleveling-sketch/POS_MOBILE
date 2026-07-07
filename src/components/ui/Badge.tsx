import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'accent';

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

const toneClasses: Record<BadgeTone, string> = {
  neutral: 'border-pos-border bg-pos-panel text-pos-muted',
  success: 'border-pos-success/35 bg-pos-success/10 text-pos-success',
  warning: 'border-pos-warning/35 bg-pos-warning/10 text-pos-warning',
  danger: 'border-pos-danger/35 bg-pos-danger/10 text-pos-danger',
  accent: 'border-pos-accent/35 bg-pos-accent/10 text-pos-accent',
};

export function Badge({ tone = 'neutral', className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold',
        toneClasses[tone],
        className,
      )}
      {...props}
    />
  );
}
