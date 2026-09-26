import type { ReactNode } from 'react';
import { TrendingUp, TrendingDown } from 'lucide-react';
import { cn } from '@/lib/cn';

type Tone = 'brand' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const ICON_TONES: Record<Tone, string> = {
  brand: 'bg-brand-50 text-brand-600',
  success: 'bg-success-50 text-success-600',
  warning: 'bg-warning-50 text-warning-600',
  danger: 'bg-danger-50 text-danger-600',
  info: 'bg-info-50 text-info-600',
  neutral: 'bg-ink-100 text-ink-600',
};

/**
 * Headline metric tile used on every dashboard.
 * Keeps number formatting and trend styling consistent across roles.
 */
export function StatCard({
  label,
  value,
  icon,
  tone = 'brand',
  hint,
  trend,
  className,
}: {
  label: string;
  value: ReactNode;
  icon?: ReactNode;
  tone?: Tone;
  hint?: string;
  /** Percentage change versus the previous period. */
  trend?: number | null;
  className?: string;
}) {
  const hasTrend = typeof trend === 'number' && Number.isFinite(trend);
  const positive = hasTrend && (trend as number) >= 0;

  return (
    <div className={cn('card card-body', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-ink-500">{label}</p>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-ink-900">{value}</p>
        </div>
        {icon && (
          <span
            className={cn(
              'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl',
              ICON_TONES[tone]
            )}
          >
            {icon}
          </span>
        )}
      </div>

      {(hasTrend || hint) && (
        <div className="mt-3 flex items-center gap-2 text-xs">
          {hasTrend && (
            <span
              className={cn(
                'inline-flex items-center gap-1 font-semibold',
                positive ? 'text-success-600' : 'text-danger-600'
              )}
            >
              {positive ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
              {Math.abs(trend as number).toFixed(1)}%
            </span>
          )}
          {hint && <span className="text-ink-500">{hint}</span>}
        </div>
      )}
    </div>
  );
}
