'use client';

import { useTranslations } from 'next-intl';
import { Avatar } from '@/components/ui';
import { cn } from '@/lib/cn';

export interface CardSubject {
  subject_id: number;
  subject_name: string;
  quiz: number | null;
  test: number | null;
  exam: number | null;
  percentage: number | null;
  missing_events: string[];
  /** This subject's % in each earlier published report, aligned with `periods`. */
  period_results?: (number | null)[];
}

export interface CardStudent {
  student_id: number;
  student_name: string;
  student_key: string;
  photo_url?: string | null;
  rank: number | null;
  average: number | null;
  standing: string;
  subjects: CardSubject[];
  /** Overall average per earlier published report, aligned with `periods`. */
  period_averages?: (number | null)[];
  /** Mean of all period averages including this report — the annual figure. */
  combined_average?: number | null;
  combined_rank?: number | null;
}

export interface CardPeriod {
  batch_id: number;
  title: string;
  term: string;
  published_at?: string | null;
}

export interface CardContext {
  title: string;
  term: string;
  academic_year: string;
  classroom_name: string;
  weights: Record<string, number>;
  class_average: number | null;
  students_total: number;
  periods?: CardPeriod[];
  school_name?: string | null;
  school_logo_url?: string | null;
  school_address?: string | null;
  school_phone?: string | null;
  school_phone_alt?: string | null;
  school_email?: string | null;
  school_district?: string | null;
  school_motto?: string | null;
  school_headteacher?: string | null;
}

const pct = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : `${v}%`;

const mean = (values: (number | null | undefined)[]) => {
  const known = values.filter((v): v is number => v !== null && v !== undefined);
  return known.length ? Math.round((known.reduce((a, b) => a + b, 0) / known.length) * 100) / 100 : null;
};

/**
 * The printable report card — one per student. Designed for A4 portrait: the
 * print page stacks these with a page break between each. When earlier
 * report batches were published for the same class and year, each appears as
 * a period column and the card gains an annual average and rank.
 */
export function ReportCard({
  card,
  context,
  className,
}: {
  card: CardStudent;
  context: CardContext;
  className?: string;
}) {
  const t = useTranslations('report_card');
  const tm = useTranslations('marks');

  const periods = context.periods ?? [];
  const cumulative = periods.length > 0;

  const contact = [
    context.school_district,
    context.school_address,
    [context.school_phone, context.school_phone_alt].filter(Boolean).join(' · ') || null,
    context.school_email,
  ].filter(Boolean).join('  ·  ');

  // Per-subject annual %: mean of its period results plus this report's.
  const subjectAnnual = (s: CardSubject) =>
    mean([...(s.period_results ?? []), s.percentage]);

  return (
    <div
      className={cn(
        'report-card mx-auto w-full max-w-3xl rounded-2xl border border-ink-200 bg-white p-8 text-ink-900 print:max-w-none print:rounded-none print:border-0 print:p-0',
        className
      )}
    >
      {/* School letterhead */}
      <div className="border-b-2 border-ink-900 pb-4">
        <div className="flex items-start gap-4">
          {context.school_logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={context.school_logo_url} alt="" className="h-16 w-16 rounded-lg object-contain" />
          ) : null}
          <div className="min-w-0 flex-1">
            <h2 className="text-xl font-bold uppercase tracking-wide">
              {context.school_name || t('school_fallback')}
            </h2>
            {context.school_motto && (
              <p className="text-xs italic text-ink-500">“{context.school_motto}”</p>
            )}
            {contact && <p className="mt-1 text-xs text-ink-500">{contact}</p>}
          </div>
          <div className="text-right text-sm font-semibold leading-tight">
            <p>{context.title}</p>
            <p className="font-normal text-ink-500">{context.term} · {context.academic_year}</p>
          </div>
        </div>
        <p className="mt-2 text-center text-xs font-semibold uppercase tracking-[0.2em] text-ink-500">
          {t('heading')}
        </p>
      </div>

      {/* Student block */}
      <div className="mt-5 flex items-center gap-4">
        <Avatar name={card.student_name} src={card.photo_url} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold">{card.student_name}</p>
          <p className="text-sm text-ink-500">
            {card.student_key} · {context.classroom_name}
          </p>
        </div>
        <div className={cn('grid gap-2 text-center', cumulative ? 'grid-cols-4' : 'grid-cols-3')}>
          <div className="rounded-lg border border-ink-200 px-3 py-2">
            <p className="text-xs uppercase tracking-wide text-ink-500">{t('rank')}</p>
            <p className="text-lg font-bold tabular-nums">
              {card.rank ?? '—'}
              {card.rank !== null && <span className="text-xs font-normal text-ink-400">/{context.students_total}</span>}
            </p>
          </div>
          <div className="rounded-lg border border-ink-200 px-3 py-2">
            <p className="text-xs uppercase tracking-wide text-ink-500">{t('average')}</p>
            <p className="text-lg font-bold tabular-nums">{pct(card.average)}</p>
          </div>
          {cumulative && (
            <>
              <div className="rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 print:bg-transparent">
                <p className="text-xs uppercase tracking-wide text-brand-700 print:text-ink-500">{t('annual_average')}</p>
                <p className="text-lg font-bold tabular-nums">{pct(card.combined_average)}</p>
              </div>
              <div className="rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 print:bg-transparent">
                <p className="text-xs uppercase tracking-wide text-brand-700 print:text-ink-500">{t('annual_rank')}</p>
                <p className="text-lg font-bold tabular-nums">
                  {card.combined_rank ?? '—'}
                  {card.combined_rank !== null && card.combined_rank !== undefined && (
                    <span className="text-xs font-normal text-ink-400">/{context.students_total}</span>
                  )}
                </p>
              </div>
            </>
          )}
          {!cumulative && (
            <div className="rounded-lg border border-ink-200 px-3 py-2">
              <p className="text-xs uppercase tracking-wide text-ink-500">{t('class_average')}</p>
              <p className="text-lg font-bold tabular-nums">{pct(context.class_average)}</p>
            </div>
          )}
        </div>
      </div>

      {/* Subjects */}
      <table className="mt-6 w-full border-collapse text-sm">
        <thead>
          <tr className="border-b-2 border-ink-900 text-left">
            <th className="py-2 pr-4 font-semibold">{t('subject')}</th>
            <th className="py-2 px-2 text-right font-semibold">
              {tm('type_quiz')}
              <span className="block text-[10px] font-normal text-ink-400">{context.weights.quiz}%</span>
            </th>
            <th className="py-2 px-2 text-right font-semibold">
              {tm('type_test')}
              <span className="block text-[10px] font-normal text-ink-400">{context.weights.test}%</span>
            </th>
            <th className="py-2 px-2 text-right font-semibold">
              {tm('type_exam')}
              <span className="block text-[10px] font-normal text-ink-400">{context.weights.exam}%</span>
            </th>
            <th className="py-2 pl-3 text-right font-semibold">{t('total')}</th>
            {periods.map((p) => (
              <th key={p.batch_id} className="py-2 pl-3 text-right font-semibold">
                <span className="block max-w-[70px] truncate text-[10px] font-normal leading-tight text-ink-400" title={p.title}>
                  {p.title}
                </span>
              </th>
            ))}
            {cumulative && (
              <th className="py-2 pl-3 text-right font-semibold">{t('annual')}</th>
            )}
          </tr>
        </thead>
        <tbody>
          {card.subjects.map((s) => (
            <tr key={s.subject_id} className="border-b border-ink-200 align-top">
              <td className="py-2 pr-4">
                <p className="font-medium">{s.subject_name}</p>
                {s.missing_events.length > 0 && (
                  <p className="text-xs text-danger-600">
                    {t('missing')}: {s.missing_events.join(', ')}
                  </p>
                )}
              </td>
              <td className="py-2 px-2 text-right tabular-nums">{pct(s.quiz)}</td>
              <td className="py-2 px-2 text-right tabular-nums">{pct(s.test)}</td>
              <td className="py-2 px-2 text-right tabular-nums">{pct(s.exam)}</td>
              <td className="py-2 pl-3 text-right font-bold tabular-nums">{pct(s.percentage)}</td>
              {(s.period_results ?? periods.map(() => null)).map((v, i) => (
                <td key={i} className="py-2 pl-3 text-right tabular-nums text-ink-500">{pct(v)}</td>
              ))}
              {cumulative && (
                <td className="py-2 pl-3 text-right font-bold tabular-nums">{pct(subjectAnnual(s))}</td>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-ink-900">
            <td className="py-2 font-bold">{t('overall')}</td>
            <td colSpan={3} />
            <td className="py-2 pl-3 text-right text-base font-bold tabular-nums">{pct(card.average)}</td>
            {(card.period_averages ?? periods.map(() => null)).map((v, i) => (
              <td key={i} className="py-2 pl-3 text-right tabular-nums text-ink-500">{pct(v)}</td>
            ))}
            {cumulative && (
              <td className="py-2 pl-3 text-right text-base font-bold tabular-nums">
                {pct(card.combined_average)}
              </td>
            )}
          </tr>
        </tfoot>
      </table>

      {/* Signatures */}
      <div className="mt-10 grid grid-cols-2 gap-8 text-sm">
        <div>
          <p className="mb-6 text-ink-500">
            {t('head_signature')}
            {context.school_headteacher && (
              <span className="mt-1 block font-medium text-ink-900">{context.school_headteacher}</span>
            )}
          </p>
          <div className="border-b border-ink-400" />
        </div>
        <div>
          <p className="mb-6 text-ink-500">{t('date')}</p>
          <div className="border-b border-ink-400" />
        </div>
      </div>
    </div>
  );
}
