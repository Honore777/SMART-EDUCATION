'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { roleLabel } from '@/lib/navigation';
import { PushOptIn } from '@/components/PushOptIn';
import { Avatar, Badge, Card, CardBody } from '@/components/ui';
import type { SchoolSettings } from '@/lib/types';
import {
  Users,
  GraduationCap,
  CalendarCheck,
  Wallet,
  Package,
  BookOpen,
  AlertTriangle,
  MapPin,
  Phone,
  Mail,
  ClipboardList,
} from 'lucide-react';

export default function DashboardPage() {
  const t = useTranslations('dashboard');
  const [stats, setStats] = useState<any>(null);
  const [school, setSchool] = useState<SchoolSettings | null>(null);
  const [unassignedClasses, setUnassignedClasses] = useState<string[]>([]);
  const [error, setError] = useState('');
  const user = useAuthStore((s) => s.user);
  const role = user?.role;

  useEffect(() => {
    api('/dashboard/stats')
      .then(setStats)
      .catch((err) => setError(err.message));

    // The school profile powers the header card; staff roles can all read it,
    // and a failure simply means no card rather than a broken page.
    api<SchoolSettings>('/schools/me')
      .then(setSchool)
      .catch(() => setSchool(null));
  }, []);

  // Setup reminder: classes with no subject+teacher assignment block
  // attendance and marks entirely.
  useEffect(() => {
    if (role !== 'owner' && role !== 'admin') return;
    Promise.all([
      api<any[]>('/academic/classrooms'),
      api<any>('/academic/years/active')
        .then((y) => api<any[]>(`/academic/assignments?academic_year=${encodeURIComponent(y.academic_year)}`))
        .catch(() => []),
    ])
      .then(([rooms, assigns]) => {
        const covered = new Set((assigns || []).map((a: any) => a.classroom_id));
        setUnassignedClasses(
          (rooms || []).filter((r: any) => !covered.has(r.id)).map((r: any) => r.name)
        );
      })
      .catch(() => undefined);
  }, [role]);

  // Only render what the backend actually sent — fields outside this role's
  // remit are omitted rather than zeroed, so a head of class is never shown
  // the school's fee collection or stock levels.
  const cards = [
    { key: 'students', value: stats?.total_students, icon: Users, render: (v: number) => v },
    { key: 'teachers', value: stats?.total_teachers, icon: GraduationCap, render: (v: number) => v },
    { key: 'attendance', value: stats?.attendance_rate, icon: CalendarCheck, render: (v: number) => `${v}%` },
    { key: 'fee_collection', value: stats?.fee_collection_rate, icon: Wallet, render: (v: number) => `${v}%` },
    { key: 'low_stock', value: stats?.low_stock_items, icon: Package, render: (v: number) => v },
    { key: 'overdue_books', value: stats?.overdue_books, icon: BookOpen, render: (v: number) => v },
    { key: 'discipline', value: stats?.discipline_incidents, icon: AlertTriangle, render: (v: number) => v },
  ].filter((c) => c.value !== null && c.value !== undefined);

  const contact = [
    school?.address && { icon: MapPin, text: school.address },
    school?.phone && { icon: Phone, text: school.phone },
    school?.email && { icon: Mail, text: school.email },
  ].filter(Boolean) as { icon: typeof MapPin; text: string }[];

  return (
    <DashboardLayout>
      {school && (
        <Card className="mb-6">
          <CardBody className="flex flex-wrap items-center gap-4 sm:gap-5">
            <Avatar name={school.name} src={school.logo_url} size="xl" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="truncate text-xl font-bold text-ink-900 sm:text-2xl">
                  {school.name}
                </h1>
                <Badge tone="brand">{roleLabel(role)}</Badge>
              </div>
              {contact.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-500">
                  {contact.map(({ icon: Icon, text }) => (
                    <span key={text} className="inline-flex items-center gap-1.5">
                      <Icon size={13} className="text-ink-400" />
                      {text}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </CardBody>
        </Card>
      )}

      <h1 className="mb-2 text-2xl font-bold">{t('welcome')}</h1>
      <p className="mb-6 text-slate-500">
        {roleLabel(role)}
        {stats?.scope === 'classes' && stats.scope_label && (
          <span className="ml-2 inline-flex items-center rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
            {stats.scope_label}
          </span>
        )}
      </p>

      {error && <p className="mb-4 text-danger">{error}</p>}

      <div className="mb-6 empty:hidden">
        <PushOptIn />
      </div>

      {unassignedClasses.length > 0 && (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-warning-100 bg-warning-50 px-4 py-3.5">
          <ClipboardList size={20} className="mt-0.5 shrink-0 text-warning-600" />
          <div>
            <p className="text-sm font-semibold text-warning-700">
              {t('setup_title')}
            </p>
            <p className="mt-0.5 text-sm text-warning-700">
              {t('setup_body', { classes: unassignedClasses.join(', ') })}
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.key} className="card flex items-center gap-4">
              <div className="rounded-lg bg-primary-100 p-3 text-primary-700">
                <Icon size={24} />
              </div>
              <div>
                <p className="text-sm text-slate-500">{t(c.key)}</p>
                <p className="text-2xl font-bold">{c.render(c.value)}</p>
              </div>
            </div>
          );
        })}
      </div>
    </DashboardLayout>
  );
}
