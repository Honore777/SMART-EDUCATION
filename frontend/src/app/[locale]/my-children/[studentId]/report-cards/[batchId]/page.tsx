'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { ArrowLeft, Printer } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api } from '@/lib/api';
import { ReportCard } from '@/components/ReportCard';
import type { CardContext, CardStudent } from '@/components/ReportCard';
import { Alert, Button, LoadingState } from '@/components/ui';

interface CardResponse extends CardContext {
  batch_id: number;
  card: CardStudent;
}

/** One child's report card, exactly as the school prints it. */
export default function ParentCardPage() {
  const t = useTranslations('report_card');
  const tp = useTranslations('parent');
  const params = useParams();
  const studentId = params?.studentId as string;
  const batchId = params?.batchId as string;
  const [data, setData] = useState<CardResponse | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!batchId || !studentId) return;
    api<CardResponse>(`/marks/batches/${batchId}/cards/${studentId}`)
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, [batchId, studentId]);

  return (
    <DashboardLayout>
      <div className="mb-5 flex items-center justify-between print:hidden">
        <Link
          href={`/my-children/${studentId}`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-500 transition hover:text-brand-600"
        >
          <ArrowLeft size={15} />
          {tp('back_to_children')}
        </Link>
        <Button variant="secondary" onClick={() => window.print()} icon={<Printer size={15} />}>
          {t('print')}
        </Button>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}
      {!data && !error && <LoadingState />}
      {data && <ReportCard card={data.card} context={data} />}
    </DashboardLayout>
  );
}
