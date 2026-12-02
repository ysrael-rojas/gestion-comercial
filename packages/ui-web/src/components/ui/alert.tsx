import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';
import { cn } from '../../utils';

const alertVariants = cva('relative w-full rounded-lg border px-4 py-3 text-sm font-medium', {
  variants: {
    variant: {
      default: 'border-border bg-card text-card-foreground',
      destructive: 'border-red-700/40 bg-red-50 text-red-950',
      info: 'border-blue-700/30 bg-blue-50 text-blue-950',
      error: 'border-red-700/40 bg-red-50 text-red-950',
      success: 'border-emerald-700/40 bg-emerald-50 text-emerald-950',
      warning: 'border-amber-700/40 bg-amber-50 text-amber-950',
    },
  },
  defaultVariants: {
    variant: 'info',
  },
});

export interface AlertProps
  extends React.ComponentProps<'div'>,
    VariantProps<typeof alertVariants> {
  tone?: 'info' | 'error' | 'success' | 'warning';
}

function Alert({ className, variant, tone, ...props }: AlertProps) {
  const resolvedVariant = variant ?? tone ?? 'info';

  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(alertVariants({ variant: resolvedVariant }), className)}
      {...props}
    />
  );
}

function AlertTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-title"
      className={cn('min-h-4 font-semibold tracking-tight', className)}
      {...props}
    />
  );
}

function AlertDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-description"
      className={cn('grid justify-items-start gap-1 text-sm [&_p]:leading-relaxed', className)}
      {...props}
    />
  );
}

export { Alert, AlertDescription, AlertTitle };
