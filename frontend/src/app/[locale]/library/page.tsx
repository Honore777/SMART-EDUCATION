'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  Library,
  BookCopy,
  BookUp2,
  AlarmClock,
  Plus,
  Undo2,
  BookOpen,
  History,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { StudentSearch } from '@/components/StudentSearch';
import { Link } from '@/i18n/routing';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import {
  Button,
  Card,
  Input,
  Select,
  Modal,
  DataTable,
  Badge,
  Avatar,
  StatCard,
  Alert,
  useToast,
} from '@/components/ui';
import type { Column } from '@/components/ui';
import type { StudentSuggestion } from '@/lib/types';

interface Book {
  id: number;
  title: string;
  author?: string | null;
  isbn?: string | null;
  copies_total: number;
  copies_available: number;
}

interface Loan {
  id: number;
  book_id: number;
  student_id: number;
  borrowed_at: string;
  due_at: string;
  returned_at?: string | null;
  status: string;
  student_name?: string | null;
  student_photo_url?: string | null;
  book_title?: string | null;
}

/** Who may manage the catalog vs. run the lending desk. */
const CATALOG_ROLES = new Set(['owner', 'admin', 'librarian']);
const CIRCULATION_ROLES = new Set([
  'owner', 'admin', 'librarian', 'head_of_class', 'teacher',
]);

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

/**
 * The lending desk.
 *
 * Stats sit on top so the librarian sees the state of the room before touching
 * anything; loans are worked by student — never by raw loan id.
 */
export default function LibraryPage() {
  const t = useTranslations('library');
  const toast = useToast();
  const role = useAuthStore((s) => s.user?.role) ?? '';
  const canCatalog = CATALOG_ROLES.has(role);
  const canCirculate = CIRCULATION_ROLES.has(role);

  const [books, setBooks] = useState<Book[]>([]);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [loading, setLoading] = useState(true);

  const [bookOpen, setBookOpen] = useState(false);
  const [lendOpen, setLendOpen] = useState(false);
  const [bookForm, setBookForm] = useState({ title: '', author: '', isbn: '', copies_total: '1' });
  const [lendBook, setLendBook] = useState('');
  const [lendStudent, setLendStudent] = useState<StudentSuggestion | null>(null);
  const [returnBy, setReturnBy] = useState('');
  const [returnStudent, setReturnStudent] = useState<StudentSuggestion | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [b, l] = await Promise.all([
        api<Book[]>('/library/books'),
        api<Loan[]>('/library/loans?status=open'),
      ]);
      setBooks(b || []);
      setLoans(l || []);
    } catch (err) {
      toast.error('Could not load the library', (err as Error).message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Default the return-by date to two weeks out whenever the lend form opens.
  useEffect(() => {
    if (lendOpen && !returnBy) {
      const d = new Date();
      d.setDate(d.getDate() + 14);
      setReturnBy(d.toISOString().split('T')[0]);
    }
  }, [lendOpen, returnBy]);

  const stats = useMemo(() => {
    const copies = books.reduce((sum, b) => sum + b.copies_total, 0);
    const onShelf = books.reduce((sum, b) => sum + b.copies_available, 0);
    return {
      titles: books.length,
      onShelf,
      out: copies - onShelf,
      overdue: loans.filter((l) => l.status === 'overdue').length,
    };
  }, [books, loans]);

  const visibleLoans = useMemo(
    () => (returnStudent ? loans.filter((l) => l.student_id === returnStudent.id) : loans),
    [loans, returnStudent]
  );

  const availableBooks = useMemo(
    () => books.filter((b) => b.copies_available > 0),
    [books]
  );

  const saveBook = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      await api('/library/books', {
        method: 'POST',
        body: JSON.stringify({
          title: bookForm.title.trim(),
          author: bookForm.author.trim() || null,
          isbn: bookForm.isbn.trim() || null,
          copies_total: parseInt(bookForm.copies_total, 10) || 1,
        }),
      });
      toast.success('Book added to the catalog');
      setBookForm({ title: '', author: '', isbn: '', copies_total: '1' });
      setBookOpen(false);
      load();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const lend = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError('');
    if (!lendStudent) {
      setFormError('Please select the student borrowing this book.');
      return;
    }
    setSaving(true);
    try {
      await api('/library/loans', {
        method: 'POST',
        body: JSON.stringify({
          book_id: parseInt(lendBook, 10),
          student_id: lendStudent.id,
          due_at: returnBy,
        }),
      });
      toast.success('Book lent', `${lendStudent.full_name} — return by ${fmtDate(returnBy)}`);
      setLendBook('');
      setLendStudent(null);
      setReturnBy('');
      setLendOpen(false);
      load();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const returnLoan = async (loan: Loan) => {
    try {
      await api(`/library/loans/${loan.id}/return`, { method: 'POST' });
      toast.success('Book returned', `${loan.book_title ?? 'Book'} — ${loan.student_name ?? ''}`);
      load();
    } catch (err) {
      toast.error('Could not mark it returned', (err as Error).message);
    }
  };

  const loanColumns: Column<Loan>[] = [
    {
      key: 'student',
      header: 'Student',
      render: (row) => (
        <span className="flex items-center gap-2.5">
          <Avatar name={row.student_name ?? '?'} src={row.student_photo_url} size="xs" />
          <span className="font-medium text-ink-900">{row.student_name ?? `#${row.student_id}`}</span>
        </span>
      ),
    },
    {
      key: 'book',
      header: 'Book',
      render: (row) => <span className="text-ink-700">{row.book_title ?? `#${row.book_id}`}</span>,
    },
    {
      key: 'borrowed',
      header: 'Borrowed',
      hideOnMobile: true,
      render: (row) => <span className="text-sm text-ink-600">{fmtDate(row.borrowed_at)}</span>,
    },
    {
      key: 'due',
      header: 'Return by',
      render: (row) => (
        <span className="text-sm font-medium text-ink-700">{fmtDate(row.due_at)}</span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) =>
        row.status === 'overdue' ? (
          <Badge tone="danger">Overdue</Badge>
        ) : (
          <Badge tone="info">Borrowed</Badge>
        ),
    },
    ...(canCirculate
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            align: 'right' as const,
            render: (row: Loan) => (
              <Button
                size="sm"
                variant="ghost"
                icon={<Undo2 size={14} />}
                onClick={() => returnLoan(row)}
              >
                Return
              </Button>
            ),
          },
        ]
      : []),
  ];

  const bookColumns: Column<Book>[] = [
    {
      key: 'title',
      header: 'Title',
      render: (row) => <span className="font-medium text-ink-900">{row.title}</span>,
    },
    {
      key: 'author',
      header: 'Author',
      hideOnMobile: true,
      render: (row) => <span className="text-ink-600">{row.author ?? '—'}</span>,
    },
    {
      key: 'isbn',
      header: 'ISBN',
      hideOnMobile: true,
      render: (row) => <span className="font-mono text-xs text-ink-500">{row.isbn ?? '—'}</span>,
    },
    {
      key: 'copies',
      header: 'On shelf',
      render: (row) =>
        row.copies_available > 0 ? (
          <Badge tone="success">{row.copies_available} of {row.copies_total}</Badge>
        ) : (
          <Badge tone="warning">All out</Badge>
        ),
    },
  ];

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('title')}</h1>
          <p className="page-subtitle">
            {canCirculate
              ? 'Catalog books, lend them to students, and receive returns at the desk.'
              : 'The library catalog and what is currently out on loan.'}
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/library/history">
            <Button variant="secondary" icon={<History size={16} />}>
              Lending log
            </Button>
          </Link>
          {canCatalog && (
            <Button variant="secondary" icon={<Plus size={16} />} onClick={() => { setFormError(''); setBookOpen(true); }}>
              Catalog a book
            </Button>
          )}
          {canCirculate && (
            <Button icon={<BookUp2 size={16} />} onClick={() => { setFormError(''); setLendOpen(true); }}>
              Lend a book
            </Button>
          )}
        </div>
      </div>

      {/* Desk dashboard */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Titles in catalog" value={stats.titles} icon={<Library size={20} />} tone="brand" />
        <StatCard label="Copies on the shelf" value={stats.onShelf} icon={<BookCopy size={20} />} tone="success" />
        <StatCard label="Out on loan" value={stats.out} icon={<BookOpen size={20} />} tone="info" />
        <StatCard
          label="Overdue"
          value={stats.overdue}
          icon={<AlarmClock size={20} />}
          tone={stats.overdue > 0 ? 'danger' : 'neutral'}
          hint={stats.overdue > 0 ? 'Follow up with these students' : 'Nothing overdue'}
        />
      </div>

      <Card className="mb-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-ink-900">Books out</h2>
          <div className="w-full sm:w-80">
            <StudentSearch
              value={returnStudent}
              onSelect={setReturnStudent}
              label=""
              placeholder="Find the student returning a book…"
              hint="Pick a student to see only their open loans."
            />
          </div>
        </div>
        <DataTable
          columns={loanColumns}
          rows={visibleLoans}
          rowKey={(row) => row.id}
          loading={loading}
          emptyIcon={<BookUp2 size={26} />}
          emptyTitle={returnStudent ? 'Nothing out for this student' : 'Nothing out on loan'}
          emptyDescription={
            returnStudent
              ? 'Every book they borrowed has been returned.'
              : 'Lend a book to see it here, then mark it returned from the same row.'
          }
        />
      </Card>

      <Card>
        <div className="mb-4">
          <h2 className="font-semibold text-ink-900">Catalog</h2>
        </div>
        <DataTable
          columns={bookColumns}
          rows={books}
          rowKey={(row) => row.id}
          loading={loading}
          emptyIcon={<Library size={26} />}
          emptyTitle="No books cataloged yet"
          emptyDescription="Add the first title to start lending."
        />
      </Card>

      {/* Catalog a book */}
      <Modal open={bookOpen} onClose={() => setBookOpen(false)} title="Catalog a book">
        <form onSubmit={saveBook} className="space-y-5">
          {formError && <Alert tone="danger">{formError}</Alert>}
          <Input label="Title" value={bookForm.title} onChange={(e) => setBookForm({ ...bookForm, title: e.target.value })} autoFocus required />
          <Input label="Author" value={bookForm.author} onChange={(e) => setBookForm({ ...bookForm, author: e.target.value })} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="ISBN" value={bookForm.isbn} onChange={(e) => setBookForm({ ...bookForm, isbn: e.target.value })} />
            <Input label="Copies" type="number" min={1} value={bookForm.copies_total} onChange={(e) => setBookForm({ ...bookForm, copies_total: e.target.value })} required />
          </div>
          <div className="flex justify-end gap-3 pt-1">
            <Button type="button" variant="secondary" onClick={() => setBookOpen(false)}>Cancel</Button>
            <Button type="submit" loading={saving}>Add to catalog</Button>
          </div>
        </form>
      </Modal>

      {/* Lend a book */}
      <Modal
        open={lendOpen}
        onClose={() => setLendOpen(false)}
        title="Lend a book"
        description="Pick the book, the student, and the day it must come back."
      >
        <form onSubmit={lend} className="space-y-5">
          {formError && <Alert tone="danger">{formError}</Alert>}
          <Select label="Book" value={lendBook} onChange={(e) => setLendBook(e.target.value)} required>
            <option value="">Select a book…</option>
            {availableBooks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title} — {b.copies_available} on shelf
              </option>
            ))}
          </Select>
          {availableBooks.length === 0 && (
            <p className="text-xs text-warning-600">Every copy is currently out on loan.</p>
          )}
          <StudentSearch
            value={lendStudent}
            onSelect={setLendStudent}
            label="Student"
            hint="Photo, class, and year confirm the right child."
            required
          />
          <Input
            label="Return by"
            type="date"
            value={returnBy}
            min={new Date().toISOString().split('T')[0]}
            onChange={(e) => setReturnBy(e.target.value)}
            hint="Defaults to two weeks — the desk sees this date on the loan."
            required
          />
          <div className="flex justify-end gap-3 pt-1">
            <Button type="button" variant="secondary" onClick={() => setLendOpen(false)}>Cancel</Button>
            <Button type="submit" loading={saving}>Lend book</Button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
