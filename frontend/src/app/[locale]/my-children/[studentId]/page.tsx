'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { Link } from '@/i18n/routing';
import { useTranslations } from 'next-intl';
import {
  ArrowLeft,
  CalendarCheck,
  GraduationCap,
  Wallet,
  ShieldAlert,
  BookOpen,
  FileCheck2,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/dates';
import { cn } from '@/lib/cn';
import {
  Card,
  CardHeader,
  CardBody,
  Avatar,
  Badge,
  Alert,
  LoadingState,
  EmptyState,
  StatCard,
} from '@/components/ui';
import type { ChildDetail } from '@/lib/types';

function money(value: string | number): string {
  const amount = typeof value === 'string' ? parseFloat(value) : value;
  if (!Number.isFinite(amount)) return 'RWF 0';
  return `RWF ${amount.toLocaleString()}`;
}

function num(value: string | number): number {
  return typeof value === 'string' ? parseFloat(value) : value;
}

function statusTone(status: string): 'success' | 'danger' | 'warning' | 'neutral' {
  if (status === 'present') return 'success';
  if (status === 'absent') return 'danger';
  if (status === 'late') return 'warning';
  return 'neutral';
}

function standingTone(standing: string): 'success' | 'warning' | 'danger' {
  if (standing === 'strong') return 'success';
  if (standing === 'average') return 'warning';
  return 'danger';
}

function severityTone(severity?: string | null): 'danger' | 'warning' | 'neutral' {
  if (severity === 'high') return 'danger';
  if (severity === 'medium') return 'warning';
  return 'neutral';
}

type TabKey = 'attendance' | 'marks' | 'fees' | 'discipline' | 'reports';

interface CardBatch {
  id: number;
  title: string;
  term: string;
  academic_year: string;
  classroom_name: string;
  published_at: string | null;
}

/**
 * One child's complete record, for their parent only.
 *
 * Everything the school holds about the child in one place: the attendance
 * register with the subject of each lesson, the report card, the fee ledger
 * with every receipt, and discipline. Access is enforced server-side against
 * the guardian link, so the id in the URL cannot be changed to peek at
 * another family's child.
 */
export default function ChildDetailPage() {
  const t = useTranslations('parent');
  const params = useParams();
  const studentId = params?.studentId as string;

  const [child, setChild] = useState<ChildDetail | null>(null);
  const [cardBatches, setCardBatches] = useState<CardBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<TabKey>('attendance');

  useEffect(() => {
    if (!studentId) return;
    setLoading(true);
    api<ChildDetail>(`/parents/me/children/${studentId}`)
      .then(setChild)
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
    api<CardBatch[]>(`/marks/students/${studentId}/cards`)
      .then(setCardBatches)
      .catch(() => setCardBatches([]));
  }, [studentId]);

  const tabs = useMemo(
    () => [
      { key: 'attendance' as const, label: t('tab_attendance'), icon: CalendarCheck, count: child?.attendance_log.length ?? 0 },
      { key: 'marks' as const, label: t('tab_marks'), icon: GraduationCap, count: child?.marks.length ?? 0 },
      { key: 'reports' as const, label: t('tab_reports'), icon: FileCheck2, count: cardBatches.length },
      { key: 'fees' as const, label: t('tab_fees'), icon: Wallet, count: child?.payments.length ?? 0 },
      { key: 'discipline' as const, label: t('tab_discipline'), icon: ShieldAlert, count: child?.incidents.length ?? 0 },
    ],
    [child, cardBatches, t]
  );

  if (loading) {
    return (
      <DashboardLayout>
        <Card>
          <LoadingState />
        </Card>
      </DashboardLayout>
    );
  }

  if (error || !child) {
    return (
      <DashboardLayout>
        <Alert tone="danger">{error || t('child_not_found')}</Alert>
        <Link href="/my-children" className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline">
          <ArrowLeft size={15} />
          {t('back_to_children')}
        </Link>
      </DashboardLayout>
    );
  }

  const balance = num(child.outstanding_balance);

  return (
    <DashboardLayout>
      <Link
        href="/my-children"
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-500 transition hover:text-brand-600"
      >
        <ArrowLeft size={15} />
        {t('back_to_children')}
      </Link>

      {/* Identity header */}
      <Card className="mb-5">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar name={child.full_name} src={child.photo_url} size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold text-ink-900">{child.full_name}</h1>
            <p className="mt-0.5 text-sm text-ink-500">
              {child.unique_key}
              {child.classroom_name && ` · ${child.classroom_name}`}
              {child.academic_year && ` · ${child.academic_year}`}
            </p>
          </div>
        </div>
      </Card>

      {/* Headline numbers */}
      <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={t('attendance')}
          value={`${child.attendance_rate.toFixed(0)}%`}
          icon={<CalendarCheck size={18} />}
          hint={`${child.days_present} ${t('present')} · ${child.days_absent} ${t('absent')}`}
        />
        <StatCard
          label={t('average')}
          value={child.overall_percentage !== null && child.overall_percentage !== undefined
            ? `${child.overall_percentage.toFixed(0)}%`
            : '—'}
          icon={<GraduationCap size={18} />}
          hint={`${child.marks.length} ${t('assessments')}`}
        />
        <StatCard
          label={t('balance')}
          value={money(balance)}
          icon={<Wallet size={18} />}
          hint={balance > 0 ? t('outstanding') : t('cleared')}
        />
        <StatCard
          label={t('incidents')}
          value={child.incidents.length}
          icon={<ShieldAlert size={18} />}
          hint={child.incidents.length === 0 ? t('clear') : t('review')}
        />
      </div>

      {/* Tabs */}
      <div className="mb-5 flex flex-wrap gap-2">
        {tabs.map(({ key, label, icon: Icon, count }) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={cn(
              'inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition',
              tab === key
                ? 'border-brand-300 bg-brand-50 text-brand-700'
                : 'border-ink-200 bg-white text-ink-600 hover:border-ink-300'
            )}
          >
            <Icon size={15} />
            {label}
            <span
              className={cn(
                'rounded-full px-1.5 py-0.5 text-2xs font-semibold',
                tab === key ? 'bg-brand-100 text-brand-700' : 'bg-ink-100 text-ink-500'
              )}
            >
              {count}
            </span>
          </button>
        ))}
      </div>

      {/* --- Attendance ---------------------------------------------------- */}
      {tab === 'attendance' && (
        <div className="space-y-5">
          {child.absences_by_subject.length > 0 && (
            <Card>
              <CardHeader
                title={t('missed_by_subject')}
                description={t('missed_by_subject_hint')}
              />
              <CardBody>
                <div className="flex flex-wrap gap-2">
                  {child.absences_by_subject.map((s) => (
                    <span
                      key={s.subject_name}
                      className="inline-flex items-center gap-1.5 rounded-full bg-ink-100 px-3 py-1 text-xs font-medium text-ink-700"
                    >
                      <BookOpen size={12} className="text-ink-400" />
                      {s.subject_name}
                      {s.absent > 0 && (
                        <span className="font-semibold text-danger-600">
                          {s.absent} {t('absent')}
                        </span>
                      )}
                      {s.late > 0 && (
                        <span className="text-warning-600">
                          {s.late} {t('late')}
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              </CardBody>
            </Card>
          )}

          <Card flush>
            <div className="border-b border-ink-100 p-5">
              <h2 className="text-sm font-semibold text-ink-900">{t('attendance_log')}</h2>
              <p className="mt-0.5 text-sm text-ink-500">{t('attendance_log_hint')}</p>
            </div>
            {child.attendance_log.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  icon={<CalendarCheck size={24} />}
                  title={t('no_attendance')}
                  description={t('no_attendance_hint')}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-ink-50 text-left text-2xs uppercase tracking-wide text-ink-500">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">{t('date')}</th>
                      <th className="px-4 py-2.5 font-semibold">{t('subject')}</th>
                      <th className="hidden px-4 py-2.5 font-semibold sm:table-cell">{t('class')}</th>
                      <th className="px-4 py-2.5 font-semibold">{t('status')}</th>
                      <th className="hidden px-4 py-2.5 font-semibold md:table-cell">{t('recorded')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-100">
                    {child.attendance_log.map((entry, i) => (
                      <tr key={i} className="hover:bg-ink-50/60">
                        <td className="whitespace-nowrap px-4 py-3 text-ink-800">
                          {formatDate(entry.date)}
                        </td>
                        <td className="px-4 py-3 font-medium text-ink-900">{entry.subject_name}</td>
                        <td className="hidden px-4 py-3 text-ink-600 sm:table-cell">
                          {entry.classroom_name || '—'}
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={statusTone(entry.status)} className="capitalize">
                            {entry.status}
                          </Badge>
                        </td>
                        <td className="hidden whitespace-nowrap px-4 py-3 text-2xs text-ink-500 md:table-cell">
                          {entry.recorded_at ? formatDateTime(entry.recorded_at) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* --- Report card ---------------------------------------------------- */}
      {tab === 'marks' && (
        <div className="space-y-5">
          <Card flush>
            <div className="border-b border-ink-100 p-5">
              <h2 className="text-sm font-semibold text-ink-900">{t('report_card')}</h2>
              <p className="mt-0.5 text-sm text-ink-500">{t('report_card_hint')}</p>
            </div>
            {child.subject_reports.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  icon={<GraduationCap size={24} />}
                  title={t('no_marks')}
                  description={t('no_marks_hint')}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-ink-50 text-left text-2xs uppercase tracking-wide text-ink-500">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">{t('subject')}</th>
                      <th className="px-4 py-2.5 font-semibold">{t('term')}</th>
                      <th className="hidden px-4 py-2.5 font-semibold sm:table-cell">{t('year')}</th>
                      <th className="px-4 py-2.5 text-right font-semibold">{t('score')}</th>
                      <th className="px-4 py-2.5 text-right font-semibold">%</th>
                      <th className="px-4 py-2.5 font-semibold">{t('standing')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-100">
                    {child.subject_reports.map((row, i) => (
                      <tr key={i} className="hover:bg-ink-50/60">
                        <td className="px-4 py-3 font-medium text-ink-900">{row.subject_name}</td>
                        <td className="px-4 py-3 text-ink-700">{row.term}</td>
                        <td className="hidden px-4 py-3 text-ink-600 sm:table-cell">{row.academic_year}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right text-ink-800">
                          {num(row.total_score)} / {num(row.total_max)}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-ink-900">
                          {row.percentage.toFixed(1)}%
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={standingTone(row.standing)} className="capitalize">
                            {row.standing}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {child.marks.length > 0 && (
            <Card flush>
              <div className="border-b border-ink-100 p-5">
                <h2 className="text-sm font-semibold text-ink-900">{t('all_assessments')}</h2>
                <p className="mt-0.5 text-sm text-ink-500">{t('all_assessments_hint')}</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-ink-50 text-left text-2xs uppercase tracking-wide text-ink-500">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">{t('date')}</th>
                      <th className="px-4 py-2.5 font-semibold">{t('subject')}</th>
                      <th className="px-4 py-2.5 font-semibold">{t('assessment')}</th>
                      <th className="px-4 py-2.5 text-right font-semibold">{t('score')}</th>
                      <th className="px-4 py-2.5 text-right font-semibold">%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-100">
                    {child.marks.map((mark, i) => (
                      <tr key={i} className="hover:bg-ink-50/60">
                        <td className="whitespace-nowrap px-4 py-3 text-ink-700">
                          {mark.date ? formatDate(mark.date) : '—'}
                        </td>
                        <td className="px-4 py-3 font-medium text-ink-900">{mark.subject_name}</td>
                        <td className="px-4 py-3 text-ink-700">
                          {mark.title || <span className="capitalize">{mark.type}</span>}
                          <span className="ml-1.5 text-2xs uppercase text-ink-400">{mark.term}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right text-ink-800">
                          {num(mark.score)} / {num(mark.max_score)}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-ink-900">
                          {mark.percentage.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* --- Report cards --------------------------------------------------- */}
      {tab === 'reports' && (
        <Card flush>
          <div className="border-b border-ink-100 p-5">
            <h2 className="text-sm font-semibold text-ink-900">{t('report_cards_title')}</h2>
            <p className="mt-0.5 text-sm text-ink-500">{t('report_cards_hint')}</p>
          </div>
          {cardBatches.length === 0 ? (
            <div className="p-5">
              <EmptyState
                icon={<FileCheck2 size={24} />}
                title={t('no_report_cards')}
                description={t('no_report_cards_hint')}
              />
            </div>
          ) : (
            <ul className="divide-y divide-ink-100">
              {cardBatches.map((b) => (
                <li key={b.id}>
                  <Link
                    href={`/my-children/${studentId}/report-cards/${b.id}`}
                    className="flex items-center justify-between gap-3 px-5 py-4 transition hover:bg-ink-50/60"
                  >
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                        <FileCheck2 size={16} />
                      </span>
                      <div>
                        <p className="font-medium text-ink-900">{b.title}</p>
                        <p className="text-xs text-ink-500">
                          {b.classroom_name} · {b.term} · {b.academic_year}
                          {b.published_at && ` · ${formatDate(b.published_at)}`}
                        </p>
                      </div>
                    </div>
                    <span className="text-sm font-medium text-brand-600">{t('view_card')}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {/* --- Fees ------------------------------------------------------------ */}
      {tab === 'fees' && (
        <div className="space-y-5">
          <Card>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <p className="text-2xs uppercase tracking-wide text-ink-500">{t('billed')}</p>
                <p className="mt-1 text-lg font-bold text-ink-900">{money(child.total_billed)}</p>
              </div>
              <div>
                <p className="text-2xs uppercase tracking-wide text-ink-500">{t('paid')}</p>
                <p className="mt-1 text-lg font-bold text-success-700">{money(child.total_paid)}</p>
              </div>
              <div>
                <p className="text-2xs uppercase tracking-wide text-ink-500">{t('balance')}</p>
                <p
                  className={cn(
                    'mt-1 text-lg font-bold',
                    balance > 0 ? 'text-danger-600' : balance < 0 ? 'text-brand-600' : 'text-success-700'
                  )}
                >
                  {balance < 0 ? money(Math.abs(balance)) : money(balance)}
                </p>
                <p className="mt-0.5 text-2xs text-ink-500">
                  {balance > 0 ? t('you_owe') : balance < 0 ? t('school_owes') : t('cleared')}
                </p>
              </div>
            </div>
          </Card>

          <Card flush>
            <div className="border-b border-ink-100 p-5">
              <h2 className="text-sm font-semibold text-ink-900">{t('fee_lines')}</h2>
              <p className="mt-0.5 text-sm text-ink-500">{t('fee_lines_hint')}</p>
            </div>
            {child.fee_lines.length === 0 ? (
              <div className="p-5">
                <EmptyState icon={<Wallet size={24} />} title={t('no_fees')} description={t('no_fees_hint')} />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-ink-50 text-left text-2xs uppercase tracking-wide text-ink-500">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">{t('fee_type')}</th>
                      <th className="px-4 py-2.5 font-semibold">{t('term')}</th>
                      <th className="hidden px-4 py-2.5 font-semibold sm:table-cell">{t('year')}</th>
                      <th className="px-4 py-2.5 text-right font-semibold">{t('billed')}</th>
                      <th className="px-4 py-2.5 text-right font-semibold">{t('paid')}</th>
                      <th className="px-4 py-2.5 text-right font-semibold">{t('balance')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-100">
                    {child.fee_lines.map((line, i) => {
                      const lineBalance = num(line.balance);
                      return (
                        <tr key={i} className="hover:bg-ink-50/60">
                          <td className="px-4 py-3 font-medium text-ink-900">
                            {line.description || t('school_fees')}
                          </td>
                          <td className="px-4 py-3 text-ink-700">{line.term}</td>
                          <td className="hidden px-4 py-3 text-ink-600 sm:table-cell">{line.academic_year}</td>
                          <td className="whitespace-nowrap px-4 py-3 text-right text-ink-800">
                            {money(line.billed)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right text-success-700">
                            {money(line.paid)}
                          </td>
                          <td
                            className={cn(
                              'whitespace-nowrap px-4 py-3 text-right font-semibold',
                              lineBalance > 0 ? 'text-danger-600' : 'text-success-700'
                            )}
                          >
                            {lineBalance > 0 ? money(lineBalance) : t('cleared')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card flush>
            <div className="border-b border-ink-100 p-5">
              <h2 className="text-sm font-semibold text-ink-900">{t('receipts')}</h2>
              <p className="mt-0.5 text-sm text-ink-500">{t('receipts_hint')}</p>
            </div>
            {child.payments.length === 0 ? (
              <div className="p-5">
                <EmptyState icon={<Wallet size={24} />} title={t('no_payments')} description={t('no_payments_hint')} />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-ink-50 text-left text-2xs uppercase tracking-wide text-ink-500">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">{t('date')}</th>
                      <th className="px-4 py-2.5 font-semibold">{t('fee_type')}</th>
                      <th className="px-4 py-2.5 text-right font-semibold">{t('amount')}</th>
                      <th className="hidden px-4 py-2.5 font-semibold sm:table-cell">{t('method')}</th>
                      <th className="hidden px-4 py-2.5 font-semibold md:table-cell">{t('reference')}</th>
                      <th className="hidden px-4 py-2.5 font-semibold lg:table-cell">{t('received_by')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-100">
                    {child.payments.map((p, i) => (
                      <tr key={i} className="hover:bg-ink-50/60">
                        <td className="whitespace-nowrap px-4 py-3 text-ink-700">
                          {p.payment_date ? formatDate(p.payment_date) : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-ink-900">
                            {p.fee_description || t('school_fees')}
                          </p>
                          <p className="text-2xs text-ink-500">
                            {p.term}
                            {p.academic_year && ` · ${p.academic_year}`}
                          </p>
                          {p.note && <p className="mt-0.5 text-2xs italic text-ink-500">{p.note}</p>}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-semibold text-success-700">
                          {money(p.amount)}
                        </td>
                        <td className="hidden px-4 py-3 capitalize text-ink-700 sm:table-cell">
                          {p.method || '—'}
                        </td>
                        <td className="hidden px-4 py-3 text-ink-600 md:table-cell">
                          {p.reference || '—'}
                        </td>
                        <td className="hidden px-4 py-3 text-ink-600 lg:table-cell">
                          {p.received_by || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* --- Discipline ------------------------------------------------------ */}
      {tab === 'discipline' && (
        <Card flush>
          <div className="border-b border-ink-100 p-5">
            <h2 className="text-sm font-semibold text-ink-900">{t('discipline_record')}</h2>
            <p className="mt-0.5 text-sm text-ink-500">{t('discipline_record_hint')}</p>
          </div>
          {child.incidents.length === 0 ? (
            <div className="p-5">
              <EmptyState
                icon={<ShieldAlert size={24} />}
                title={t('no_incidents')}
                description={t('no_incidents_hint')}
              />
            </div>
          ) : (
            <ul className="divide-y divide-ink-100">
              {child.incidents.map((incident, i) => (
                <li key={i} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={severityTone(incident.severity)} className="capitalize">
                          {incident.severity || t('noted')}
                        </Badge>
                        <span className="text-2xs text-ink-500">
                          {incident.date ? formatDate(incident.date) : '—'}
                        </span>
                        {incident.classroom_name && (
                          <span className="text-2xs text-ink-500">· {incident.classroom_name}</span>
                        )}
                        {incident.subject_name && (
                          <span className="text-2xs text-ink-500">· {incident.subject_name}</span>
                        )}
                      </div>
                      <p className="mt-2 text-sm text-ink-800">{incident.description}</p>
                      {incident.action_taken && (
                        <p className="mt-1.5 text-sm text-ink-600">
                          <span className="font-medium text-ink-700">{t('action_taken')}: </span>
                          {incident.action_taken}
                        </p>
                      )}
                      {incident.reported_by && (
                        <p className="mt-1.5 text-2xs text-ink-500">
                          {t('reported_by')} {incident.reported_by}
                        </p>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </DashboardLayout>
  );
}
