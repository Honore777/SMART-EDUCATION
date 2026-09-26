'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  History,
  BookOpen,
  AlarmClock,
  Users,
  RotateCcw,
  ArrowLeft,
  BookCheck,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { DashboardLayout } from '@/components/DashboardLayout';
import { StudentSearch } from '@/components/StudentSearch';
import { Link } from '@/i18n/routing';
import { api } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/dates';
import {
  Button,
  Card,
  CardHeader,
  CardBody,
  Input,
  Select,
  DataTable,
  Badge,
  Avatar,
  StatCard,
  useToast,
} from '@/components/ui';
import type { Column, PageMeta } from '@/components/ui';
import type { Paginated, StudentSuggestion } from '@/lib/types';

interface LoanRow {
  id: number;
  book_id: number;
  student_id: number;
  borrowed_at: string;
  due_at: string;
  returned_at?: string | null;
  status: string;
  student_name?: string | null;
  student_photo_url?: string | null;
  admission_number?: string | null;
  book_title?: string | null;
  book_author?: string | null;
  classroom_name?: string | null;
  academic_year?: string | null;
  lent_by?: string | null;
  received_by?: string | null;
  note?: string | null;
  days_overdue: number;
}

interface Borrower {
  student_id: number;
  student_name: string;
  photo_url?: string | null;
  admission_number?: string | null;
  classroom_name?: string | null;
  academic_year?: string | null;
  books_out: number;
  overdue: number;
  total_borrowed: number;
  returned: number;
  last_borrowed_at?: string | null;
}

/**
 * The lending log.
 *
 * Answers the questions a paper register used to: who took which book, when it
 * went out, when it came back, which class and year the child was in at the
 * time, and who is still holding something.
 */
export default function LibraryHistoryPage() {
  const t = useTranslations('library');
  const tc = useTranslations('common');
  const toast = useToast();

  const [rows, setRows] = useState<LoanRow[]>([]);
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [loading, setLoading] = useState(true);

  const [borrowers, setBorrowers] = useState<Borrower[]>([]);
  const [borrowersLoading, setBorrowersLoading] = useState(true);

  const [classrooms, setClassrooms] = useState<any[]>([]);
  const [years, setYears] = useState<string[]>([]);
  const [books, setBooks] = useState<any[]>([]);

  const [student, setStudent] = useState<StudentSuggestion | null>(null);
  const [filters, setFilters] = useState({
    book_id: '',
    classroom_id: '',
    academic_year: '',
    status: 'all',
    start_date: '',
    end_date: '',
  });

  useEffect(() => {
    api<any[]>('/academic/classrooms').then(setClassrooms).catch(() => setClassrooms([]));
    api<any[]>('/library/books').then(setBooks).catch(() => setBooks([]));
    api<any[]>('/academic/years')
      .then((ys) => setYears((ys || []).map((y: any) => y.academic_year ?? y.name).filter(Boolean)))
      .catch(() => setYears([]));
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams({
      page: String(page),
      page_size: String(pageSize),
      status: filters.status,
    });
    if (student) params.set('student_id', String(student.id));
    if (filters.book_id) params.set('book_id', filters.book_id);
    if (filters.classroom_id) params.set('classroom_id', filters.classroom_id);
    if (filters.academic_year) params.set('academic_year', filters.academic_year);
    if (filters.start_date) params.set('start_date', filters.start_date);
    if (filters.end_date) params.set('end_date', filters.end_date);

    api<Paginated<LoanRow>>(`/library/loans/history?${params}`)
      .then((d) => {
        setRows(d.items);
        setMeta({
          page: d.page, page_size: d.page_size, total: d.total,
          total_pages: d.total_pages, has_next: d.has_next, has_prev: d.has_prev,
        });
      })
      .catch((err: Error) => toast.error('Could not load the lending log', err.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, filters, student]);

  const loadBorrowers = useCallback(() => {
    setBorrowersLoading(true);
    api<Borrower[]>('/library/borrowers?only_outstanding=true')
      .then(setBorrowers)
      .catch(() => setBorrowers([]))
      .finally(() => setBorrowersLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    loadBorrowers();
  }, [loadBorrowers]);
  useEffect(() => {
    setPage(1);
  }, [filters, student, pageSize]);

  const resetFilters = () => {
    setStudent(null);
    setFilters({
      book_id: '', classroom_id: '', academic_year: '',
      status: 'all', start_date: '', end_date: '',
    });
  };

  const activeFilters =
    Boolean(student) || Object.entries(filters).some(([k, v]) => v && !(k === 'status' && v === 'all'));

  const stillOut = borrowers.reduce((sum, b) => sum + b.books_out, 0);
  const overdueTotal = borrowers.reduce((sum, b) => sum + b.overdue, 0);

  const statusBadge = (row: LoanRow) => {
    if (row.status === 'returned') {
      return row.days_overdue > 0 ? (
        <Badge tone="warning">{t('returned_late', { days: row.days_overdue })}</Badge>
      ) : (
        <Badge tone="success">{t('returned')}</Badge>
      );
    }
    if (row.status === 'overdue') {
      return <Badge tone="danger">{t('overdue_days', { days: row.days_overdue })}</Badge>;
    }
    return <Badge tone="brand">{t('out_on_loan')}</Badge>;
  };

  const columns: Column<LoanRow>[] = [
    {
      key: 'student',
      header: tc('student'),
      render: (row) => (
        <div className="flex items-center gap-2.5">
          <Avatar name={row.student_name ?? '?'} src={row.student_photo_url} size="sm" />
          <div className="min-w-0">
            <span className="block truncate font-medium text-ink-900">
              {row.student_name}
            </span>
            <span className="block truncate text-2xs text-ink-500">
              {row.admission_number}
              {row.classroom_name && ` · ${row.classroom_name}`}
              {row.academic_year && ` · ${row.academic_year}`}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'book',
      header: t('book'),
      render: (row) => (
        <span>
          <span className="block font-medium text-ink-900">{row.book_title}</span>
          {row.book_author && (
            <span className="block text-2xs text-ink-500">{row.book_author}</span>
          )}
        </span>
      ),
    },
    {
      key: 'borrowed',
      header: t('lent_on'),
      className: 'whitespace-nowrap',
      render: (row) => (
        <span className="text-sm text-ink-700">{formatDateTime(row.borrowed_at)}</span>
      ),
    },
    {
      key: 'due',
      header: t('due'),
      className: 'whitespace-nowrap',
      hideOnMobile: true,
      render: (row) => <span className="text-sm text-ink-600">{formatDate(row.due_at)}</span>,
    },
    {
      key: 'returned',
      header: t('returned_on'),
      className: 'whitespace-nowrap',
      render: (row) =>
        row.returned_at ? (
          <span className="text-sm text-ink-700">{formatDateTime(row.returned_at)}</span>
        ) : (
          <span className="text-sm text-ink-400">{t('still_out')}</span>
        ),
    },
    {
      key: 'status',
      header: tc('status'),
      render: statusBadge,
    },
    {
      key: 'staff',
      header: t('handled_by'),
      hideOnMobile: true,
      render: (row) => (
        <span className="text-2xs text-ink-600">
          <span className="block">{t('lent_by')}: {row.lent_by ?? '—'}</span>
          <span className="block">{t('received_by')}: {row.received_by ?? '—'}</span>
        </span>
      ),
    },
    {
      key: 'note',
      header: tc('note'),
      hideOnMobile: true,
      render: (row) => <span className="text-sm text-ink-600">{row.note || '—'}</span>,
    },
  ];

  const borrowerColumns: Column<Borrower>[] = [
    {
      key: 'student',
      header: tc('student'),
      render: (row) => (
        <div className="flex items-center gap-2.5">
          <Avatar name={row.student_name} src={row.photo_url} size="sm" />
          <div className="min-w-0">
            <span className="block truncate font-medium text-ink-900">
              {row.student_name}
            </span>
            <span className="block truncate text-2xs text-ink-500">
              {row.admission_number}
              {row.classroom_name && ` · ${row.classroom_name}`}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'out',
      header: t('books_held'),
      align: 'right',
      render: (row) => (
        <span className="font-semibold text-ink-900">{row.books_out}</span>
      ),
    },
    {
      key: 'overdue',
      header: t('overdue'),
      align: 'right',
      render: (row) =>
        row.overdue > 0 ? (
          <Badge tone="danger">{row.overdue}</Badge>
        ) : (
          <span className="text-sm text-ink-400">—</span>
        ),
    },
    {
      key: 'lifetime',
      header: t('borrowed_returned'),
      align: 'right',
      hideOnMobile: true,
      render: (row) => (
        <span className="text-sm text-ink-600">
          {row.total_borrowed} / {row.returned}
        </span>
      ),
    },
    {
      key: 'last',
      header: t('last_borrowed'),
      hideOnMobile: true,
      render: (row) => (
        <span className="text-sm text-ink-600">
          {row.last_borrowed_at ? formatDate(row.last_borrowed_at) : '—'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (row) => (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setStudent({
              id: row.student_id,
              full_name: row.student_name,
              photo_url: row.photo_url,
            } as StudentSuggestion);
            setFilters((f) => ({ ...f, status: 'all' }));
          }}
        >
          {t('view_log')}
        </Button>
      ),
    },
  ];

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('history_title')}</h1>
          <p className="page-subtitle">
            {t('history_subtitle')}
          </p>
        </div>
        <Link href="/library">
          <Button variant="secondary" icon={<ArrowLeft size={16} />}>
            {t('lending_desk')}
          </Button>
        </Link>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t('log_entries')} value={meta?.total ?? 0} icon={<History size={20} />} tone="brand" />
        <StatCard label={t('books_out')} value={stillOut} icon={<BookOpen size={20} />} tone="warning" />
        <StatCard label={t('overdue')} value={overdueTotal} icon={<AlarmClock size={20} />} tone="danger" />
        <StatCard label={t('students_holding')} value={borrowers.length} icon={<Users size={20} />} tone="neutral" />
      </div>

      <Card flush className="mb-6">
        <CardHeader
          title={tc('filters')}
          description={t('history_subtitle')}
          action={
            activeFilters ? (
              <Button size="sm" variant="ghost" icon={<RotateCcw size={14} />} onClick={resetFilters}>
                {tc('reset')}
              </Button>
            ) : undefined
          }
        />
        <CardBody>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <div className="xl:col-span-2">
              <StudentSearch
                label={tc('student')}
                value={student}
                onSelect={setStudent}
                placeholder="Search by name or admission number…"
              />
            </div>
            <Select
              label={t('book')}
              value={filters.book_id}
              onChange={(e) => setFilters({ ...filters, book_id: e.target.value })}
            >
              <option value="">{tc('all')}</option>
              {books.map((b) => (
                <option key={b.id} value={b.id}>{b.title}</option>
              ))}
            </Select>
            <Select
              label={tc('class')}
              value={filters.classroom_id}
              onChange={(e) => setFilters({ ...filters, classroom_id: e.target.value })}
            >
              <option value="">{tc('all')}</option>
              {classrooms.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
            <Select
              label={tc('academic_year')}
              value={filters.academic_year}
              onChange={(e) => setFilters({ ...filters, academic_year: e.target.value })}
            >
              <option value="">{tc('all')}</option>
              {years.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </Select>
            <Select
              label={tc('status')}
              value={filters.status}
              onChange={(e) => setFilters({ ...filters, status: e.target.value })}
            >
              <option value="all">{tc('all')}</option>
              <option value="open">{t('still_out')}</option>
              <option value="overdue">{t('overdue')}</option>
              <option value="returned">{t('returned')}</option>
            </Select>
            <Input
              label={tc('from')}
              type="date"
              value={filters.start_date}
              onChange={(e) => setFilters({ ...filters, start_date: e.target.value })}
            />
            <Input
              label={tc('to')}
              type="date"
              value={filters.end_date}
              onChange={(e) => setFilters({ ...filters, end_date: e.target.value })}
            />
          </div>
        </CardBody>
      </Card>

      <h2 className="mb-3 flex items-center gap-2 font-semibold text-ink-900">
        <BookCheck size={17} className="text-ink-400" />
        {t('holding_title')}
      </h2>
      <div className="mb-8">
        <DataTable
          columns={borrowerColumns}
          rows={borrowers}
          rowKey={(row) => row.student_id}
          loading={borrowersLoading}
          emptyIcon={<BookCheck size={26} />}
          emptyTitle={t('all_returned')}
          emptyDescription={t('all_returned_hint')}
        />
      </div>

      <h2 className="mb-3 font-semibold text-ink-900">
        {student ? `${t('history_title')} — ${student.full_name}` : t('full_log')}
      </h2>
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        loading={loading}
        meta={meta}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyIcon={<History size={26} />}
        emptyTitle={t('no_loans')}
        emptyDescription={t('no_loans_hint')}
      />
    </DashboardLayout>
  );
}
