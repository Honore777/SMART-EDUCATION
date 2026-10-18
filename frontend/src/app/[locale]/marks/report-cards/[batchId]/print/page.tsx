'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { ArrowLeft, Printer } from 'lucide-react';
import { api } from '@/lib/api';
import { ReportCard } from '@/components/ReportCard';
import type { CardContext, CardStudent } from '@/components/ReportCard';
import { Alert, Button, Select, LoadingState } from '@/components/ui';

interface CardsResponse extends CardContext {
  batch_id: number;
  cards: CardStudent[];
}

/**
 * Print view: one report card per student, each on its own page. Pick a single
 * student or print the whole class — the toolbar hides itself on paper.
 */
export default function PrintCardsPage() {
  const t = useTranslations('report_card');
  const params = useParams();
  const searchParams = useSearchParams();
  const batchId = params?.batchId as string;
  const [data, setData] = useState<CardsResponse | null>(null);
  const [error, setError] = useState('');
  const [student, setStudent] = useState(searchParams?.get('student') ?? '');

  useEffect(() => {
    if (!batchId) return;
    api<CardsResponse>(`/marks/batches/${batchId}/cards`)
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, [batchId]);

  const cards = useMemo(
    () => (data?.cards ?? []).filter((c) => !student || String(c.student_id) === student),
    [data, student]
  );

  if (error) {
    return (
      <div className="mx-auto max-w-3xl p-8">
        <Alert tone="danger">{error}</Alert>
        <Link href="/marks/report-cards" className="mt-4 inline-flex items-center gap-1.5 text-sm text-brand-600 hover:underline">
          <ArrowLeft size={14} /> {t('back')}
        </Link>
      </div>
    );
  }
  if (!data) return <div className="p-14"><LoadingState /></div>;

  return (
    <div className="min-h-screen bg-ink-100 py-8 print:bg-white print:p-0">
      <div className="mx-auto mb-6 flex max-w-3xl flex-wrap items-center justify-between gap-3 px-4 print:hidden">
        <Link href="/marks/report-cards" className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900">
          <ArrowLeft size={14} /> {t('back')}
        </Link>
        <div className="flex items-center gap-3">
          <Select value={student} onChange={(e) => setStudent(e.target.value)} className="w-56 bg-white">
            <option value="">{t('all_students', { count: data.cards.length })}</option>
            {data.cards.map((c) => (
              <option key={c.student_id} value={c.student_id}>{c.student_name}</option>
            ))}
          </Select>
          <Button onClick={() => window.print()} icon={<Printer size={15} />}>
            {t('print')}
          </Button>
        </div>
      </div>

      <div className="space-y-8 px-4 print:space-y-0 print:px-0">
        {cards.map((card, i) => (
          <div key={card.student_id} style={i < cards.length - 1 ? { breakAfter: 'page' } : undefined}>
            <ReportCard card={card} context={data} />
          </div>
        ))}
      </div>
    </div>
  );
}
