'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FileSpreadsheet, CalendarCheck, Wallet, BarChart3 } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api, downloadFile } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { Card, Button, Input, Select, Alert, EmptyState } from '@/components/ui';

/**
 * Report exports, gated to the desk that owns the data — a bursar has no
 * business pulling a marks sheet, and a teacher none pulling the cashbook.
 * The backend enforces the same rule; this only avoids offering a 403.
 */
const ACADEMIC_ROLES = ['owner', 'admin', 'head_of_studies', 'head_of_class', 'teacher'];
const FINANCE_ROLES = ['owner', 'admin', 'finance'];

export default function ReportsPage() {
  const t = useTranslations('reports');
  const role = useAuthStore((s) => s.user?.role) ?? '';
  const canAcademic = ACADEMIC_ROLES.includes(role);
  const canFinance = FINANCE_ROLES.includes(role);

  const [classrooms, setClassrooms] = useState<any[]>([]);
  const [fees, setFees] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const [marksParams, setMarksParams] = useState({
    classroom_id: '',
    term: 'Term 1',
    academic_year: '',
  });
  const [attParams, setAttParams] = useState({ classroom_id: '', start: '', end: '' });
  const [feeId, setFeeId] = useState('');

  useEffect(() => {
    if (canAcademic) {
      api('/academic/classrooms').then(setClassrooms).catch(() => undefined);
    }
    if (canFinance) {
      api('/finance/fees').then(setFees).catch(() => undefined);
    }
    api('/academic/years/active')
      .then((y: any) =>
        setMarksParams((p) => ({ ...p, academic_year: p.academic_year || y.academic_year }))
      )
      .catch(() => undefined);
  }, [canAcademic, canFinance]);

  const className = (id: number) => classrooms.find((c) => c.id === id)?.name ?? `Class ${id}`;
  const feeLabel = (f: any) =>
    `${f.description || 'Fee'} · ${className(f.classroom_id)} · ${f.term} · ${f.academic_year}`;

  const grab = async (key: string, path: string, filename: string) => {
    setError('');
    setBusy(key);
    try {
      await downloadFile(path, filename);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy('');
    }
  };

  const selectedFee = useMemo(() => fees.find((f) => String(f.id) === feeId), [fees, feeId]);

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('title')}</h1>
          <p className="page-subtitle">
            Excel exports for the records you are responsible for.
          </p>
        </div>
      </div>

      {error && (
        <Alert tone="danger" className="mb-5">
          {error}
        </Alert>
      )}

      {!canAcademic && !canFinance && (
        <EmptyState
          icon={<BarChart3 size={26} />}
          title="No reports available for your role"
          description="Reports are limited to the desk that owns the data. Ask an administrator if you need access."
        />
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {canAcademic && (
          <>
            <Card className="space-y-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                  <FileSpreadsheet size={18} />
                </span>
                <h2 className="font-semibold text-ink-900">{t('marks_excel')}</h2>
              </div>
              <Select
                label="Class"
                value={marksParams.classroom_id}
                onChange={(e) => setMarksParams({ ...marksParams, classroom_id: e.target.value })}
              >
                <option value="">Select a class…</option>
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
              <Input
                label="Term"
                value={marksParams.term}
                onChange={(e) => setMarksParams({ ...marksParams, term: e.target.value })}
              />
              <Input
                label="Academic year"
                value={marksParams.academic_year}
                onChange={(e) => setMarksParams({ ...marksParams, academic_year: e.target.value })}
              />
              <Button
                className="w-full"
                disabled={!marksParams.classroom_id}
                loading={busy === 'marks'}
                onClick={() =>
                  grab(
                    'marks',
                    `/reports/marks/excel?classroom_id=${marksParams.classroom_id}&term=${encodeURIComponent(marksParams.term)}&academic_year=${encodeURIComponent(marksParams.academic_year)}`,
                    `marks_${marksParams.term}.xlsx`
                  )
                }
              >
                Download
              </Button>
            </Card>

            <Card className="space-y-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-info-50 text-info-600">
                  <CalendarCheck size={18} />
                </span>
                <h2 className="font-semibold text-ink-900">{t('attendance_excel')}</h2>
              </div>
              <Select
                label="Class"
                value={attParams.classroom_id}
                onChange={(e) => setAttParams({ ...attParams, classroom_id: e.target.value })}
              >
                <option value="">Select a class…</option>
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
              <Input
                label="From"
                type="date"
                value={attParams.start}
                onChange={(e) => setAttParams({ ...attParams, start: e.target.value })}
              />
              <Input
                label="To"
                type="date"
                value={attParams.end}
                onChange={(e) => setAttParams({ ...attParams, end: e.target.value })}
              />
              <Button
                className="w-full"
                disabled={!attParams.classroom_id || !attParams.start || !attParams.end}
                loading={busy === 'attendance'}
                onClick={() =>
                  grab(
                    'attendance',
                    `/reports/attendance/excel?classroom_id=${attParams.classroom_id}&start_date=${attParams.start}&end_date=${attParams.end}`,
                    `attendance_${attParams.start}_${attParams.end}.xlsx`
                  )
                }
              >
                Download
              </Button>
            </Card>
          </>
        )}

        {canFinance && (
          <Card className="space-y-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-success-50 text-success-600">
                <Wallet size={18} />
              </span>
              <h2 className="font-semibold text-ink-900">{t('finance_excel')}</h2>
            </div>
            <Select
              label="Fee"
              value={feeId}
              onChange={(e) => setFeeId(e.target.value)}
              hint="Includes a Summary sheet and a Receipts sheet with references and notes."
            >
              <option value="">Select a fee…</option>
              {fees.map((f) => (
                <option key={f.id} value={f.id}>{feeLabel(f)}</option>
              ))}
            </Select>
            <Button
              className="w-full"
              disabled={!feeId}
              loading={busy === 'finance'}
              onClick={() =>
                grab(
                  'finance',
                  `/reports/finance/excel?fee_structure_id=${feeId}`,
                  `finance_${selectedFee?.description ?? 'fee'}_${selectedFee?.term ?? ''}.xlsx`
                )
              }
            >
              Download
            </Button>
          </Card>
        )}
      </div>
    </DashboardLayout>
  );
}
