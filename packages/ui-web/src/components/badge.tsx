import type * as React from 'react';
import { cn } from '../utils';

export type BadgeVariant = 'neutral' | 'success' | 'warning' | 'info';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral: 'border-slate-300 bg-slate-100 text-slate-800',
  success: 'border-emerald-700/30 bg-emerald-50 text-emerald-900',
  warning: 'border-amber-700/30 bg-amber-50 text-amber-950',
  info: 'border-blue-700/30 bg-blue-50 text-blue-950',
};

export function Badge({ variant = 'neutral', className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-tight',
        VARIANT_CLASSES[variant],
        className,
      )}
      {...props}
    />
  );
}
