'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Receipt, Filter, RotateCcw, BookText, Wallet, Pencil } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { StudentSearch } from '@/components/StudentSearch';
import { CashbookModal } from '@/components/CashbookModal';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/dates';
import {
  Button,
  Card,
  Input,
  Select,
  Textarea,
  Modal,
  Alert,
  DataTable,
  Badge,
  Avatar,
  StatCard,
  useToast,
} from '@/components/ui';
import type { Column, PageMeta } from '@/components/ui';
import type { Paginated, StudentSuggestion } from '@/lib/types';

interface PaymentRow {
  id: number;
  student_id: number;
  student_name: string;
  student_photo_url?: string | null;
  admission_number?: string | null;
  classroom_id?: number | null;
  classroom_name?: string | null;
  fee_structure_id: number;
  fee_type?: string | null;
  term: string;
  academic_year: string;
  amount: string;
  payment_date: string;
  method: string;
  balance_after: string;
  note?: string | null;
  reference?: string | null;
  received_by?: string | null;
  student_outstanding?: string | null;
}

const money = (value: string | number) =>
  Number(value).toLocaleString(undefined, { maximumFractionDigits: 0 });

const fmtDate = formatDate;

/**
 * The finance desk's payment register.
 *
 * Every payment ever recorded, filterable by student, class, year, term, fee
 * type, method, and date range — with a per-student cashbook one click away.
 */
export default function PaymentsPage() {
  const toast = useToast();

  const [rows, setRows] = useState<PaymentRow[]>([]);
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [loading, setLoading] = useState(true);

  const [classrooms, setClassrooms] = useState<any[]>([]);
  const [years, setYears] = useState<any[]>([]);
  const [fees, setFees] = useState<any[]>([]);

  const [student, setStudent] = useState<StudentSuggestion | null>(null);
  const [classroomId, setClassroomId] = useState('');
  const [academicYear, setAcademicYear] = useState('');
  const [term, setTerm] = useState('');
  const [feeType, setFeeType] = useState('');
  const [method, setMethod] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const [cashbookFor, setCashbookFor] = useState<number | null>(null);
  const [editing, setEditing] = useState<PaymentRow | null>(null);
  const [editForm, setEditForm] = useState({
    amount: '',
    payment_date: '',
    method: 'cash',
    reference: '',
    note: '',
  });
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState('');

  const openEdit = (row: PaymentRow) => {
    setEditing(row);
    setEditError('');
    setEditForm({
      amount: String(row.amount),
      payment_date: row.payment_date,
      method: row.method,
      reference: row.reference ?? '',
      note: row.note ?? '',
    });
  };

  const saveEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    setSaving(true);
    setEditError('');
    try {
      await api(`/finance/payments/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          amount: parseFloat(editForm.amount),
          payment_date: editForm.payment_date,
          method: editForm.method,
          reference: editForm.reference.trim() || null,
          note: editForm.note.trim() || null,
        }),
      });
      toast.success('Payment corrected', 'The change is recorded in the audit trail.');
      setEditing(null);
      load();
    } catch (err) {
      setEditError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    api<any[]>('/academic/classrooms').then(setClassrooms).catch(() => undefined);
    api<any[]>('/academic/years').then(setYears).catch(() => undefined);
    api<any[]>('/finance/fees').then(setFees).catch(() => undefined);
  }, []);

  // Fee types are free text on the fee structure — offer what exists.
  const feeTypes = useMemo(
    () => Array.from(new Set(fees.map((f) => f.description).filter(Boolean))) as string[],
    [fees]
  );
  const terms = useMemo(
    () => Array.from(new Set(fees.map((f) => f.term).filter(Boolean))) as string[],
    [fees]
  );

  const query = useMemo(() => {
    const params = new URLSearchParams();
    params.set('page', String(page));
    params.set('page_size', String(pageSize));
    if (student) params.set('student_id', String(student.id));
    if (classroomId) params.set('classroom_id', classroomId);
    if (academicYear) params.set('academic_year', academicYear);
    if (term) params.set('term', term);
    if (method) params.set('method', method);
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
    // Fee type is a label, so resolve it to the matching structures.
    if (feeType) {
      const match = fees.find((f) => f.description === feeType);
      if (match) params.set('fee_structure_id', String(match.id));
    }
    return params.toString();
  }, [page, pageSize, student, classroomId, academicYear, term, method, startDate, endDate, feeType, fees]);

  const load = useCallback(() => {
    setLoading(true);
    api<Paginated<PaymentRow>>(`/finance/payments?${query}`)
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
      .catch((err: Error) => toast.error('Could not load payments', err.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [student, classroomId, academicYear, term, feeType, method, startDate, endDate, pageSize]);

  const collected = useMemo(
    () => rows.reduce((sum, r) => sum + Number(r.amount), 0),
    [rows]
  );

  const resetFilters = () => {
    setStudent(null);
    setClassroomId('');
    setAcademicYear('');
    setTerm('');
    setFeeType('');
    setMethod('');
    setStartDate('');
    setEndDate('');
  };

  const columns: Column<PaymentRow>[] = [
    {
      key: 'date',
      header: 'Date',
      className: 'whitespace-nowrap',
      render: (row) => <span className="text-sm text-ink-600">{fmtDate(row.payment_date)}</span>,
    },
    {
      key: 'student',
      header: 'Student',
      render: (row) => (
        <span className="flex items-center gap-2.5">
          <Avatar name={row.student_name} src={row.student_photo_url} size="xs" />
          <span className="min-w-0">
            <span className="block truncate font-medium text-ink-900">{row.student_name}</span>
            <span className="block truncate text-2xs text-ink-500">
              {row.admission_number}
              {row.classroom_name ? ` · ${row.classroom_name}` : ''}
            </span>
          </span>
        </span>
      ),
    },
    {
      key: 'fee',
      header: 'Fee',
      render: (row) => (
        <span className="text-sm text-ink-700">
          {row.fee_type ?? 'Fee'}
          <span className="block text-2xs text-ink-500">
            {row.term} · {row.academic_year}
          </span>
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (row) => (
        <span className="font-semibold text-ink-900">{money(row.amount)}</span>
      ),
    },
    {
      key: 'standing',
      header: 'Overall standing',
      align: 'right',
      render: (row) => {
        // Lifetime position across every year, term, and fee type — so the desk
        // knows whether to chase before opening the cashbook.
        if (row.student_outstanding === null || row.student_outstanding === undefined) {
          return <span className="text-sm text-ink-400">—</span>;
        }
        const value = Number(row.student_outstanding);
        if (value > 0) return <Badge tone="danger">Owes {money(value)}</Badge>;
        if (value < 0) return <Badge tone="info">Credit {money(-value)}</Badge>;
        return <Badge tone="success">Cleared</Badge>;
      },
    },
    {
      key: 'method',
      header: 'Method',
      hideOnMobile: true,
      render: (row) => (
        <span>
          <Badge tone="neutral" className="capitalize">{row.method}</Badge>
          {row.reference && (
            <span className="mt-0.5 block text-2xs text-ink-500">ref {row.reference}</span>
          )}
        </span>
      ),
    },
    {
      key: 'received',
      header: 'Received by',
      hideOnMobile: true,
      render: (row) => (
        <span>
          <span className="block text-sm text-ink-600">{row.received_by ?? '—'}</span>
          {row.note && (
            <span className="block text-2xs italic text-ink-500" title={row.note}>
              {row.note}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (row) => (
        <span className="inline-flex gap-1">
          <Button
            size="sm"
            variant="ghost"
            icon={<Pencil size={14} />}
            onClick={() => openEdit(row)}
          >
            Correct
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<BookText size={14} />}
            onClick={() => setCashbookFor(row.student_id)}
          >
            Cashbook
          </Button>
        </span>
      ),
    },
  ];

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">Payment register</h1>
          <p className="page-subtitle">
            Every payment recorded, searchable by student and filterable by class, year,
            term, fee type, and date.
          </p>
        </div>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard label="Payments (all filters)" value={meta?.total ?? 0} icon={<Receipt size={20} />} tone="brand" />
        <StatCard label="Collected on this page" value={money(collected)} icon={<Wallet size={20} />} tone="success" />
        <StatCard
          label="Showing"
          value={`${rows.length} of ${meta?.total ?? 0}`}
          icon={<Filter size={20} />}
          tone="neutral"
          hint={meta ? `Page ${meta.page} of ${meta.total_pages}` : undefined}
        />
      </div>

      <Card className="mb-5">
        <div className="grid gap-4 lg:grid-cols-2">
          <StudentSearch
            value={student}
            onSelect={setStudent}
            label="Student"
            placeholder="Search by name or admission number…"
            hint="Photo, class, and year confirm the right child."
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="From" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            <Input label="To" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <Select label="Class" value={classroomId} onChange={(e) => setClassroomId(e.target.value)}>
            <option value="">All classes</option>
            {classrooms.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
          <Select label="Academic year" value={academicYear} onChange={(e) => setAcademicYear(e.target.value)}>
            <option value="">All years</option>
            {years.map((y) => (
              <option key={y.id ?? y.academic_year} value={y.academic_year}>
                {y.academic_year}
              </option>
            ))}
          </Select>
          <Select label="Term" value={term} onChange={(e) => setTerm(e.target.value)}>
            <option value="">All terms</option>
            {terms.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </Select>
          <Select label="Fee type" value={feeType} onChange={(e) => setFeeType(e.target.value)}>
            <option value="">All fee types</option>
            {feeTypes.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </Select>
          <Select label="Method" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="">All methods</option>
            <option value="cash">Cash</option>
            <option value="bank">Bank</option>
            <option value="mobile">Mobile Money</option>
          </Select>
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-ink-100 pt-4">
          <p className="flex items-center gap-1.5 text-sm text-ink-500">
            <Filter size={15} className="text-ink-400" />
            <strong className="text-ink-900">{meta?.total ?? 0}</strong> payments match
          </p>
          <Button variant="ghost" size="sm" icon={<RotateCcw size={14} />} onClick={resetFilters}>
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
        emptyIcon={<Receipt size={26} />}
        emptyTitle="No payments match these filters"
        emptyDescription="Widen the date range or clear a filter to see more."
      />

      <CashbookModal studentId={cashbookFor} onClose={() => setCashbookFor(null)} />

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title="Correct a payment"
        description={
          editing
            ? `${editing.student_name} — ${editing.fee_type ?? 'Fee'} · ${editing.term} ${editing.academic_year}`
            : undefined
        }
      >
        <form onSubmit={saveEdit} className="space-y-5">
          {editError && <Alert tone="danger">{editError}</Alert>}
          <Alert tone="info">
            Corrections are kept in the audit trail with who changed what.
          </Alert>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Amount"
              type="number"
              step="0.01"
              min={0}
              value={editForm.amount}
              onChange={(e) => setEditForm({ ...editForm, amount: e.target.value })}
              required
            />
            <Input
              label="Payment date"
              type="date"
              value={editForm.payment_date}
              onChange={(e) => setEditForm({ ...editForm, payment_date: e.target.value })}
              required
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="Method"
              value={editForm.method}
              onChange={(e) => setEditForm({ ...editForm, method: e.target.value })}
            >
              <option value="cash">Cash</option>
              <option value="bank">Bank</option>
              <option value="mobile">Mobile Money</option>
            </Select>
            <Input
              label="Reference"
              value={editForm.reference}
              onChange={(e) => setEditForm({ ...editForm, reference: e.target.value })}
              hint="Receipt or transaction number."
            />
          </div>
          <Textarea
            label="Note"
            value={editForm.note}
            onChange={(e) => setEditForm({ ...editForm, note: e.target.value })}
            placeholder="e.g. Paid by uncle; balance promised before end of term."
            hint="Appears on the cashbook and in the Excel export."
          />
          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save correction
            </Button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
