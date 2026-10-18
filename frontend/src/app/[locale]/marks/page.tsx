'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { BarChart3, CalendarClock, Download, FileSpreadsheet, Pencil, Save, Trash2, Trophy } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api, downloadFile } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { formatDate } from '@/lib/dates';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  DataTable,
  Input,
  Modal,
  Select,
  useToast,
} from '@/components/ui';
import type { Column } from '@/components/ui';
import type { AcademicYear, Student } from '@/lib/types';

type AssessmentType = 'quiz' | 'test' | 'exam';
const TYPES: AssessmentType[] = ['quiz', 'test', 'exam'];
const TERMS = ['Term 1', 'Term 2', 'Term 3'];

interface MarkRow {
  id: number;
  student_id: number;
  student_name: string;
  student_key: string;
  photo_url?: string | null;
  subject_id: number;
  subject_name: string;
  type: AssessmentType;
  title?: string | null;
  score: string;
  max_score: string;
  weight: string;
  term: string;
  academic_year: string;
  date: string;
  recorded_by_name?: string | null;
}

interface AssessmentEvent {
  id: number;
  subject_id: number;
  subject_name: string;
  type: AssessmentType;
  title: string | null;
  date: string | null;
  marked_count: number;
  average_pct: number | null;
}

interface Average {
  student_id: number;
  student_name: string;
  student_key?: string | null;
  photo_url?: string | null;
  subject: string;
  percentage: number;
  standing: 'strong' | 'average' | 'weak';
}

const STANDING_TONE = { strong: 'success', average: 'warning', weak: 'danger' } as const;

export default function MarksPage() {
  const t = useTranslations('marks');
  const tc = useTranslations('common');
  const toast = useToast();
  const user = useAuthStore((s) => s.user);
  const isTeacher = user?.role === 'teacher';
  const canReport = ['owner', 'admin', 'head_of_studies', 'head_of_class'].includes(user?.role ?? '');

  const [classrooms, setClassrooms] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [students, setStudents] = useState<Student[]>([]);

  const [filters, setFilters] = useState({
    classroom_id: '',
    subject_id: '',
    type: 'quiz' as AssessmentType,
    term: 'Term 1',
    academic_year: '',
  });
  const [title, setTitle] = useState('');
  const [markDate, setMarkDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [defaultMax, setDefaultMax] = useState('20');
  const [marks, setMarks] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [sheet, setSheet] = useState<MarkRow[]>([]);
  const [sheetType, setSheetType] = useState<'' | AssessmentType>('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sheetLoading, setSheetLoading] = useState(false);
  const [averages, setAverages] = useState<Average[]>([]);

  const [editing, setEditing] = useState<MarkRow | null>(null);
  const [editForm, setEditForm] = useState({ score: '', max_score: '', title: '' });
  const [events, setEvents] = useState<AssessmentEvent[]>([]);
  const [editingEvent, setEditingEvent] = useState<AssessmentEvent | null>(null);
  const [eventForm, setEventForm] = useState({ title: '', type: 'quiz' as AssessmentType, date: '' });

  useEffect(() => {
    Promise.all([
      api<any[]>('/academic/classrooms'),
      api<AcademicYear[]>('/academic/years'),
      api<{ academic_year: string }>('/academic/years/active'),
    ])
      .then(([rooms, yrs, active]) => {
        setClassrooms(rooms);
        setYears(yrs);
        setFilters((f) => ({ ...f, academic_year: active.academic_year || yrs[0]?.year || '' }));
        return api<any[]>(`/academic/assignments?academic_year=${encodeURIComponent(active.academic_year)}`);
      })
      .then(setAssignments)
      .catch((e: Error) => setError(e.message));
  }, []);

  // A teacher only marks the subjects they are assigned to in that class.
  const subjectOptions = useMemo(() => {
    const inClass = assignments.filter((a) => String(a.classroom_id) === filters.classroom_id);
    const visible = isTeacher ? inClass.filter((a) => a.teacher_id === Number(user?.sub)) : inClass;
    const seen = new Map<number, string>();
    visible.forEach((a) => !seen.has(a.subject_id) && seen.set(a.subject_id, a.subject_name));
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [assignments, filters.classroom_id, isTeacher, user?.sub]);

  useEffect(() => {
    setFilters((f) => ({ ...f, subject_id: '' }));
    if (!filters.classroom_id) return setStudents([]);
    api(`/students?classroom_id=${filters.classroom_id}&page_size=100`)
      .then((d) => {
        setStudents(d.items || []);
        setMarks({});
      })
      .catch((e: Error) => setError(e.message));
  }, [filters.classroom_id]);

  const loadSheet = useCallback(async () => {
    if (!filters.classroom_id || !filters.academic_year) return setSheet([]);
    setSheetLoading(true);
    try {
      const qs = new URLSearchParams({
        classroom_id: filters.classroom_id,
        term: filters.term,
        academic_year: filters.academic_year,
      });
      if (filters.subject_id) qs.set('subject_id', filters.subject_id);
      if (sheetType) qs.set('type', sheetType);
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      setSheet(await api<MarkRow[]>(`/marks/sheet?${qs}`));
    } catch (err) {
      toast.error('Could not load recorded marks', (err as Error).message);
    } finally {
      setSheetLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.classroom_id, filters.subject_id, filters.term, filters.academic_year, sheetType, dateFrom, dateTo]);

  const loadAverages = useCallback(async () => {
    if (!filters.classroom_id || !filters.subject_id) return setAverages([]);
    try {
      const qs = new URLSearchParams({
        classroom_id: filters.classroom_id,
        subject_id: filters.subject_id,
        term: filters.term,
        academic_year: filters.academic_year,
      });
      setAverages(await api<Average[]>(`/marks/averages?${qs}`));
    } catch {
      setAverages([]);
    }
  }, [filters]);

  const loadEvents = useCallback(async () => {
    if (!filters.classroom_id || !filters.subject_id) return setEvents([]);
    try {
      const qs = new URLSearchParams({
        classroom_id: filters.classroom_id,
        subject_id: filters.subject_id,
        term: filters.term,
        academic_year: filters.academic_year,
      });
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      setEvents(await api<AssessmentEvent[]>(`/marks/events?${qs}`));
    } catch {
      setEvents([]);
    }
  }, [filters, dateFrom, dateTo]);

  useEffect(() => {
    loadSheet();
    loadAverages();
    loadEvents();
  }, [loadSheet, loadAverages, loadEvents]);

  const saveMarks = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!filters.subject_id) return setError(t('select_subject'));
    const max = parseFloat(defaultMax);
    if (!max || max <= 0) return setError(t('max_required'));
    const entries = students.filter((s) => marks[s.id]?.trim() !== '' && marks[s.id] !== undefined);
    if (!entries.length) return setError(t('nothing_entered'));
    const over = entries.find((s) => parseFloat(marks[s.id]) > max);
    if (over) return setError(t('score_over_max', { name: `${over.first_name} ${over.last_name}`, max }));

    setSaving(true);
    try {
      // Sequential saves: every mark of a sitting must attach to the same
      // assessment event, and parallel requests race the find-or-create.
      for (const s of entries) {
        await api('/marks', {
          method: 'POST',
          body: JSON.stringify({
            student_id: s.id,
            classroom_id: parseInt(filters.classroom_id, 10),
            subject_id: parseInt(filters.subject_id, 10),
            type: filters.type,
            title: title.trim() || null,
            term: filters.term,
            academic_year: filters.academic_year,
            date: markDate || undefined,
            score: parseFloat(marks[s.id]),
            max_score: max,
          }),
        });
      }
      toast.success(t('saved_count', { count: entries.length }));
      setMarks({});
      setTitle('');
      loadSheet();
      loadAverages();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (row: MarkRow) => {
    setEditForm({ score: row.score, max_score: row.max_score, title: row.title ?? '' });
    setEditing(row);
  };

  const openEditEvent = (ev: AssessmentEvent) => {
    setEventForm({ title: ev.title ?? '', type: ev.type, date: ev.date ?? '' });
    setEditingEvent(ev);
  };

  const saveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEvent) return;
    setSaving(true);
    try {
      await api(`/marks/events/${editingEvent.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: eventForm.title.trim() || null,
          type: eventForm.type,
          date: eventForm.date || null,
        }),
      });
      toast.success(t('event_updated'));
      setEditingEvent(null);
      loadEvents();
      loadSheet();
      loadAverages();
    } catch (err) {
      toast.error(t('event_update_failed'), (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      await api(`/marks/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          score: parseFloat(editForm.score),
          max_score: parseFloat(editForm.max_score),
          title: editForm.title.trim() || null,
        }),
      });
      toast.success(t('mark_updated'));
      setEditing(null);
      loadSheet();
      loadAverages();
    } catch (err) {
      toast.error(t('mark_update_failed'), (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const removeMark = async (row: MarkRow) => {
    if (!window.confirm(t('confirm_delete', { name: row.student_name }))) return;
    try {
      await api(`/marks/${row.id}`, { method: 'DELETE' });
      toast.success(t('mark_deleted'));
      loadSheet();
      loadAverages();
    } catch (err) {
      toast.error(t('mark_delete_failed'), (err as Error).message);
    }
  };

  const exportExcel = () => {
    if (!filters.classroom_id) return;
    const qs = `classroom_id=${filters.classroom_id}&term=${encodeURIComponent(filters.term)}&academic_year=${encodeURIComponent(filters.academic_year)}`;
    downloadFile(`/reports/marks/excel?${qs}`, `marks_${filters.academic_year}_${filters.term}.xlsx`).catch((err) =>
      toast.error(tc('error'), (err as Error).message)
    );
  };

  const pct = (score: string, max: string) => {
    const m = parseFloat(max);
    return m ? Math.round((parseFloat(score) / m) * 1000) / 10 : 0;
  };

  const studentCell = (name: string, key: string | null | undefined, photo?: string | null) => (
    <div className="flex items-center gap-3">
      <Avatar name={name} src={photo} size="sm" />
      <div className="min-w-0">
        <p className="truncate font-medium text-ink-900">{name}</p>
        {key && <p className="text-xs text-ink-500">{key}</p>}
      </div>
    </div>
  );

  const sheetColumns: Column<MarkRow>[] = [
    { key: 'student', header: t('student'), render: (r) => studentCell(r.student_name, r.student_key, r.photo_url) },
    { key: 'subject', header: t('subject'), render: (r) => r.subject_name },
    {
      key: 'type',
      header: t('type'),
      render: (r) => (
        <div>
          <Badge tone="brand">{t(`type_${r.type}`)}</Badge>
          {r.title && <p className="mt-1 text-xs text-ink-500">{r.title}</p>}
        </div>
      ),
    },
    {
      key: 'score',
      header: t('score'),
      align: 'right',
      render: (r) => (
        <span className="font-medium tabular-nums text-ink-900">
          {parseFloat(r.score)} <span className="text-ink-400">/ {parseFloat(r.max_score)}</span>
        </span>
      ),
    },
    { key: 'pct', header: '%', align: 'right', render: (r) => <span className="tabular-nums">{pct(r.score, r.max_score)}%</span> },
    { key: 'date', header: tc('date'), hideOnMobile: true, render: (r) => formatDate(r.date) },
    { key: 'by', header: tc('recorded_by'), hideOnMobile: true, render: (r) => <span className="text-ink-600">{r.recorded_by_name ?? '—'}</span> },
    {
      key: 'actions',
      header: <span className="sr-only">{tc('actions')}</span>,
      align: 'right',
      render: (r) => (
        <div className="flex justify-end gap-1">
          <button type="button" className="btn-icon" onClick={() => openEdit(r)} title={tc('edit')} aria-label={tc('edit')}>
            <Pencil size={15} />
          </button>
          <button type="button" className="btn-icon hover:text-danger-600" onClick={() => removeMark(r)} title={tc('delete')} aria-label={tc('delete')}>
            <Trash2 size={15} />
          </button>
        </div>
      ),
    },
  ];

  const avgColumns: Column<Average>[] = [
    { key: 'rank', header: '#', className: 'w-12', render: (_r, i) => <span className="font-semibold text-ink-500">{i + 1}</span> },
    { key: 'student', header: t('student'), render: (r) => studentCell(r.student_name, r.student_key, r.photo_url) },
    { key: 'pct', header: '%', align: 'right', render: (r) => <span className="font-semibold tabular-nums text-ink-900">{r.percentage}%</span> },
    { key: 'standing', header: t('standing'), render: (r) => <Badge tone={STANDING_TONE[r.standing]} dot>{t(`standing_${r.standing}`)}</Badge> },
  ];

  const enteredCount = students.filter((s) => marks[s.id]?.trim()).length;

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('title')}</h1>
          <p className="page-subtitle">{t('page_subtitle')}</p>
        </div>
        <div className="flex gap-2">
          {canReport && (
            <Link href="/marks/class-report" className="btn-secondary">
              <Trophy size={16} /> {t('class_report')}
            </Link>
          )}
          <Button variant="secondary" onClick={exportExcel} disabled={!filters.classroom_id} icon={<Download size={16} />}>
            {t('export_excel')}
          </Button>
        </div>
      </div>

      {/* Context filters */}
      <Card className="mb-6">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          <Select label={tc('class')} value={filters.classroom_id} onChange={(e) => setFilters({ ...filters, classroom_id: e.target.value })}>
            <option value="">{t('select_class')}</option>
            {classrooms.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select
            label={t('subject')}
            value={filters.subject_id}
            onChange={(e) => setFilters({ ...filters, subject_id: e.target.value })}
            disabled={!filters.classroom_id}
            hint={filters.classroom_id && !subjectOptions.length ? t('no_subjects') : undefined}
          >
            <option value="">{t('all_subjects')}</option>
            {subjectOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
          <Select label={t('term')} value={filters.term} onChange={(e) => setFilters({ ...filters, term: e.target.value })}>
            {TERMS.map((term) => <option key={term} value={term}>{term}</option>)}
          </Select>
          <Select label={t('year')} value={filters.academic_year} onChange={(e) => setFilters({ ...filters, academic_year: e.target.value })}>
            {years.map((y) => <option key={y.id} value={y.year}>{y.year}{y.is_active ? ' (active)' : ''}</option>)}
          </Select>
          <Select label={t('type')} value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value as AssessmentType })}>
            {TYPES.map((ty) => <option key={ty} value={ty}>{t(`type_${ty}`)}</option>)}
          </Select>
        </div>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {/* Entry grid */}
        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-semibold text-ink-900">
              <FileSpreadsheet size={18} className="text-ink-400" /> {t('enter_title')}
            </h2>
            {enteredCount > 0 && <Badge tone="brand">{t('entered_count', { count: enteredCount })}</Badge>}
          </div>

          {!filters.classroom_id ? (
            <p className="py-10 text-center text-sm text-ink-500">{t('pick_class_first')}</p>
          ) : !filters.subject_id ? (
            <p className="py-10 text-center text-sm text-ink-500">{t('pick_subject_first')}</p>
          ) : (
            <form onSubmit={saveMarks} className="space-y-4">
              {error && <Alert tone="danger">{error}</Alert>}
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem_8rem]">
                <Input label={t('assessment_title')} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('assessment_title_hint')} />
                <Input label={tc('date')} type="date" value={markDate} onChange={(e) => setMarkDate(e.target.value)} required />
                <Input label={t('max_score')} type="number" min="1" step="0.5" value={defaultMax} onChange={(e) => setDefaultMax(e.target.value)} required />
              </div>

              <ul className="divide-y divide-ink-100 rounded-xl border border-ink-200">
                {students.map((s) => {
                  const name = `${s.first_name} ${s.last_name}`;
                  const v = marks[s.id] ?? '';
                  const max = parseFloat(defaultMax) || 0;
                  const over = v !== '' && parseFloat(v) > max;
                  return (
                    <li key={s.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                      {studentCell(name, s.unique_key, s.photo_url)}
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max={max || undefined}
                          inputMode="decimal"
                          value={v}
                          onChange={(e) => setMarks({ ...marks, [s.id]: e.target.value })}
                          className={`input w-24 text-right tabular-nums ${over ? 'input-error' : ''}`}
                          aria-label={`${t('score')} — ${name}`}
                        />
                        <span className="w-12 text-sm text-ink-400">/ {defaultMax || '—'}</span>
                      </div>
                    </li>
                  );
                })}
                {!students.length && <li className="px-4 py-8 text-center text-sm text-ink-500">{t('no_students')}</li>}
              </ul>

              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-ink-500">{t('entry_hint')}</p>
                <Button type="submit" loading={saving} disabled={!enteredCount} icon={<Save size={16} />}>
                  {t('save')}
                </Button>
              </div>
            </form>
          )}
        </Card>

        {/* Standings for the selected subject */}
        <Card>
          <div className="mb-4">
            <h2 className="flex items-center gap-2 font-semibold text-ink-900">
              <BarChart3 size={18} className="text-ink-400" /> {t('standing')}
            </h2>
            <p className="mt-0.5 text-sm text-ink-500">{t('standing_hint')}</p>
          </div>
          <DataTable
            columns={avgColumns}
            rows={averages}
            rowKey={(r) => r.student_id}
            emptyTitle={t('no_standing')}
            emptyDescription={filters.subject_id ? t('no_standing_hint') : t('pick_subject_first')}
          />
        </Card>
      </div>

      {/* Assessments (sittings) in this subject — rename or recategorise */}
      {filters.classroom_id && filters.subject_id && (
        <Card className="mt-6">
          <div className="mb-4">
            <h2 className="flex items-center gap-2 font-semibold text-ink-900">
              <CalendarClock size={18} className="text-ink-400" /> {t('events_title')}
            </h2>
            <p className="mt-0.5 text-sm text-ink-500">{t('events_hint')}</p>
          </div>
          {events.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-400">{t('no_events')}</p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {events.map((ev) => (
                <li
                  key={ev.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-ink-200 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge tone={ev.type === 'quiz' ? 'info' : ev.type === 'test' ? 'warning' : 'danger'}>
                        {t(`type_${ev.type}`)}
                      </Badge>
                      <span className="truncate text-sm font-medium text-ink-900">
                        {ev.title || t('untitled')}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-ink-500">
                      {ev.date} · {t('marked_count', { count: ev.marked_count })}
                      {ev.average_pct !== null && ` · ${ev.average_pct}%`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditEvent(ev)}
                    className="btn-icon shrink-0"
                    title={t('edit_event')}
                    aria-label={t('edit_event')}
                  >
                    <Pencil size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {/* Recorded marks */}
      {filters.classroom_id && (
        <Card className="mt-6">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="font-semibold text-ink-900">{t('recorded_title')}</h2>
              <p className="mt-0.5 text-sm text-ink-500">{t('recorded_hint')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 text-sm">
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="rounded-lg border border-ink-200 px-2.5 py-1.5 text-sm text-ink-900 focus:border-brand-400 focus:outline-none"
                  aria-label={t('filter_from')}
                />
                <span className="text-ink-400">→</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="rounded-lg border border-ink-200 px-2.5 py-1.5 text-sm text-ink-900 focus:border-brand-400 focus:outline-none"
                  aria-label={t('filter_to')}
                />
                {(dateFrom || dateTo) && (
                  <button
                    type="button"
                    onClick={() => { setDateFrom(''); setDateTo(''); }}
                    className="text-xs font-medium text-brand-600 hover:underline"
                  >
                    {tc('clear')}
                  </button>
                )}
              </div>
              <div className="flex gap-1 rounded-xl bg-ink-100 p-1">
                {(['', ...TYPES] as const).map((ty) => (
                  <button
                    key={ty || 'all'}
                    type="button"
                    onClick={() => setSheetType(ty)}
                    className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                      sheetType === ty ? 'bg-white text-ink-900 shadow-card' : 'text-ink-600 hover:text-ink-900'
                    }`}
                  >
                    {ty ? t(`type_${ty}`) : tc('all')}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <DataTable
            columns={sheetColumns}
            rows={sheet}
            rowKey={(r) => r.id}
            loading={sheetLoading}
            emptyTitle={t('no_marks')}
            emptyDescription={t('no_marks_hint')}
          />
        </Card>
      )}

      <Modal open={!!editing} onClose={() => setEditing(null)} title={t('edit_mark')} description={editing ? `${editing.student_name} · ${editing.subject_name} · ${t(`type_${editing.type}`)}` : undefined}>
        <form onSubmit={saveEdit} className="space-y-5">
          <Input label={t('assessment_title')} value={editForm.title} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} />
          <div className="grid grid-cols-2 gap-4">
            <Input label={t('score')} type="number" step="0.5" min="0" value={editForm.score} onChange={(e) => setEditForm({ ...editForm, score: e.target.value })} required autoFocus />
            <Input label={t('max_score')} type="number" step="0.5" min="1" value={editForm.max_score} onChange={(e) => setEditForm({ ...editForm, max_score: e.target.value })} required />
          </div>
          <p className="text-xs text-ink-500">{t('edit_audit_hint')}</p>
          <div className="flex justify-end gap-3 pt-1">
            <Button type="button" variant="secondary" onClick={() => setEditing(null)}>{tc('cancel')}</Button>
            <Button type="submit" loading={saving}>{tc('save')}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!editingEvent} onClose={() => setEditingEvent(null)} title={t('edit_event')} description={editingEvent ? `${editingEvent.subject_name} · ${filters.term}` : undefined}>
        <form onSubmit={saveEvent} className="space-y-5">
          <Input label={t('assessment_title')} value={eventForm.title} onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })} placeholder={t('assessment_title_hint')} />
          <div className="grid grid-cols-2 gap-4">
            <Select label={t('type')} value={eventForm.type} onChange={(e) => setEventForm({ ...eventForm, type: e.target.value as AssessmentType })}>
              {TYPES.map((ty) => <option key={ty} value={ty}>{t(`type_${ty}`)}</option>)}
            </Select>
            <Input label={tc('date')} type="date" value={eventForm.date} onChange={(e) => setEventForm({ ...eventForm, date: e.target.value })} />
          </div>
          <p className="text-xs text-ink-500">{t('event_edit_hint')}</p>
          <div className="flex justify-end gap-3 pt-1">
            <Button type="button" variant="secondary" onClick={() => setEditingEvent(null)}>{tc('cancel')}</Button>
            <Button type="submit" loading={saving}>{tc('save')}</Button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
