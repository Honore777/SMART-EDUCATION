'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X, Users, AlertCircle, Loader2 } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDebounce } from '@/hooks/useDebounce';
import { Avatar } from '@/components/ui/Avatar';
import type { StudentSuggestion } from '@/lib/types';

interface StudentSearchProps {
  value?: StudentSuggestion | null;
  onSelect: (student: StudentSuggestion | null) => void;
  /** Restrict results to one class, e.g. on the attendance register. */
  classroomId?: number;
  academicYear?: string;
  label?: string;
  placeholder?: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  className?: string;
}

/**
 * The single way a student is chosen anywhere in the product.
 *
 * Finance, library, discipline, and marks all use this instead of free-text
 * name fields, which is what guarantees one canonical spelling per child. Each
 * result shows the photo, admission number, class, and academic year so the
 * operator can confirm the right child before committing money or a sanction.
 */
export function StudentSearch({
  value,
  onSelect,
  classroomId,
  academicYear,
  label = 'Student',
  placeholder = 'Search by name or admission number…',
  hint,
  error,
  required,
  autoFocus,
  disabled,
  className,
}: StudentSearchProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<StudentSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const [searchError, setSearchError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const debouncedQuery = useDebounce(query, 250);

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    params.set('q', debouncedQuery.trim());
    params.set('limit', '10');
    if (classroomId) params.set('classroom_id', String(classroomId));
    if (academicYear) params.set('academic_year', academicYear);
    return params.toString();
  }, [debouncedQuery, classroomId, academicYear]);

  // Fetch suggestions. An empty query still returns the first students so the
  // dropdown is useful before anyone types.
  useEffect(() => {
    if (!open || disabled) return;

    let cancelled = false;
    setLoading(true);
    setSearchError(null);

    api<StudentSuggestion[]>(`/students/search?${queryString}`)
      .then((data) => {
        if (cancelled) return;
        setResults(data);
        setHighlighted(0);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setResults([]);
        setSearchError(err.message || 'Could not load students');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [queryString, open, disabled]);

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const choose = (student: StudentSuggestion) => {
    onSelect(student);
    setQuery('');
    setOpen(false);
  };

  const clear = () => {
    onSelect(null);
    setQuery('');
    setOpen(false);
    inputRef.current?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && ['ArrowDown', 'Enter'].includes(event.key)) {
      setOpen(true);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlighted((i) => Math.min(i + 1, results.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlighted((i) => Math.max(i - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const chosen = results[highlighted];
      if (chosen) choose(chosen);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className={className} ref={containerRef}>
      {label && (
        <label className="label">
          {label}
          {required && <span className="text-danger-500 ml-0.5">*</span>}
        </label>
      )}

      {/* Selected student card */}
      {value ? (
        <div className="flex items-center gap-3 rounded-xl border border-brand-200 bg-brand-50/60 p-3">
          <Avatar name={value.full_name} src={value.photo_url} size="md" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-ink-900">{value.full_name}</p>
            <p className="mt-0.5 truncate text-xs text-ink-500">
              {value.unique_key}
              {value.classroom_name && ` · ${value.classroom_name}`}
              {value.academic_year && ` · ${value.academic_year}`}
            </p>
          </div>
          {!disabled && (
            <button
              type="button"
              onClick={clear}
              className="btn-icon shrink-0"
              aria-label="Clear selected student"
            >
              <X size={16} />
            </button>
          )}
        </div>
      ) : (
        <div className="relative">
          <Search
            size={16}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
            aria-hidden
          />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            autoComplete="off"
            autoFocus={autoFocus}
            disabled={disabled}
            value={query}
            placeholder={placeholder}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKeyDown}
            className={cn('input pl-10', error && 'input-error')}
          />
          {loading && (
            <Loader2
              size={16}
              className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-brand-500"
              aria-hidden
            />
          )}

          {/* Suggestions */}
          {open && (
            <div className="absolute z-40 mt-2 w-full overflow-hidden rounded-xl border border-ink-200 bg-white shadow-popover animate-slide-down">
              {searchError ? (
                <div className="flex items-center gap-2 p-4 text-sm text-danger-600">
                  <AlertCircle size={16} />
                  {searchError}
                </div>
              ) : results.length === 0 ? (
                <div className="p-4 text-center text-sm text-ink-500">
                  {loading ? 'Searching…' : 'No student matches that search.'}
                  {!loading && (
                    <p className="mt-1 text-xs text-ink-400">
                      Students must be registered by the school office first.
                    </p>
                  )}
                </div>
              ) : (
                <ul role="listbox" className="max-h-80 overflow-y-auto py-1">
                  {results.map((student, index) => (
                    <li key={student.id}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={index === highlighted}
                        onMouseEnter={() => setHighlighted(index)}
                        onClick={() => choose(student)}
                        className={cn(
                          'flex w-full items-center gap-3 px-3 py-2.5 text-left transition',
                          index === highlighted ? 'bg-brand-50' : 'hover:bg-ink-50'
                        )}
                      >
                        <Avatar name={student.full_name} src={student.photo_url} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-ink-900">
                            {student.full_name}
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-ink-500">
                            {student.unique_key}
                            {student.classroom_name && ` · ${student.classroom_name}`}
                            {student.academic_year && ` · ${student.academic_year}`}
                          </span>
                        </span>
                        <span
                          className={cn(
                            'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium',
                            student.guardian_count > 0
                              ? 'bg-success-50 text-success-700'
                              : 'bg-warning-50 text-warning-700'
                          )}
                          title={
                            student.guardian_count > 0
                              ? `${student.guardian_count} registered guardian(s)`
                              : 'No guardian has registered yet'
                          }
                        >
                          <Users size={11} />
                          {student.guardian_count}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {error ? <p className="error-text">{error}</p> : hint && <p className="hint">{hint}</p>}
    </div>
  );
}
