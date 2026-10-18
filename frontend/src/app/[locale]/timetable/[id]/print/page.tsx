'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { ArrowLeft, Coffee, Printer } from 'lucide-react';
import { api } from '@/lib/api';
import { Alert, Button, LoadingState } from '@/components/ui';
import type { SchoolSettings } from '@/lib/types';

interface Timetable {
  id: number; classroom_id: number; classroom_name: string | null;
  name: string; term: string; academic_year: string;
  days_per_week: number; slots_per_day: number;
}
interface Slot { id: number; day: number; slot_index: number; subject_name: string | null; teacher_name: string | null }
interface SlotTime { index: number; start: string; end: string; is_break: boolean; label: 'lesson' | 'break' | 'lunch' }
interface TimetableDetail extends Timetable {
  slots: Slot[]; slot_times: SlotTime[];
}

const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/**
 * Printable class timetable: school letterhead, the named grid, one page.
 * Toolbar hides itself on paper via print:hidden.
 */
export default function PrintTimetablePage() {
  const t = useTranslations('timetable');
  const params = useParams();
  const id = params?.id as string;
  const [data, setData] = useState<TimetableDetail | null>(null);
  const [school, setSchool] = useState<SchoolSettings | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!id) return;
    Promise.all([
      api<TimetableDetail>(`/timetables/${id}`),
      api<SchoolSettings>('/schools/me'),
    ]).then(([tt, s]) => { setData(tt); setSchool(s); })
      .catch((e: Error) => setError(e.message));
  }, [id]);

  const slotMap = useMemo(() => {
    const m = new Map<string, Slot>();
    data?.slots.forEach((s) => m.set(`${s.day}:${s.slot_index}`, s));
    return m;
  }, [data]);

  if (error) {
    return (
      <div className="mx-auto max-w-3xl p-8">
        <Alert tone="danger">{error}</Alert>
        <Link href="/timetable" className="mt-4 inline-flex items-center gap-1.5 text-sm text-brand-600 hover:underline">
          <ArrowLeft size={14} /> {t('back')}
        </Link>
      </div>
    );
  }
  if (!data) return <div className="p-14"><LoadingState /></div>;

  const days = t.raw('days') as Record<string, string> | undefined;
  const dayName = (i: number) => days?.[DAY_KEYS[i]] ?? DAY_KEYS[i];
  const contact = [
    school?.district, school?.address,
    [school?.phone, school?.phone_alt].filter(Boolean).join(' · ') || null,
    school?.email,
  ].filter(Boolean).join(' · ');

  return (
    <div className="min-h-screen bg-ink-100 py-8 print:bg-white print:p-0">
      <div className="mx-auto mb-6 flex max-w-5xl items-center justify-between px-4 print:hidden">
        <Link href="/timetable" className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900">
          <ArrowLeft size={14} /> {t('back')}
        </Link>
        <Button onClick={() => window.print()} icon={<Printer size={15} />}>{t('print')}</Button>
      </div>

      <div className="mx-auto max-w-5xl bg-white p-8 shadow-card print:shadow-none">
        {/* letterhead */}
        <div className="mb-6 flex items-center gap-4 border-b-2 border-ink-900 pb-4">
          {school?.logo_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={school.logo_url} alt="" className="h-16 w-16 rounded-lg object-contain" />
          )}
          <div className="flex-1">
            <h1 className="font-display text-xl font-bold uppercase tracking-wide text-ink-900">{school?.name}</h1>
            {school?.motto && <p className="text-xs italic text-ink-500">{school.motto}</p>}
            {contact && <p className="mt-0.5 text-xs text-ink-500">{contact}</p>}
          </div>
          <div className="text-right">
            <p className="text-sm font-bold text-ink-900">{data.name}</p>
            <p className="text-xs text-ink-500">{data.classroom_name} · {data.term} · {data.academic_year}</p>
          </div>
        </div>

        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className="border border-ink-200 bg-ink-50 p-2 text-left text-xs font-bold uppercase text-ink-500">{t('time_col')}</th>
              {Array.from({ length: data.days_per_week }, (_, d) => (
                <th key={d} className="border border-ink-200 bg-ink-50 p-2 text-center text-xs font-bold uppercase text-ink-700">{dayName(d)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.slot_times.map((st) => (
              <tr key={st.index}>
                <td className="border border-ink-200 p-2 text-xs font-medium text-ink-600">
                  {st.start}–{st.end}
                </td>
                {Array.from({ length: data.days_per_week }, (_, d) => {
                  const slot = slotMap.get(`${d}:${st.index}`);
                  return (
                    <td key={d} className={st.is_break ? 'border border-ink-200 bg-ink-50 p-2 text-center' : 'border border-ink-200 p-2 text-center'}>
                      {st.is_break ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-ink-400">
                          <Coffee size={11} /> {t(st.label === 'lesson' ? 'break' : st.label)}
                        </span>
                      ) : slot ? (
                        <>
                          <p className="text-xs font-bold text-ink-900">{slot.subject_name}</p>
                          <p className="text-[11px] text-ink-500">{slot.teacher_name}</p>
                        </>
                      ) : (
                        <span className="text-ink-200">—</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-8 flex justify-between text-xs text-ink-500">
          <div>
            <p className="mb-6">{t('sig_class')}</p>
            <p className="border-t border-ink-300 pt-1">{t('signature')}</p>
          </div>
          <div className="text-right">
            <p className="mb-6">{school?.headteacher_name || t('sig_head')}</p>
            <p className="border-t border-ink-300 pt-1">{t('signature')}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
