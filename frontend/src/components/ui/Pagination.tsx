'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface PageMeta {
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
}

export const PAGE_SIZES = [10, 25, 50, 100];

/**
 * Build a compact page list with ellipses, e.g. 1 … 4 5 6 … 20.
 * Keeps the control usable when a school has thousands of records.
 */
function pageWindow(current: number, total: number): (number | '…')[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }

  const pages: (number | '…')[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);

  if (start > 2) pages.push('…');
  for (let i = start; i <= end; i += 1) pages.push(i);
  if (end < total - 1) pages.push('…');
  pages.push(total);

  return pages;
}

export function Pagination({
  meta,
  onPageChange,
  onPageSizeChange,
  className,
}: {
  meta: PageMeta;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  className?: string;
}) {
  if (!meta || meta.total === 0) return null;

  const first = (meta.page - 1) * meta.page_size + 1;
  const last = Math.min(meta.page * meta.page_size, meta.total);

  return (
    <div
      className={cn(
        'flex flex-col gap-3 border-t border-ink-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between',
        className
      )}
    >
      <div className="flex items-center gap-4">
        <p className="text-sm text-ink-500">
          Showing <span className="font-medium text-ink-800">{first}</span>–
          <span className="font-medium text-ink-800">{last}</span> of{' '}
          <span className="font-medium text-ink-800">{meta.total}</span>
        </p>

        {onPageSizeChange && (
          <label className="hidden items-center gap-2 text-sm text-ink-500 sm:flex">
            Rows
            <select
              value={meta.page_size}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="rounded-lg border border-ink-300 bg-white px-2 py-1 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
            >
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <nav className="flex items-center gap-1" aria-label="Pagination">
        <button
          type="button"
          onClick={() => onPageChange(meta.page - 1)}
          disabled={!meta.has_prev}
          className="btn-icon disabled:opacity-40 disabled:pointer-events-none"
          aria-label="Previous page"
        >
          <ChevronLeft size={18} />
        </button>

        {pageWindow(meta.page, meta.total_pages).map((item, index) =>
          item === '…' ? (
            <span key={`gap-${index}`} className="px-2 text-sm text-ink-400" aria-hidden>
              …
            </span>
          ) : (
            <button
              key={item}
              type="button"
              onClick={() => onPageChange(item)}
              aria-current={item === meta.page ? 'page' : undefined}
              className={cn(
                'h-9 min-w-[2.25rem] rounded-lg px-2 text-sm font-medium transition',
                item === meta.page
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'text-ink-600 hover:bg-ink-100'
              )}
            >
              {item}
            </button>
          )
        )}

        <button
          type="button"
          onClick={() => onPageChange(meta.page + 1)}
          disabled={!meta.has_next}
          className="btn-icon disabled:opacity-40 disabled:pointer-events-none"
          aria-label="Next page"
        >
          <ChevronRight size={18} />
        </button>
      </nav>
    </div>
  );
}
