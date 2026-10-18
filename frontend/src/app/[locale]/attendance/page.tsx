'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CalendarCheck, CheckCircle2, Clock3, History, Search, XCircle, FileText } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { formatDateLong, formatDate, formatDateTime } from '@/lib/dates';
import { cn } from '@/lib/cn';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  DataTable,
  Input,
  Select,
  useToast,
} from '@/components/ui';
import type { Column } from '@/components/ui';
import type { Student } from '@/lib/types';

type Status = 'present' | 'absent' | 'late' | 'excused';
const STATUSES: Status[] = ['present', 'absent', 'late', 'excused'];

const STATUS_TONE: Record<Status, 'success' | 'danger' | 'warning' | 'info'> = {
  present: 'success',
  absent: 'danger',
  late: 'warning',
  excused: 'info',
};

const STATUS_BTN: Record<Status, string> = {
  present: 'border-success-500 bg-success-50 text-success-700',
  absent: 'border-danger-500 bg-danger-50 text-danger-700',
  late: 'border-warning-500 bg-warning-50 text-warning-700',
  excused: 'border-info-500 bg-info-50 text-info-600',
};

interface LogRow {
  id: number;
  student_id: number;
  student_name: string;
  student_key: string;
  photo_url?: string | null;
  subject_id?: number | null;
  subject_name?: string | null;
  date: string;
  status: Status;
  note?: string | null;
  recorded_by_name?: string | null;
  recorded_at: string;
}

interface Log {
  rows: LogRow[];
  present: number;
  absent: number;
  late: number;
  excused: number;
}

const today = () => new Date().toISOString().split('T')[0];

/**
 * The register is taken per lesson: the teacher assigned to that subject in
 * that class. Rows start blank — nobody is marked until the teacher taps a
 * status — and a saved register loads its values back for correction.
 * Below it, the log shows what has been recorded for any date range.
 */
export default function AttendancePage() {
  const t = useTranslations('attendance');
  const tc = useTranslations('common');
  const toast = useToast();
  const user = useAuthStore((s) => s.user);
  const isTeacher = user?.role === 'teacher';

  const [classrooms, setClassrooms] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [classroomId, setClassroomId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [date, setDate] = useState(today());
  const [records, setRecords] = useState<Record<number, Status | ''>>({});
  const [alreadySaved, setAlreadySaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Log filters live separately so looking back never disturbs today's register.
  const [logFrom, setLogFrom] = useState(today());
  const [logTo, setLogTo] = useState(today());
  const [logSubject, setLogSubject] = useState('');
  const [logStatus, setLogStatus] = useState('');
  const [log, setLog] = useState<Log | null>(null);
  const [logLoading, setLogLoading] = useState(false);

  useEffect(() => {
    api('/academic/classrooms').then(setClassrooms).catch((e: Error) => setError(e.message));
    api('/academic/years/active')
      .then((y: any) => api(`/academic/assignments?academic_year=${encodeURIComponent(y.academic_year)}`))
      .then(setAssignments)
      .catch(() => setAssignments([]));
  }, []);

  // Subjects taught in the selected class. A teacher only sees the lessons
  // they are actually assigned to; the head of class and office see them all.
  const subjectOptions = useMemo(() => {
    const mine = assignments.filter((a) => String(a.classroom_id) === classroomId);
    const visible = isTeacher ? mine.filter((a) => a.teacher_id === Number(user?.sub)) : mine;
    const seen = new Map<number, string>();
    visible.forEach((a) => {
      if (!seen.has(a.subject_id)) seen.set(a.subject_id, a.subject_name);
    });
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [assignments, classroomId, isTeacher, user?.sub]);

  useEffect(() => {
    if (!classroomId) {
      setStudents([]);
      return;
    }
    api(`/students?classroom_id=${classroomId}&page_size=100`)
      .then((d) => setStudents(d.items || []))
      .catch((e: Error) => setError(e.message));
  }, [classroomId]);

  useEffect(() => {
    setSubjectId('');
    setLogSubject('');
  }, [classroomId]);

  // Load what was already saved for this class/date/subject so the register can
  // be corrected later instead of being re-entered from scratch.
  useEffect(() => {
    const base: Record<number, Status | ''> = {};
    students.forEach((s) => (base[s.id] = ''));
    if (!students.length || !classroomId || !subjectId || !date) {
      setRecords(base);
      setAlreadySaved(false);
      return;
    }
    api(`/attendance?classroom_id=${classroomId}&subject_id=${subjectId}&date=${date}`)
      .then((rows: any[]) => {
        const saved = { ...base };
        (rows || []).forEach((r) => (saved[r.student_id] = r.status));
        setRecords(saved);
        setAlreadySaved((rows || []).length > 0);
      })
      .catch(() => {
        setRecords(base);
        setAlreadySaved(false);
      });
  }, [students, classroomId, subjectId, date]);

  const loadLog = useCallback(async () => {
    if (!classroomId) {
      setLog(null);
      return;
    }
    setLogLoading(true);
    try {
      const qs = new URLSearchParams({ classroom_id: classroomId, date_from: logFrom, date_to: logTo });
      if (logSubject) qs.set('subject_id', logSubject);
      if (logStatus) qs.set('status_filter', logStatus);
      setLog(await api<Log>(`/attendance/log?${qs}`));
    } catch (err) {
      toast.error('Could not load the register log', (err as Error).message);
    } finally {
      setLogLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classroomId, logFrom, logTo, logSubject, logStatus]);

  useEffect(() => {
    loadLog();
  }, [loadLog]);

  // Keep the log on the register's date while the teacher is marking today.
  useEffect(() => {
    setLogFrom(date);
    setLogTo(date);
  }, [date]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!subjectId) return setError(t('select_subject'));
    const marked = Object.entries(records).filter(([, s]) => s !== '');
    if (marked.length === 0) return setError(t('nothing_marked'));
    setSaving(true);
    try {
      await api('/attendance/bulk', {
        method: 'POST',
        body: JSON.stringify({
          classroom_id: parseInt(classroomId, 10),
          date,
          subject_id: parseInt(subjectId, 10),
          records: marked.map(([student_id, status]) => ({ student_id: parseInt(student_id, 10), status })),
        }),
      });
      toast.success(alreadySaved ? t('update_success') : t('save_success'));
      setAlreadySaved(true);
      loadLog();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const setStatus = (id: number, status: Status) =>
    setRecords((prev) => ({ ...prev, [id]: prev[id] === status ? '' : status }));

  const markAll = (status: Status | '') =>
    setRecords(() => Object.fromEntries(students.map((s) => [s.id, status])));

  const markedCount = Object.values(records).filter((s) => s !== '').length;
  const className = classrooms.find((c) => c.id === Number(classroomId))?.name;
  const subjectName = subjectOptions.find((s) => s.id === Number(subjectId))?.name;

  const logColumns: Column<LogRow>[] = [
    {
      key: 'student',
      header: tc('student'),
      render: (r) => (
        <div className="flex items-center gap-3">
          <Avatar name={r.student_name} src={r.photo_url} size="sm" />
          <div className="min-w-0">
            <p className="truncate font-medium text-ink-900">{r.student_name}</p>
            <p className="text-xs text-ink-500">{r.student_key}</p>
          </div>
        </div>
      ),
    },
    { key: 'date', header: tc('date'), render: (r) => formatDate(r.date) },
    { key: 'subject', header: tc('subject'), render: (r) => r.subject_name ?? '—' },
    {
      key: 'status',
      header: tc('status'),
      render: (r) => <Badge tone={STATUS_TONE[r.status]} dot>{t(r.status)}</Badge>,
    },
    {
      key: 'by',
      header: tc('recorded_by'),
      hideOnMobile: true,
      render: (r) => (
        <div className="text-sm">
          <p className="text-ink-800">{r.recorded_by_name ?? '—'}</p>
          <p className="text-xs text-ink-500">{formatDateTime(r.recorded_at)}</p>
        </div>
      ),
    },
    { key: 'note', header: tc('note'), hideOnMobile: true, render: (r) => <span className="text-ink-600">{r.note ?? '—'}</span> },
  ];

  const summary = log
    ? [
        { key: 'present' as Status, value: log.present, icon: CheckCircle2 },
        { key: 'absent' as Status, value: log.absent, icon: XCircle },
        { key: 'late' as Status, value: log.late, icon: Clock3 },
        { key: 'excused' as Status, value: log.excused, icon: FileText },
      ]
    : [];

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('title')}</h1>
          <p className="page-subtitle">{t('page_subtitle')}</p>
        </div>
      </div>

      {/* Register */}
      <Card className="mb-6">
        <form onSubmit={handleSubmit} className="space-y-6">
          {error && <Alert tone="danger">{error}</Alert>}

          <div className="grid gap-4 md:grid-cols-3">
            <Select label={t('classroom')} value={classroomId} onChange={(e) => setClassroomId(e.target.value)} required>
              <option value="">{t('select_class')}</option>
              {classrooms.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
            <Select
              label={t('subject')}
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              required
              disabled={!classroomId}
              hint={
                classroomId && subjectOptions.length === 0
                  ? isTeacher ? t('no_subject_teacher') : t('no_subject_office')
                  : undefined
              }
            >
              <option value="">{t('select_lesson')}</option>
              {subjectOptions.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </Select>
            <Input type="date" label={t('date')} value={date} onChange={(e) => setDate(e.target.value)} required />
          </div>

          {students.length > 0 && (
            <div>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink-200 bg-ink-50 px-4 py-3">
                <p className="text-sm text-ink-700">
                  <span className="font-semibold text-ink-900">{className}</span>
                  {subjectName && <> · <span className="font-semibold text-ink-900">{subjectName}</span></>}
                  {' — '}
                  {formatDateLong(date)}
                  {alreadySaved && <Badge tone="warning" className="ml-2">{t('already_saved')}</Badge>}
                </p>
                <div className="flex items-center gap-2">
                  <span className="text-sm text-ink-500">{t('marked_count', { marked: markedCount, total: students.length })}</span>
                  <Button type="button" size="sm" variant="secondary" onClick={() => markAll('present')}>{t('mark_all_present')}</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => markAll('')}>{t('clear_all')}</Button>
                </div>
              </div>

              <ul className="divide-y divide-ink-100 rounded-xl border border-ink-200">
                {students.map((s) => {
                  const name = `${s.first_name} ${s.last_name}`;
                  return (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar name={name} src={s.photo_url} size="md" />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-ink-900">{name}</p>
                          <p className="text-xs text-ink-500">{s.unique_key}</p>
                        </div>
                      </div>
                      <div className="flex gap-1.5" role="radiogroup" aria-label={name}>
                        {STATUSES.map((status) => {
                          const on = records[s.id] === status;
                          return (
                            <button
                              key={status}
                              type="button"
                              role="radio"
                              aria-checked={on}
                              onClick={() => setStatus(s.id, status)}
                              className={cn(
                                'rounded-lg border px-3 py-1.5 text-xs font-semibold transition',
                                on ? STATUS_BTN[status] : 'border-ink-200 bg-white text-ink-500 hover:border-ink-300 hover:text-ink-800'
                              )}
                            >
                              {t(status)}
                            </button>
                          );
                        })}
                      </div>
                    </li>
                  );
                })}
              </ul>

              {markedCount < students.length && (
                <p className="mt-2 text-xs text-ink-500">{t('unmarked')}</p>
              )}
            </div>
          )}

          <div className="flex justify-end">
            <Button type="submit" loading={saving} disabled={!students.length} icon={<CalendarCheck size={16} />}>
              {alreadySaved ? t('update_register') : t('submit')}
            </Button>
          </div>
        </form>
      </Card>

      {/* Register log */}
      {classroomId && (
        <Card>
          <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="flex items-center gap-2 font-semibold text-ink-900">
                <History size={18} className="text-ink-400" /> {t('log_title')}
              </h2>
              <p className="mt-0.5 text-sm text-ink-500">{t('log_subtitle')}</p>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <Input type="date" label={tc('from')} value={logFrom} onChange={(e) => setLogFrom(e.target.value)} />
              <Input type="date" label={tc('to')} value={logTo} onChange={(e) => setLogTo(e.target.value)} />
              <Select label={tc('subject')} value={logSubject} onChange={(e) => setLogSubject(e.target.value)}>
                <option value="">{tc('all')}</option>
                {subjectOptions.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </Select>
              <Select label={tc('status')} value={logStatus} onChange={(e) => setLogStatus(e.target.value)}>
                <option value="">{tc('all')}</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>{t(s)}</option>
                ))}
              </Select>
            </div>
          </div>

          {log && log.rows.length > 0 && (
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {summary.map(({ key, value, icon: Icon }) => (
                <div key={key} className="flex items-center gap-3 rounded-xl border border-ink-200 px-4 py-3">
                  <Badge tone={STATUS_TONE[key]} className="h-8 w-8 justify-center rounded-lg p-0">
                    <Icon size={15} />
                  </Badge>
                  <div>
                    <p className="text-xl font-bold leading-none text-ink-900">{value}</p>
                    <p className="mt-1 text-xs text-ink-500">{t(key)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          <DataTable
            columns={logColumns}
            rows={log?.rows ?? []}
            rowKey={(r) => r.id}
            loading={logLoading}
            emptyIcon={<Search size={22} />}
            emptyTitle={t('log_empty')}
            emptyDescription={t('log_empty_hint')}
          />
        </Card>
      )}
    </DashboardLayout>
  );
}
