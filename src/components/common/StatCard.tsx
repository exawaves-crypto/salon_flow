import type { LucideIcon } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface StatCardProps {
  title: string;
  value: string;
  subtitle?: string;
  icon: LucideIcon;
  tone?: 'default' | 'emerald' | 'rose' | 'amber' | 'indigo';
  active?: boolean;
  onClick?: () => void;
}

const TONE_MAP = {
  default: 'bg-slate-100 text-slate-700',
  emerald: 'bg-emerald-50 text-emerald-700',
  rose: 'bg-rose-50 text-rose-700',
  amber: 'bg-amber-50 text-amber-700',
  indigo: 'bg-indigo-50 text-indigo-700',
};

export function StatCard({
  title,
  value,
  subtitle,
  icon: Icon,
  tone = 'default',
  active = false,
  onClick,
}: StatCardProps) {
  const handleKeyDown: React.KeyboardEventHandler<HTMLDivElement> | undefined = onClick
    ? (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }
    : undefined;

  return (
    <Card
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-pressed={onClick ? active : undefined}
      onClick={onClick}
      onKeyDown={handleKeyDown}
      className={cn(
        'transition-all hover:shadow-md',
        onClick &&
          'cursor-pointer hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        active && 'ring-2 ring-primary/40 border-primary/50 bg-primary/[0.02]',
      )}
    >
      <CardContent className="p-3.5 sm:p-5">
        <div className="flex items-start justify-between gap-2.5 sm:gap-3">
          <div className="min-w-0 space-y-1">
            <p className="text-[11px] sm:text-xs font-medium uppercase tracking-wide text-slate-600 line-clamp-2">
              {title}
            </p>
            <p className="text-lg sm:text-2xl font-bold tracking-tight text-slate-900 truncate">{value}</p>
            {subtitle && <p className="text-xs text-slate-600 line-clamp-2">{subtitle}</p>}
          </div>
          <div
            aria-hidden="true"
            className={cn(
              'flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-xl',
              TONE_MAP[tone],
            )}
          >
            <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
