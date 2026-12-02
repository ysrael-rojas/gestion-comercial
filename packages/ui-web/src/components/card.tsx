import type * as React from 'react';
import { cn } from '../utils';

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('rounded-xl border border-slate-300 bg-white p-6 shadow-sm', className)}
      {...props}
    />
  );
}

export interface AlertProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: 'error' | 'info' | 'success';
}

export function Alert({ className, tone = 'info', ...props }: AlertProps) {
  const toneClasses = {
    error: 'border-red-700 bg-red-50 text-red-900',
    info: 'border-slate-400 bg-slate-50 text-slate-900',
    success: 'border-emerald-700 bg-emerald-50 text-emerald-950',
  }[tone];

  return (
    <div
      role="alert"
      className={cn('rounded-lg border px-4 py-3 text-sm font-medium', toneClasses, className)}
      {...props}
    />
  );
}
