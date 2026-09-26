'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { EmptyState, TableSkeleton } from './Feedback';
import { Pagination } from './Pagination';
import type { PageMeta } from './Pagination';

export interface Column<T> {
  /** Stable key, also used as the React key for the cell. */
  key: string;
  header: ReactNode;
  /** Cell renderer. Receives the row and its index. */
  render: (row: T, index: number) => ReactNode;
  /** Tailwind classes applied to both the header and body cell. */
  className?: string;
  /** Hide on small screens to keep phones readable. */
  hideOnMobile?: boolean;
  align?: 'left' | 'center' | 'right';
}

const ALIGN: Record<NonNullable<Column<unknown>['align']>, string> = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
};

interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string | number;
  loading?: boolean;
  /** Pagination metadata returned by the API; omit for un-paginated tables. */
  meta?: PageMeta | null;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  onRowClick?: (row: T) => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyIcon?: ReactNode;
  emptyAction?: ReactNode;
  className?: string;
}

/**
 * The one table used across every module.
 *
 * Handles loading skeletons, empty states, horizontal scroll on phones, and
 * server-side pagination so no screen has to reinvent them.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading,
  meta,
  onPageChange,
  onPageSizeChange,
  onRowClick,
  emptyTitle = 'Nothing here yet',
  emptyDescription,
  emptyIcon,
  emptyAction,
  className,
}: DataTableProps<T>) {
  if (loading) {
    return (
      <div className={cn('table-wrap', className)}>
        <TableSkeleton rows={6} cols={Math.min(columns.length, 6)} />
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className={cn('table-wrap', className)}>
        <EmptyState
          icon={emptyIcon}
          title={emptyTitle}
          description={emptyDescription}
          action={emptyAction}
        />
      </div>
    );
  }

  return (
    <div className={cn('table-wrap', className)}>
      <table className="table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={cn(
                  ALIGN[column.align ?? 'left'],
                  column.hideOnMobile && 'hidden md:table-cell',
                  column.className
                )}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={rowKey(row, index)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={cn(onRowClick && 'cursor-pointer')}
            >
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={cn(
                    ALIGN[column.align ?? 'left'],
                    column.hideOnMobile && 'hidden md:table-cell',
                    column.className
                  )}
                >
                  {column.render(row, index)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      {meta && onPageChange && (
        <Pagination
          meta={meta}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
        />
      )}
    </div>
  );
}
