'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarRange, Plus, CheckCircle2, Pencil } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api } from '@/lib/api';
import {
  Button,
  Card,
  Input,
  Modal,
  DataTable,
  Badge,
  Alert,
  useToast,
} from '@/components/ui';
import type { Column } from '@/components/ui';
import type { AcademicYear } from '@/lib/types';

/**
 * Academic year setup.
 *
 * Exactly one year is active at a time. Attendance, marks, fees, and rosters
 * all default to it, which is what keeps the whole school in step.
 */
export default function AcademicYearsPage() {
  const toast = useToast();

  const [years, setYears] = useState<AcademicYear[]>([]);
  const [loading, setLoading] = useState(true);

  const [open, setOpen] = useState(false);
  const [year, setYear] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [makeActive, setMakeActive] = useState(false);

  const [editTarget, setEditTarget] = useState<AcademicYear | null>(null);
  const [editYear, setEditYear] = useState('');
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    api<AcademicYear[]>('/academic/years')
      .then(setYears)
      .catch((err: Error) => toast.error('Could not load academic years', err.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError('');

    try {
      await api('/academic/years', {
        method: 'POST',
        body: JSON.stringify({
          year: year.trim(),
          start_date: startDate || null,
          end_date: endDate || null,
          is_active: makeActive,
        }),
      });
      toast.success('Academic year created');
      setOpen(false);
      setYear('');
      setStartDate('');
      setEndDate('');
      setMakeActive(false);
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const activate = async (row: AcademicYear) => {
    try {
      await api(`/academic/years/${row.id}/activate`, { method: 'POST' });
      toast.success(`${row.year} is now the active year`);
      load();
    } catch (err) {
      toast.error('Could not activate that year', (err as Error).message);
    }
  };

  const openEdit = (row: AcademicYear) => {
    setEditTarget(row);
    setEditYear(row.year);
    setEditStart(row.start_date ?? '');
    setEditEnd(row.end_date ?? '');
    setError('');
  };

  const saveEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editTarget) return;
    setSaving(true);
    setError('');
    try {
      await api(`/academic/years/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          year: editYear.trim(),
          start_date: editStart || null,
          end_date: editEnd || null,
        }),
      });
      toast.success('Academic year updated');
      setEditTarget(null);
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const columns: Column<AcademicYear>[] = [
    {
      key: 'year',
      header: 'Academic year',
      render: (row) => (
        <span className="font-semibold text-ink-900">{row.year}</span>
      ),
    },
    {
      key: 'start',
      header: 'Starts',
      hideOnMobile: true,
      render: (row) =>
        row.start_date ? new Date(row.start_date).toLocaleDateString() : '—',
    },
    {
      key: 'end',
      header: 'Ends',
      hideOnMobile: true,
      render: (row) => (row.end_date ? new Date(row.end_date).toLocaleDateString() : '—'),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) =>
        row.is_active ? (
          <Badge tone="success" dot>
            Active
          </Badge>
        ) : (
          <Badge tone="neutral">Closed</Badge>
        ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (row) => (
        <div className="flex items-center justify-end gap-1">
          {row.is_active ? (
            <span className="inline-flex items-center gap-1 text-xs text-success-600">
              <CheckCircle2 size={14} />
              In use
            </span>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => activate(row)}>
              Make active
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            icon={<Pencil size={14} />}
            onClick={() => openEdit(row)}
          >
            Edit
          </Button>
        </div>
      ),
    },
  ];

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">Academic years</h1>
          <p className="page-subtitle">
            One year is active at a time. Every module records against it by default.
          </p>
        </div>
        <Button onClick={() => setOpen(true)} icon={<Plus size={16} />}>
          New academic year
        </Button>
      </div>

      <DataTable
        columns={columns}
        rows={years}
        rowKey={(row) => row.id}
        loading={loading}
        emptyIcon={<CalendarRange size={26} />}
        emptyTitle="No academic year defined"
        emptyDescription="Create the current school year before registering students or classes."
        emptyAction={
          <Button onClick={() => setOpen(true)} icon={<Plus size={16} />}>
            New academic year
          </Button>
        }
      />

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="New academic year"
        description="Use the format your school prints on reports, e.g. 2026-2027."
      >
        <form onSubmit={create} className="space-y-5">
          {error && <Alert tone="danger">{error}</Alert>}

          <Input
            label="Year label"
            value={year}
            onChange={(e) => setYear(e.target.value)}
            placeholder="2026-2027"
            autoFocus
            required
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Start date"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
            <Input
              label="End date"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>

          <label className="flex items-start gap-2.5 rounded-xl bg-ink-50 p-3">
            <input
              type="checkbox"
              className="checkbox mt-0.5"
              checked={makeActive}
              onChange={(e) => setMakeActive(e.target.checked)}
            />
            <span className="text-sm text-ink-600">
              Make this the active year immediately.
              <span className="mt-0.5 block text-xs text-ink-500">
                The current active year will be closed.
              </span>
            </span>
          </label>

          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Create year
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit year */}
      <Modal
        open={editTarget !== null}
        onClose={() => setEditTarget(null)}
        title={editTarget ? `Edit ${editTarget.year}` : 'Edit academic year'}
        description="Rename the year or correct its dates. Use 'Make active' in the table to switch years."
      >
        <form onSubmit={saveEdit} className="space-y-5">
          {error && <Alert tone="danger">{error}</Alert>}

          <Input
            label="Year label"
            value={editYear}
            onChange={(e) => setEditYear(e.target.value)}
            placeholder="2026-2027"
            autoFocus
            required
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Start date"
              type="date"
              value={editStart}
              onChange={(e) => setEditStart(e.target.value)}
            />
            <Input
              label="End date"
              type="date"
              value={editEnd}
              onChange={(e) => setEditEnd(e.target.value)}
            />
          </div>

          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save changes
            </Button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
