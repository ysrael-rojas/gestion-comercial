import * as React from 'react';
import { cn } from '../utils';

export type LabelProps = React.LabelHTMLAttributes<HTMLLabelElement>;

export const Label = React.forwardRef<HTMLLabelElement, LabelProps>(
  ({ className, ...props }, ref) => {
    return (
      // biome-ignore lint/a11y/noLabelWithoutControl: reusable Label primitive receives htmlFor from consumers
      <label
        ref={ref}
        className={cn('block text-sm font-semibold text-slate-900', className)}
        {...props}
      />
    );
  },
);
Label.displayName = 'Label';
