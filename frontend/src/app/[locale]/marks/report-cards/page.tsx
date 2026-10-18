'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import {
  ArrowLeft, CheckCircle2, FileCheck2, Lock, Medal, Printer, RotateCcw, Scale,
  Send, Trophy, Unlock, Users,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { formatDate } from '@/lib/dates';
import { cn } from '@/lib/cn';
import {
  Alert, Avatar, Badge, Button, Card, Input, Modal, Select,
  EmptyState, LoadingState, StatCard, useToast,
} from '@/components/ui';
import type { Classroom } from '@/lib/types';

const TERMS = ['Term 1', 'Term 2', 'Term 3'];
const CATEGORIES = ['quiz', 'test', 'exam'] as const;
type Category = (typeof CATEGORIES)[number];
const TITLE_SUGGESTIONS = ['midterm_one', 'midterm_two', 'final_term'] as const;

interface Batch {
  id: number;
  classroom_id: number;
  classroom_name: string;
  term: string;
  academic_year: string;
  title: string;
  status: 'open' | 'frozen' | 'published';
  quiz_weight: number;
  test_weight: number;
  exam_weight: number;
  created_at: string;
  frozen_by_name: string | null;
  frozen_at: string | null;
  published_at: string | null;
  subjects_expected: number;
  subjects_submitted: number;
}

interface Submission {
  subject_id: number;
  subject_name: string;
  teacher_id: number | null;
  teacher_name: string | null;
  status: 'pending' | 'draft' | 'submitted' | 'returned';
  event_count: number;
  submitted_at: string | null;
}

interface BatchDetail extends Batch {
  submissions: Submission[];
}

interface Cell { percentage: number | null; quiz: number | null; test: number | null; exam: number | null; assessments: number }
interface Row {
  student_id: number; student_name: string; student_key: string;
  photo_url?: string | null; subjects: Record<number, Cell>;
  average: number | null; rank: number | null; standing: 'strong' | 'average' | 'weak' | 'none';
  subjects_counted: number;
}
interface Report {
  subjects: { id: number; name: string }[];
  rows: Row[]; students_total: number; students_ranked: number; class_average: number | null;
}

const SUB_TONE = { pending: 'neutral', draft: 'neutral', submitted: 'success', returned: 'warning' } as const;
const STANDING_TONE = { strong: 'success', average: 'warning', weak: 'danger', none: 'neutral' } as const;

/**
 * Report batches end-to-end. The head of class opens a batch, watches
 * selections arrive, returns any that need fixing, and sets the category
 * weights. The head of studies (or office) then freezes it while cards are
 * printed — heads can no longer edit — and publishes it to parents.
 */
export default function ReportCardsPage() {
  const t = useTranslations('batches');
  const tm = useTranslations('marks');
  const tc = useTranslations('common');
  const ts = useTranslations('submissions');
  const toast = useToast();
  const user = useAuthStore((s) => s.user);

  // The head of studies and the office release report cards; heads of class
  // prepare them. `canRelease` = freeze/unfreeze, print, publish.
  const canRelease = ['owner', 'admin', 'head_of_studies'].includes(user?.role ?? '');

  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [years, setYears] = useState<{ id: number; year: string; is_active: boolean }[]>([]);
  const [activeYear, setActiveYear] = useState('');
  const [classroomId, setClassroomId] = useState('');
  const [batches, setBatches] = useState<Batch[]>([]);
  const [detail, setDetail] = useState<BatchDetail | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [weights, setWeights] = useState<Record<Category, string>>({ quiz: '20', test: '30', exam: '50' });
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ title: '', term: 'Term 1', academic_year: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([
      api<Classroom[]>('/academic/classrooms'),
      api<{ id: number; year: string; is_active: boolean }[]>('/academic/years'),
      api<{ academic_year: string }>('/academic/years/active'),
    ]).then(([rooms, yrs, active]) => {
      const mine = rooms.filter((r) => r.head_of_class_id === Number(user?.sub));
      setClassrooms(user?.role === 'head_of_class' ? (mine.length ? mine : rooms) : rooms);
      if (mine.length === 1 || rooms.length === 1) setClassroomId(String((mine[0] ?? rooms[0]).id));
      setYears(yrs);
      const y = active.academic_year || yrs[0]?.year || '';
      setActiveYear(y);
      setForm((f) => ({ ...f, academic_year: y }));
    }).catch((e: Error) => setError(e.message));
  }, [user?.sub, user?.role]);

  const loadBatches = useCallback(async () => {
    if (!classroomId) return setBatches([]);
    setBatches(await api<Batch[]>(`/marks/batches?classroom_id=${classroomId}`));
  }, [classroomId]);

  useEffect(() => {
    setDetail(null);
    setReport(null);
    loadBatches().catch((e: Error) => setError(e.message));
  }, [loadBatches]);

  const openDetail = async (b: Batch) => {
    setReport(null);
    setWeights({ quiz: String(b.quiz_weight), test: String(b.test_weight), exam: String(b.exam_weight) });
    setDetail(await api<BatchDetail>(`/marks/batches/${b.id}`));
  };

  const createBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api<Batch>('/marks/batches', {
        method: 'POST',
        body: JSON.stringify({ classroom_id: Number(classroomId), ...form }),
      });
      toast.success(t('created_toast'));
      setCreateOpen(false);
      setForm({ title: '', term: 'Term 1', academic_year: activeYear });
      loadBatches().catch(() => {});
    } catch (err) {
      toast.error(tc('error'), (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const patchBatch = async (body: Record<string, unknown>, successKey: string) => {
    if (!detail) return;
    setSaving(true);
    try {
      await api<Batch>(`/marks/batches/${detail.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      toast.success(t(successKey));
      await openDetail({ ...detail });
      loadBatches().catch(() => {});
    } catch (err) {
      toast.error(tc('error'), (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const saveWeights = () =>
    patchBatch(
      {
        quiz_weight: parseFloat(weights.quiz) || 0,
        test_weight: parseFloat(weights.test) || 0,
        exam_weight: parseFloat(weights.exam) || 0,
      },
      'weights_saved'
    );

  const returnSelection = async (subjectId: number, teacherId: number | null) => {
    if (!detail) return;
    try {
      await api(`/marks/batches/${detail.id}/selections/${subjectId}/return${teacherId ? `?teacher_id=${teacherId}` : ''}`, { method: 'POST' });
      toast.success(t('returned_toast'));
      openDetail(detail).catch(() => {});
    } catch (err) {
      toast.error(tc('error'), (err as Error).message);
    }
  };

  const loadReport = async () => {
    if (!detail) return;
    setReportLoading(true);
    try {
      setReport(await api<Report>(`/marks/batches/${detail.id}/report`));
    } catch (err) {
      toast.error(tc('error'), (err as Error).message);
    } finally {
      setReportLoading(false);
    }
  };

  const weightTotal = useMemo(
    () => CATEGORIES.reduce((s, c) => s + (parseFloat(weights[c]) || 0), 0),
    [weights]
  );

  const rankBadge = (rank: number | null) =>
    rank === null ? (
      <span className="text-ink-400">—</span>
    ) : (
      <span
        className={cn(
          'inline-flex h-8 min-w-8 items-center justify-center rounded-full px-2 text-sm font-bold tabular-nums',
          rank === 1 && 'bg-amber-100 text-amber-800',
          rank === 2 && 'bg-ink-200 text-ink-800',
          rank === 3 && 'bg-orange-100 text-orange-800',
          rank > 3 && 'bg-ink-100 text-ink-700'
        )}
      >
        {rank <= 3 && <Medal size={13} className="mr-0.5" />}
        {rank}
      </span>
    );

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <Link href="/marks" className="mb-2 inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900">
            <ArrowLeft size={14} /> {tm('title')}
          </Link>
          <h1 className="page-title">{t('title')}</h1>
          <p className="page-subtitle">{t('subtitle')}</p>
        </div>
        <div className="flex items-end gap-3">
          <Select value={classroomId} onChange={(e) => setClassroomId(e.target.value)} className="w-52">
            <option value="">{tm('select_class')}</option>
            {classrooms.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.academic_year}</option>)}
          </Select>
          <Button onClick={() => setCreateOpen(true)} disabled={!classroomId} icon={<FileCheck2 size={16} />}>
            {t('new_batch')}
          </Button>
        </div>
      </div>

      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}

      {!classroomId ? (
        <Card><EmptyState title={t('pick_class')} /></Card>
      ) : batches.length === 0 ? (
        <Card><EmptyState icon={<FileCheck2 size={22} />} title={t('empty')} description={t('empty_hint')} /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {batches.map((b) => (
            <button
              key={b.id}
              onClick={() => openDetail(b)}
              className={cn(
                'rounded-2xl border bg-white p-5 text-left shadow-sm transition hover:shadow-md',
                detail?.id === b.id ? 'border-brand-500 ring-1 ring-brand-500' : 'border-ink-200'
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate font-semibold text-ink-900">{b.title}</h3>
                  <p className="mt-0.5 text-sm text-ink-500">{b.term} · {b.academic_year}</p>
                </div>
                <Badge
                  tone={b.status === 'open' ? 'info' : b.status === 'frozen' ? 'warning' : 'success'}
                  dot
                >
                  {ts(`batch_${b.status}`)}
                </Badge>
              </div>
              <div className="mt-4 flex items-center justify-between text-sm">
                <span className="flex items-center gap-1.5 text-ink-600">
                  <CheckCircle2 size={15} className="text-brand-600" />
                  {t('submitted_progress', { done: b.subjects_submitted, total: b.subjects_expected })}
                </span>
                <span className="text-xs text-ink-400">{formatDate(b.created_at)}</span>
              </div>
            </button>
          ))}
        </div>
      )}

      {detail && (
        <div className="mt-8 space-y-6">
          {canRelease && (
            <Alert tone="info">
              {t('overseer_hint')}
            </Alert>
          )}
          {detail.status === 'frozen' && (
            <Alert tone={canRelease ? 'info' : 'warning'}>
              <span className="flex items-center gap-2">
                <Lock size={15} />
                {canRelease
                  ? t('frozen_overseer', { name: detail.frozen_by_name || '—' })
                  : t('frozen_head', { name: detail.frozen_by_name || '—' })}
              </span>
            </Alert>
          )}
          <Card>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-ink-900">{detail.title}</h2>
                <p className="text-sm text-ink-500">{t('submissions_title')}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {canRelease ? (
                  <>
                    <Link href={`/marks/report-cards/${detail.id}/print`}>
                      <Button variant="secondary" icon={<Printer size={15} />}>{t('print_cards')}</Button>
                    </Link>
                    {detail.status === 'open' && (
                      <Button
                        variant="secondary"
                        onClick={() => patchBatch({ status: 'frozen' }, 'frozen_toast')}
                        loading={saving}
                        icon={<Lock size={15} />}
                      >
                        {t('freeze')}
                      </Button>
                    )}
                    {detail.status === 'frozen' && (
                      <Button
                        variant="secondary"
                        onClick={() => patchBatch({ status: 'open' }, 'unfrozen_toast')}
                        loading={saving}
                        icon={<Unlock size={15} />}
                      >
                        {t('unfreeze')}
                      </Button>
                    )}
                    {detail.status !== 'published' ? (
                      <Button onClick={() => patchBatch({ status: 'published' }, 'published_toast')} loading={saving} icon={<Send size={15} />}>
                        {t('publish')}
                      </Button>
                    ) : (
                      <Button variant="secondary" onClick={() => patchBatch({ status: 'open' }, 'reopened_toast')} loading={saving} icon={<RotateCcw size={15} />}>
                        {t('reopen')}
                      </Button>
                    )}
                  </>
                ) : (
                  <span className="text-xs text-ink-400">{t('print_denied')}</span>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>{tc('subject')}</th>
                    <th>{t('teacher')}</th>
                    <th>{tc('status')}</th>
                    <th className="text-right">{t('events_selected')}</th>
                    <th className="text-right"><span className="sr-only">{tc('actions')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {detail.submissions.map((s) => (
                    <tr key={`${s.subject_id}:${s.teacher_id}`}>
                      <td className="font-medium text-ink-900">{s.subject_name}</td>
                      <td>{s.teacher_name || '—'}</td>
                      <td><Badge tone={SUB_TONE[s.status]} dot>{ts(`sel_${s.status}`)}</Badge></td>
                      <td className="text-right tabular-nums">{s.event_count}</td>
                      <td className="text-right">
                        {s.status === 'submitted' &&
                          (detail.status === 'open' || (canRelease && detail.status === 'frozen')) && (
                          <button
                            onClick={() => returnSelection(s.subject_id, s.teacher_id)}
                            className="text-sm font-medium text-warning-600 hover:underline"
                          >
                            {t('return_for_edits')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {detail.submissions.length === 0 && (
                    <tr><td colSpan={5} className="py-6 text-center text-ink-400">{t('no_subjects_assigned')}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          <Card>
            <div className="mb-4 flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-700 text-white">
                <Scale size={17} />
              </span>
              <div>
                <h2 className="font-semibold text-ink-900">{t('weights_title')}</h2>
                <p className="text-sm text-ink-600">{t('weights_hint')}</p>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-4">
              {CATEGORIES.map((c) => (
                <Input
                  key={c}
                  label={tm(`type_${c}`)}
                  type="number" min="0" step="1"
                  value={weights[c]}
                  onChange={(e) => setWeights({ ...weights, [c]: e.target.value })}
                  disabled={detail.status === 'published' || (detail.status === 'frozen' && !canRelease)}
                  className="text-right tabular-nums"
                />
              ))}
              <div className="flex items-end">
                <Button
                  onClick={saveWeights}
                  loading={saving}
                  disabled={
                    weightTotal <= 0 ||
                    detail.status === 'published' ||
                    (detail.status === 'frozen' && !canRelease)
                  }
                  className="w-full"
                >
                  {tc('save')}
                </Button>
              </div>
            </div>
          </Card>

          <Card className="p-0 overflow-hidden">
            <div className="flex items-center justify-between border-b border-ink-200 px-5 py-4">
              <div>
                <h2 className="font-semibold text-ink-900">{t('ranked_report')}</h2>
                <p className="text-sm text-ink-500">{t('ranked_hint')}</p>
              </div>
              <Button onClick={loadReport} loading={reportLoading} icon={<Trophy size={15} />}>
                {t('generate')}
              </Button>
            </div>
            {reportLoading && <div className="p-8"><LoadingState /></div>}
            {report && !reportLoading && (
              <>
                <div className="grid gap-4 p-5 sm:grid-cols-3">
                  <StatCard label={t('students_total')} value={report.students_total} icon={<Users size={20} />} />
                  <StatCard label={t('students_ranked')} value={report.students_ranked} icon={<Trophy size={20} />} />
                  <StatCard label={t('class_average')} value={report.class_average !== null ? `${report.class_average}%` : '—'} icon={<Scale size={20} />} />
                </div>
                <div className="overflow-x-auto">
                  <table className="table">
                    <thead>
                      <tr>
                        <th className="w-16 text-center">{t('rank')}</th>
                        <th className="min-w-[14rem]">{tc('student')}</th>
                        {report.subjects.map((s) => <th key={s.id} className="text-right">{s.name}</th>)}
                        <th className="text-right">{t('average')}</th>
                        <th>{tm('standing')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.rows.map((r) => (
                        <tr key={r.student_id} className={cn(r.rank !== null && r.rank <= 3 && 'bg-brand-50/40')}>
                          <td className="text-center">{rankBadge(r.rank)}</td>
                          <td>
                            <div className="flex items-center gap-3">
                              <Avatar name={r.student_name} src={r.photo_url} size="md" />
                              <div className="min-w-0">
                                <p className="truncate font-medium text-ink-900">{r.student_name}</p>
                                <p className="text-xs text-ink-500">{r.student_key}</p>
                              </div>
                            </div>
                          </td>
                          {report.subjects.map((s) => {
                            const cell = r.subjects[s.id];
                            return (
                              <td key={s.id} className="text-right tabular-nums">
                                {!cell || cell.percentage === null ? (
                                  <span className="text-ink-300">—</span>
                                ) : (
                                  <span
                                    className={cn('font-medium',
                                      cell.percentage >= 75 ? 'text-success-700'
                                        : cell.percentage >= 60 ? 'text-ink-800' : 'text-danger-600')}
                                    title={`${tm('type_quiz')} ${cell.quiz ?? '—'} · ${tm('type_test')} ${cell.test ?? '—'} · ${tm('type_exam')} ${cell.exam ?? '—'}`}
                                  >
                                    {cell.percentage}%
                                  </span>
                                )}
                              </td>
                            );
                          })}
                          <td className="text-right">
                            <span className="text-base font-bold tabular-nums text-ink-900">
                              {r.average !== null ? `${r.average}%` : '—'}
                            </span>
                          </td>
                          <td><Badge tone={STANDING_TONE[r.standing]} dot>{tm(`standing_${r.standing}`)}</Badge></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title={t('new_batch')} description={t('new_batch_hint')}>
        <form onSubmit={createBatch} className="space-y-4">
          <Input
            label={t('batch_title')}
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            required
            placeholder={t('batch_title_ph')}
          />
          <div className="flex flex-wrap gap-2">
            {TITLE_SUGGESTIONS.map((sug) => (
              <button
                key={sug}
                type="button"
                onClick={() => setForm({ ...form, title: t(`suggest_${sug}`) })}
                className="rounded-full border border-ink-200 px-3 py-1 text-xs font-medium text-ink-600 transition hover:border-brand-400 hover:text-brand-700"
              >
                {t(`suggest_${sug}`)}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Select label={tc('term')} value={form.term} onChange={(e) => setForm({ ...form, term: e.target.value })}>
              {TERMS.map((x) => <option key={x} value={x}>{x}</option>)}
            </Select>
            <Select label={tc('academic_year')} value={form.academic_year} onChange={(e) => setForm({ ...form, academic_year: e.target.value })}>
              {years.map((y) => <option key={y.id} value={y.year}>{y.year}{y.is_active ? ' (active)' : ''}</option>)}
            </Select>
          </div>
          <Button type="submit" loading={saving} className="w-full">{t('create')}</Button>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
