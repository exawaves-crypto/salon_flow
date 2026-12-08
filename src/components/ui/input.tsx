import * as React from 'react';
import { cn } from '@/lib/utils';

const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, onWheel, ...props }, ref) => {
    const handleWheel: React.WheelEventHandler<HTMLInputElement> | undefined =
      type === 'number'
        ? (e) => {
            // Prevent accidental mouse-wheel / trackpad increments while scrolling the page
            e.currentTarget.blur();
            onWheel?.(e);
          }
        : onWheel;

    return (
      <input
        type={type}
        onWheel={handleWheel}
        className={cn(
          'flex h-11 sm:h-9 w-full rounded-lg border border-input bg-white px-3 py-1 text-base sm:text-sm shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:border-primary disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
        ref={ref}
        {...props}
      />
    );
  },
);
Input.displayName = 'Input';

export { Input };
