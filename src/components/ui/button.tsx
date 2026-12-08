import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default:
          'bg-gradient-to-r from-[#8D6108] via-[#9E6E0B] to-[#7D5506] text-white shadow-sm shadow-amber-900/15 hover:brightness-105',
        destructive: 'bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90',
        outline:
          'border border-[#E5D9BB] bg-white shadow-sm hover:bg-[#FFFBF0] hover:text-slate-900',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-[#EFE7D1]',
        ghost: 'hover:bg-[#FBF6E6] hover:text-slate-900',
        link: 'text-[#7C5306] underline-offset-4 hover:underline',
        emerald: 'bg-emerald-700 text-white shadow-sm hover:bg-emerald-800',
      },
      size: {
        default: 'min-h-[44px] sm:min-h-0 h-11 sm:h-9 px-4 py-2',
        sm: 'min-h-[40px] sm:min-h-0 h-10 sm:h-8 rounded-md px-3 text-xs',
        lg: 'h-11 rounded-lg px-6 text-base',
        icon: 'h-11 w-11 sm:h-9 sm:w-9',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
  },
);
Button.displayName = 'Button';

export { Button, buttonVariants };
