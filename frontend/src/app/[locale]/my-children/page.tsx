'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  CalendarCheck,
  Wallet,
  ShieldAlert,
  Baby,
  KeyRound,
  History,
  BookOpen,
  ChevronRight,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { Link } from '@/i18n/routing';
import { api } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/dates';
import { PushOptIn } from '@/components/PushOptIn';
import { Card, Avatar, Badge, Alert, LoadingState, EmptyState } from '@/components/ui';
import type { ParentChild } from '@/lib/types';

function formatMoney(value: string | number): string {
  const amount = typeof value === 'string' ? parseFloat(value) : value;
  if (!Number.isFinite(amount)) return 'RWF 0';
  return `RWF ${amount.toLocaleString()}`;
}

function attendanceTone(rate: number): 'success' | 'warning' | 'danger' {
  if (rate >= 90) return 'success';
  if (rate >= 75) return 'warning';
  return 'danger';
}

/**
 * Parent portal.
 *
 * Shows only the children linked to the signed-in guardian, with the three
 * things families actually ask about: attendance, fees, and discipline.
 */
export default function MyChildrenPage() {
  const t = useTranslations('parent');
  const [children, setChildren] = useState<ParentChild[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api<ParentChild[]>('/parents/me/children')
      .then(setChildren)
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('title')}</h1>
          <p className="page-subtitle">{t('subtitle')}</p>
        </div>
      </div>

      {error && (
        <Alert tone="danger" className="mb-5">
          {error}
        </Alert>
      )}

      {/* Turn school alerts on or off for this device. */}
      <div className="mb-5">
        <PushOptIn />
      </div>

      {loading ? (
        <Card>
          <LoadingState label="Loading your children…" />
        </Card>
      ) : children.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Baby size={26} />}
            title={t('no_children')}
            description={t('no_children_hint')}
          />
        </Card>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {children.map((child) => {
            const balance =
              typeof child.outstanding_balance === 'string'
                ? parseFloat(child.outstanding_balance)
                : child.outstanding_balance;

            return (
              <Card key={child.student_id} flush>
                <Link
                  href={`/my-children/${child.student_id}`}
                  className="flex items-center gap-4 border-b border-ink-100 p-5 transition hover:bg-ink-50/70"
                >
                  <Avatar name={child.full_name} src={child.photo_url} size="lg" />
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-lg font-semibold text-ink-900">
                      {child.full_name}
                    </h2>
                    <p className="mt-0.5 truncate text-sm text-ink-500">
                      {child.unique_key}
                      {child.classroom_name && ` · ${child.classroom_name}`}
                      {child.academic_year && ` · ${child.academic_year}`}
                    </p>
                    <span className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-brand-600">
                      {t('view_full_record')}
                      <ChevronRight size={13} />
                    </span>
                  </div>
                </Link>

                <div className="grid grid-cols-3 divide-x divide-ink-100">
                  <div className="p-4 text-center">
                    <CalendarCheck
                      size={18}
                      className="mx-auto mb-1.5 text-brand-500"
                      aria-hidden
                    />
                    <p className="text-lg font-bold text-ink-900">
                      {child.attendance_rate.toFixed(0)}%
                    </p>
                    <p className="text-2xs text-ink-500">{t('attendance')}</p>
                    <Badge tone={attendanceTone(child.attendance_rate)} className="mt-1.5">
                      {child.attendance_rate >= 90
                        ? t('good')
                        : child.attendance_rate >= 75
                        ? t('watch')
                        : t('low')}
                    </Badge>
                  </div>

                  <div className="p-4 text-center">
                    <Wallet size={18} className="mx-auto mb-1.5 text-amber-500" aria-hidden />
                    <p className="text-lg font-bold text-ink-900">{formatMoney(balance)}</p>
                    <p className="text-2xs text-ink-500">{t('balance')}</p>
                    <Badge tone={balance > 0 ? 'warning' : 'success'} className="mt-1.5">
                      {balance > 0 ? t('outstanding') : t('cleared')}
                    </Badge>
                  </div>

                  <div className="p-4 text-center">
                    <ShieldAlert
                      size={18}
                      className="mx-auto mb-1.5 text-rose-500"
                      aria-hidden
                    />
                    <p className="text-lg font-bold text-ink-900">{child.open_incidents}</p>
                    <p className="text-2xs text-ink-500">{t('incidents')}</p>
                    <Badge
                      tone={child.open_incidents === 0 ? 'success' : 'warning'}
                      className="mt-1.5"
                    >
                      {child.open_incidents === 0 ? t('clear') : t('review')}
                    </Badge>
                  </div>
                </div>

                {/* Missed lessons, broken down by subject. */}
                {child.absences_by_subject.length > 0 && (
                  <div className="border-t border-ink-100 p-5">
                    <p className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-ink-700">
                      <BookOpen size={15} className="text-ink-400" />
                      {t('missed_by_subject')}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {child.absences_by_subject.map((s) => (
                        <span
                          key={s.subject_name}
                          className="inline-flex items-center gap-1.5 rounded-full bg-ink-100 px-3 py-1 text-xs font-medium text-ink-700"
                        >
                          {s.subject_name}
                          <span className="font-semibold text-danger-600">
                            {s.absent} {t('absent')}
                          </span>
                          {s.late > 0 && (
                            <span className="text-warning-600">{s.late} {t('late')}</span>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* The most recent register lines, exactly as recorded. */}
                {child.recent_attendance.length > 0 && (
                  <div className="border-t border-ink-100 p-5">
                    <p className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-ink-700">
                      <History size={15} className="text-ink-400" />
                      {t('recent_attendance')}
                    </p>
                    <ul className="space-y-2">
                      {child.recent_attendance.slice(0, 5).map((entry, i) => (
                        <li
                          key={i}
                          className="flex items-center justify-between gap-3 text-sm"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-ink-800">
                              {entry.subject_name}
                            </p>
                            <p className="text-2xs text-ink-500">
                              {formatDate(entry.date)}
                              {entry.recorded_at &&
                                ` · ${t('recorded')} ${formatDateTime(entry.recorded_at)}`}
                            </p>
                          </div>
                          <Badge
                            tone={
                              entry.status === 'present'
                                ? 'success'
                                : entry.status === 'absent'
                                ? 'danger'
                                : entry.status === 'late'
                                ? 'warning'
                                : 'neutral'
                            }
                            className="capitalize"
                          >
                            {entry.status}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Alert tone="info" title={t('add_child')} className="mt-6">
        <span className="flex items-start gap-1.5">
          <KeyRound size={14} className="mt-0.5 shrink-0" />
          {t('add_child_hint')}
        </span>
      </Alert>
    </DashboardLayout>
  );
}
