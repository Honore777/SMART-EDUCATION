'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { ArrowLeft, Download, Medal, Scale, Trophy, Users } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api, downloadFile } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { cn } from '@/lib/cn';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Input,
  Select,
  StatCard,
  LoadingState,
  EmptyState,
  useToast,
} from '@/components/ui';
import type { AcademicYear, Classroom } from '@/lib/types';

const TERMS = ['Term 1', 'Term 2', 'Term 3'];
const CATEGORIES = ['quiz', 'test', 'exam'] as const;
type Category = (typeof CATEGORIES)[number];

interface Cell {
  percentage: number | null;
  quiz: number | null;
  test: number | null;
  exam: number | null;
  assessments: number;
}

interface Row {
  student_id: number;
  student_name: string;
  student_key: string;
  photo_url?: string | null;
  subjects: Record<number, Cell>;
  average: number | null;
  rank: number | null;
  standing: 'strong' | 'average' | 'weak' | 'none';
  subjects_counted: number;
}

interface Report {
  classroom_id: number;
  classroom_name: string;
  term: string;
  academic_year: string;
  weights: Record<Category, number>;
  subjects: { id: number; name: string }[];
  rows: Row[];
  students_total: number;
  students_ranked: number;
  class_average: number | null;
}

const STANDING_TONE = { strong: 'success', average: 'warning', weak: 'danger', none: 'neutral' } as const;

/**
 * Consolidates every teacher's marks for one class into a single ranked
 * sheet. The head of class decides how much each category counts; the
 * weights are plain numbers, so "20 / 30 / 50" and "2 / 3 / 5" mean the same.
 */
export default function ClassReportPage() {
  const t = useTranslations('report');
  const tm = useTranslations('marks');
  const tc = useTranslations('common');
  const toast = useToast();
  const user = useAuthStore((s) => s.user);

  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [classroomId, setClassroomId] = useState('');
  const [term, setTerm] = useState('Term 1');
  const [year, setYear] = useState('');
  const [weights, setWeights] = useState<Record<Category, string>>({ quiz: '20', test: '30', exam: '50' });
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([
      api<Classroom[]>('/academic/classrooms'),
      api<AcademicYear[]>('/academic/years'),
      api<{ academic_year: string }>('/academic/years/active'),
    ])
      .then(([rooms, yrs, active]) => {
        // A head of class usually heads exactly one class — pre-select it.
        const mine = rooms.filter((r) => r.head_of_class_id === Number(user?.sub));
        setClassrooms(user?.role === 'head_of_class' ? (mine.length ? mine : rooms) : rooms);
        if (mine.length === 1 || rooms.length === 1) setClassroomId(String((mine[0] ?? rooms[0]).id));
        setYears(yrs);
        setYear(active.academic_year || yrs[0]?.year || '');
      })
      .catch((e: Error) => setError(e.message));
  }, [user?.sub, user?.role]);

  const weightTotal = useMemo(
    () => CATEGORIES.reduce((sum, c) => sum + (parseFloat(weights[c]) || 0), 0),
    [weights]
  );

  const qs = useCallback(() => {
    const p = new URLSearchParams({ classroom_id: classroomId, term, academic_year: year });
    CATEGORIES.forEach((c) => p.set(`${c}_weight`, String(parseFloat(weights[c]) || 0)));
    return p.toString();
  }, [classroomId, term, year, weights]);

  const generate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError('');
    if (!classroomId) return setError(t('pick_class'));
    if (weightTotal <= 0) return setError(t('weights_required'));
    setLoading(true);
    try {
      setReport(await api<Report>(`/marks/class-report?${qs()}`));
    } catch (err) {
      setError((err as Error).message);
      setReport(null);
    } finally {
      setLoading(false);
    }
  };

  const exportExcel = () =>
    downloadFile(`/reports/class-report/excel?${qs()}`, `class_report_${term.replace(' ', '_')}_${year}.xlsx`).catch((err) =>
      toast.error(tc('error'), (err as Error).message)
    );

  const share = (c: Category) => (weightTotal ? Math.round(((parseFloat(weights[c]) || 0) / weightTotal) * 100) : 0);

  const rankBadge = (rank: number | null) => {
    if (rank === null) return <span className="text-ink-400">—</span>;
    const medal = rank <= 3;
    return (
      <span
        className={cn(
          'inline-flex h-8 min-w-8 items-center justify-center rounded-full px-2 text-sm font-bold tabular-nums',
          rank === 1 && 'bg-amber-100 text-amber-800',
          rank === 2 && 'bg-ink-200 text-ink-800',
          rank === 3 && 'bg-orange-100 text-orange-800',
          !medal && 'bg-ink-100 text-ink-700'
        )}
      >
        {medal && <Medal size={13} className="mr-0.5" />}
        {rank}
      </span>
    );
  };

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
        {report && (
          <Button variant="secondary" onClick={exportExcel} icon={<Download size={16} />}>
            {t('export')}
          </Button>
        )}
      </div>

      <form onSubmit={generate}>
        <Card className="mb-6">
          {error && <Alert tone="danger" className="mb-4">{error}</Alert>}
          <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-1">
              <Select label={tc('class')} value={classroomId} onChange={(e) => setClassroomId(e.target.value)} required>
                <option value="">{tm('select_class')}</option>
                {classrooms.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.academic_year}</option>)}
              </Select>
              <Select label={tc('term')} value={term} onChange={(e) => setTerm(e.target.value)}>
                {TERMS.map((x) => <option key={x} value={x}>{x}</option>)}
              </Select>
              <Select label={tc('academic_year')} value={year} onChange={(e) => setYear(e.target.value)}>
                {years.map((y) => <option key={y.id} value={y.year}>{y.year}{y.is_active ? ' (active)' : ''}</option>)}
              </Select>
            </div>

            <div className="rounded-xl border border-ink-200 bg-ink-50 p-5">
              <div className="mb-4 flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-700 text-white">
                  <Scale size={17} />
                </span>
                <div>
                  <h2 className="font-semibold text-ink-900">{t('weights_title')}</h2>
                  <p className="text-sm text-ink-600">{t('weights_hint')}</p>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                {CATEGORIES.map((c) => (
                  <div key={c}>
                    <Input
                      label={tm(`type_${c}`)}
                      type="number"
                      min="0"
                      step="1"
                      value={weights[c]}
                      onChange={(e) => setWeights({ ...weights, [c]: e.target.value })}
                      className="text-right tabular-nums"
                    />
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink-200">
                      <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${share(c)}%` }} />
                    </div>
                    <p className="mt-1 text-right text-xs tabular-nums text-ink-500">{share(c)}%</p>
                  </div>
                ))}
              </div>
              <div className="mt-4 flex items-center justify-between gap-3">
                <p className={cn('text-xs', weightTotal > 0 ? 'text-ink-500' : 'text-danger-600')}>
                  {t('weights_total', { total: weightTotal })}
                </p>
                <Button type="submit" loading={loading} icon={<Trophy size={16} />}>
                  {t('generate')}
                </Button>
              </div>
            </div>
          </div>
        </Card>
      </form>

      {loading && <LoadingState label={t('generating')} />}

      {!loading && report && (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-3">
            <StatCard label={t('students_total')} value={report.students_total} icon={<Users size={20} />} />
            <StatCard label={t('students_ranked')} value={report.students_ranked} icon={<Trophy size={20} />} hint={t('students_ranked_hint')} />
            <StatCard label={t('class_average')} value={report.class_average !== null ? `${report.class_average}%` : '—'} icon={<Scale size={20} />} />
          </div>

          <Card className="overflow-hidden p-0">
            <div className="border-b border-ink-200 px-5 py-4">
              <h2 className="font-semibold text-ink-900">
                {report.classroom_name} · {report.term} · {report.academic_year}
              </h2>
              <p className="mt-0.5 text-sm text-ink-500">
                {t('weights_used', { quiz: report.weights.quiz, test: report.weights.test, exam: report.weights.exam })}
              </p>
            </div>

            {report.subjects.length === 0 ? (
              <div className="p-8">
                <EmptyState title={t('no_marks')} description={t('no_marks_hint')} />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th className="w-16 text-center">{t('rank')}</th>
                      <th className="min-w-[14rem]">{tc('student')}</th>
                      {report.subjects.map((s) => (
                        <th key={s.id} className="text-right">{s.name}</th>
                      ))}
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
                              <p className="text-xs text-ink-500">
                                {r.student_key} · {t('subjects_counted', { count: r.subjects_counted, total: report.subjects.length })}
                              </p>
                            </div>
                          </div>
                        </td>
                        {report.subjects.map((s) => {
                          const cell = r.subjects[s.id];
                          const missing = !cell || cell.percentage === null;
                          return (
                            <td key={s.id} className="text-right tabular-nums">
                              {missing ? (
                                <span className="text-ink-300">—</span>
                              ) : (
                                <span
                                  className={cn(
                                    'font-medium',
                                    cell.percentage! >= 75 ? 'text-success-700' : cell.percentage! >= 60 ? 'text-ink-800' : 'text-danger-600'
                                  )}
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
                        <td>
                          <Badge tone={STANDING_TONE[r.standing]} dot>
                            {r.standing === 'none' ? t('no_marks_short') : tm(`standing_${r.standing}`)}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <p className="mt-3 text-xs text-ink-500">{t('method_note')}</p>
        </>
      )}
    </DashboardLayout>
  );
}
