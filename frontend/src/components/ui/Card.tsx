import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/cn';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** Adds hover lift; use for cards that navigate somewhere. */
  interactive?: boolean;
  /** Removes the default inner padding when you need a flush table. */
  flush?: boolean;
}

export function Card({ interactive, flush, className, children, ...props }: CardProps) {
  return (
    <div
      className={cn(interactive ? 'card-interactive' : 'card', !flush && 'card-body', className)}
      {...props}
    >
      {children}
    </div>
  );
}

interface CardHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
}

export function CardHeader({ title, description, action, icon, className }: CardHeaderProps) {
  return (
    <div className={cn('card-header', className)}>
      <div className="flex items-start gap-3 min-w-0">
        {icon && <div className="shrink-0 mt-0.5">{icon}</div>}
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink-900 truncate">{title}</h3>
          {description && <p className="text-sm text-ink-500 mt-0.5">{description}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function CardBody({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('card-body', className)} {...props}>
      {children}
    </div>
  );
}

export function CardFooter({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex items-center justify-end gap-3 px-5 sm:px-6 py-4 border-t border-ink-200/70 bg-ink-50/50 rounded-b-2xl',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}
