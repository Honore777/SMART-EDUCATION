'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollText, Search, Filter, RotateCcw } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api } from '@/lib/api';
import { useDebounce } from '@/hooks/useDebounce';
import {
  Button,
  Card,
  Input,
  Select,
  DataTable,
  Badge,
  Avatar,
  useToast,
} from '@/components/ui';
import type { Column, PageMeta } from '@/components/ui';
import type { AuditLogEntry, Paginated } from '@/lib/types';
import { roleLabel } from '@/lib/navigation';
import { formatDateTime as formatTimestamp } from '@/lib/dates';

/** Colour the verb so destructive actions stand out when scanning. */
function actionTone(action: string): 'success' | 'warning' | 'danger' | 'brand' | 'neutral' {
  if (action.includes('delete') || action.includes('revoke') || action.includes('remove')) {
    return 'danger';
  }
  if (action.includes('create') || action.includes('register')) return 'success';
  if (action.includes('update') || action.includes('promotion')) return 'warning';
  if (action.includes('issue') || action.includes('activate')) return 'brand';
  return 'neutral';
}

/**
 * Read-only audit trail.
 *
 * Answers "who did this, and when?" for every write in the system. Entries can
 * never be edited or deleted through the API.
 */
export default function AuditPage() {
  const toast = useToast();

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [action, setAction] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const [actions, setActions] = useState<string[]>([]);
  const [rows, setRows] = useState<AuditLogEntry[]>([]);
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<string[]>('/audit/actions')
      .then(setActions)
      .catch(() => setActions([]));
  }, []);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    params.set('page', String(page));
    params.set('page_size', String(pageSize));
    if (debouncedSearch.trim()) params.set('q', debouncedSearch.trim());
    if (action) params.set('action', action);
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
    return params.toString();
  }, [page, pageSize, debouncedSearch, action, startDate, endDate]);

  const load = useCallback(() => {
    setLoading(true);
    api<Paginated<AuditLogEntry>>(`/audit?${query}`)
      .then((data) => {
        setRows(data.items);
        setMeta({
          page: data.page,
          page_size: data.page_size,
          total: data.total,
          total_pages: data.total_pages,
          has_next: data.has_next,
          has_prev: data.has_prev,
        });
      })
      .catch((err: Error) => toast.error('Could not load the audit trail', err.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, action, startDate, endDate, pageSize]);

  const reset = () => {
    setSearch('');
    setAction('');
    setStartDate('');
    setEndDate('');
  };

  const columns: Column<AuditLogEntry>[] = [
    {
      key: 'when',
      header: 'When',
      className: 'whitespace-nowrap',
      render: (row) => (
        <span className="text-xs text-ink-600">{formatTimestamp(row.created_at)}</span>
      ),
    },
    {
      key: 'who',
      header: 'Who',
      render: (row) => (
        <div className="flex items-center gap-2.5">
          <Avatar name={row.actor_name || row.actor_email || 'System'} size="xs" />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-ink-900">
              {row.actor_name || 'Unknown user'}
            </p>
            <p className="truncate text-xs text-ink-500">
              {row.actor_email || '—'}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      hideOnMobile: true,
      render: (row) => (
        <span className="text-xs text-ink-600">{roleLabel(row.actor_role ?? undefined)}</span>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      render: (row) => (
        <Badge tone={actionTone(row.action)} className="font-mono text-2xs">
          {row.action}
        </Badge>
      ),
    },
    {
      key: 'summary',
      header: 'Details',
      className: 'max-w-md',
      render: (row) => (
        <span className="block truncate text-sm text-ink-600" title={row.summary ?? ''}>
          {row.summary || '—'}
        </span>
      ),
    },
    {
      key: 'ip',
      header: 'IP',
      hideOnMobile: true,
      render: (row) => (
        <span className="font-mono text-2xs text-ink-400">{row.ip_address || '—'}</span>
      ),
    },
  ];

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">Audit trail</h1>
          <p className="page-subtitle">
            Every change is recorded against the account that made it. Entries cannot be
            edited or deleted.
          </p>
        </div>
      </div>

      <Card className="mb-5">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <Input
            label="Search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name, email, or detail"
            leftIcon={<Search size={16} />}
            wrapperClassName="xl:col-span-2"
          />
          <Select
            label="Action"
            value={action}
            onChange={(e) => setAction(e.target.value)}
          >
            <option value="">All actions</option>
            {actions.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </Select>
          <Input
            label="From"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
          <Input
            label="To"
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-ink-100 pt-4">
          <p className="flex items-center gap-1.5 text-sm text-ink-500">
            <Filter size={15} className="text-ink-400" />
            <strong className="text-ink-900">{meta?.total ?? 0}</strong> entries
          </p>
          <Button
            variant="ghost"
            size="sm"
            onClick={reset}
            icon={<RotateCcw size={14} />}
          >
            Reset filters
          </Button>
        </div>
      </Card>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        loading={loading}
        meta={meta}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyIcon={<ScrollText size={26} />}
        emptyTitle="No activity recorded yet"
        emptyDescription="Actions taken by staff will appear here as soon as they happen."
      />
    </DashboardLayout>
  );
}
