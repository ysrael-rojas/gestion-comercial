import * as React from 'react';
import { cn } from '../utils';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', type = 'button', ...props }, ref) => {
    const variantClasses = {
      primary:
        'bg-slate-900 text-white hover:bg-slate-800 border border-slate-900 disabled:bg-slate-300 disabled:border-slate-300 disabled:text-slate-600',
      secondary:
        'bg-slate-100 text-slate-900 hover:bg-slate-200 border border-slate-300 disabled:opacity-60',
      outline:
        'bg-white text-slate-900 hover:bg-slate-50 border border-slate-400 disabled:opacity-60',
      ghost: 'bg-transparent text-slate-900 hover:bg-slate-100 border border-transparent',
    }[variant];

    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          'inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-base font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700',
          variantClasses,
          className,
        )}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';
