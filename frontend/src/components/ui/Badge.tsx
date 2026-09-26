import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

const TONES: Record<Tone, string> = {
  neutral: 'badge-neutral',
  brand: 'badge-brand',
  success: 'badge-success',
  warning: 'badge-warning',
  danger: 'badge-danger',
  info: 'badge-info',
};

export function Badge({
  tone = 'neutral',
  dot,
  icon,
  className,
  children,
}: {
  tone?: Tone;
  dot?: boolean;
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={cn(TONES[tone], className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />}
      {icon}
      {children}
    </span>
  );
}

/** Maps domain statuses to a consistent colour so meaning never shifts. */
const STATUS_TONES: Record<string, Tone> = {
  // Attendance
  present: 'success',
  late: 'warning',
  absent: 'danger',
  excused: 'info',
  // Enrollment
  active: 'success',
  promoted: 'brand',
  repeated: 'warning',
  transferred: 'neutral',
  withdrawn: 'neutral',
  graduated: 'info',
  // Discipline
  low: 'neutral',
  medium: 'warning',
  high: 'danger',
  // Stock
  in_stock: 'success',
  out: 'danger',
  // Library
  borrowed: 'info',
  returned: 'success',
  overdue: 'danger',
  // Finance
  paid: 'success',
  partial: 'warning',
  unpaid: 'danger',
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const key = (status || '').toLowerCase();
  const tone = STATUS_TONES[key] ?? 'neutral';
  const label = key.replace(/_/g, ' ');

  return (
    <Badge tone={tone} dot className={cn('capitalize', className)}>
      {label || 'unknown'}
    </Badge>
  );
}
