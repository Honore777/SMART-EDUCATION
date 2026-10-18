'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FileSpreadsheet, FileDown, Upload } from 'lucide-react';
import { api, downloadFile, uploadFile } from '@/lib/api';
import { Alert, Badge, Button, Modal, Select, useToast } from '@/components/ui';

interface PreviewRow {
  row_index: number;
  admission_no: string | null;
  amount: number | null;
  note: string | null;
  status: 'new' | 'invalid';
  message: string | null;
  matched_student_id: number | null;
  matched_student: string | null;
}

interface PreviewResult {
  rows: PreviewRow[];
  ready: number;
  invalid: number;
  headers?: string[] | null;
  sample_rows?: string[][] | null;
  auto_map?: Record<string, number> | null;
  needs_mapping?: boolean;
}

interface CommitResult {
  written: number;
  skipped: number;
  failed: { row_index: number; name: string; reason: string }[];
}

export function BalanceImporter({ open, onClose, onDone, classrooms = [] }: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  classrooms?: { id: number; name: string }[];
}) {
  const t = useTranslations('imports.balances');
  const tc = useTranslations('imports.common');
  const toast = useToast();
  const [step, setStep] = useState<'setup' | 'map' | 'preview' | 'done'>('setup');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [decisions, setDecisions] = useState<Record<number, 'write' | 'skip'>>({});
  const [result, setResult] = useState<CommitResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheetHeaders, setSheetHeaders] = useState<string[]>([]);
  const [sampleRows, setSampleRows] = useState<string[][]>([]);
  const [fieldMap, setFieldMap] = useState<Record<string, string>>({});
  const [mapError, setMapError] = useState('');
  const [listClass, setListClass] = useState('');

  const reset = () => {
    setStep('setup'); setFile(null); setPreview(null); setDecisions({});
    setResult(null); setBusy(false); setSheetHeaders([]); setSampleRows([]);
    setFieldMap({}); setMapError(''); setListClass('');
  };
  const close = () => { reset(); onClose(); };

  const runPreview = async (withMapping = false) => {
    if (!file) return;
    if (withMapping && (!fieldMap.unique_key || !fieldMap.amount)) {
      setMapError(t('map_error'));
      return;
    }
    setMapError('');
    setBusy(true);
    try {
      const body = new FormData();
      body.append('file', file);
      if (withMapping) {
        const mapping: Record<string, number> = {};
        for (const [k, v] of Object.entries(fieldMap)) {
          if (v !== '') mapping[k] = parseInt(v, 10);
        }
        body.append('mapping', JSON.stringify(mapping));
      }
      const data = await uploadFile<PreviewResult>('/finance/import/preview', body);
      if (data.headers) setSheetHeaders(data.headers);
      if (data.sample_rows) setSampleRows(data.sample_rows);
      if (data.needs_mapping) {
        const prefill: Record<string, string> = {};
        for (const [k, v] of Object.entries(data.auto_map ?? {})) prefill[k] = String(v);
        setFieldMap((prev) => ({ ...prefill, ...prev }));
        setStep('map');
        return;
      }
      setPreview(data);
      const defaults: Record<number, 'write' | 'skip'> = {};
      for (const row of data.rows) defaults[row.row_index] = row.status === 'new' ? 'write' : 'skip';
      setDecisions(defaults);
      setStep('preview');
    } catch (err) {
      toast.error(tc('read_error'), (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const actionable = useMemo(
    () => (preview?.rows ?? []).filter((r) => decisions[r.row_index] === 'write'),
    [preview, decisions]
  );

  const commit = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const data = await api<CommitResult>('/finance/import/commit', {
        method: 'POST',
        body: JSON.stringify({
          rows: preview.rows.map((row) => ({
            row_index: row.row_index, admission_no: row.admission_no,
            amount: row.amount, note: row.note,
            action: decisions[row.row_index] ?? 'skip',
          })),
        }),
      });
      setResult(data);
      setStep('done');
      onDone();
    } catch (err) {
      toast.error(tc('import_failed'), (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const MAPPABLE_FIELDS = [
    { key: 'unique_key', label: tc('field_adm') },
    { key: 'amount', label: tc('field_amount') },
    { key: 'note', label: tc('field_note') },
  ];

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('title')}
      description={t('description')}
      size={step === 'setup' ? 'lg' : 'xl'}
      footer={
        step === 'setup' ? (
          <>
            <Button variant="secondary" onClick={close}>{tc('cancel')}</Button>
            <Button onClick={() => runPreview()} loading={busy} disabled={!file} icon={<Upload size={15} />}>
              {tc('preview_rows')}
            </Button>
          </>
        ) : step === 'map' ? (
          <>
            <Button variant="secondary" onClick={() => setStep('setup')}>{tc('back')}</Button>
            <Button onClick={() => runPreview(true)} loading={busy} icon={<Upload size={15} />}>
              {tc('preview_with_columns')}
            </Button>
          </>
        ) : step === 'preview' ? (
          <>
            <Button variant="secondary" onClick={() => setStep('setup')}>{tc('back')}</Button>
            <Button onClick={commit} loading={busy} disabled={actionable.length === 0}>
              {t('write_n', { count: actionable.length })}
            </Button>
          </>
        ) : (
          <Button onClick={close}>{tc('done')}</Button>
        )
      }
    >
      {step === 'setup' && (
        <div className="space-y-5">
          <Alert tone="info" title={t('match_title')}>
            {t('match_body')}
          </Alert>
          <div className="rounded-xl border border-ink-100 p-4">
            <p className="mb-2 text-sm font-medium text-ink-700">
              {t('step1_title')}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <select
                className="input !w-auto flex-1"
                value={listClass}
                onChange={(e) => setListClass(e.target.value)}
              >
                <option value="">{t('step1_class')}</option>
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <Button
                variant="secondary"
                size="sm"
                disabled={!listClass}
                icon={<FileDown size={14} />}
                onClick={() =>
                  downloadFile(
                    `/students/export?classroom_id=${listClass}`,
                    `class-${listClass}-students.xlsx`
                  )
                }
              >
                {t('step1_download')}
              </Button>
            </div>
            <p className="mt-1.5 text-xs text-ink-500">{t('step1_hint')}</p>
          </div>
          <div>
            <span className="mb-1.5 block text-sm font-medium text-ink-700">
              {t('step2_title')}
            </span>
            <label className="btn-secondary inline-flex cursor-pointer items-center gap-2 text-sm">
              <FileSpreadsheet size={15} />
              {file ? file.name : tc('choose_file')}
              <input
                type="file"
                accept=".xlsx,.xlsm,.csv"
                className="sr-only"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
            <p className="mt-1.5 text-xs text-ink-500">{t('file_hint')}</p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            icon={<FileDown size={14} />}
            onClick={() => downloadFile('/finance/import/template', 'balance-import-template.xlsx')}
          >
            {tc('download_template')}
          </Button>
        </div>
      )}

      {step === 'map' && (
        <div className="space-y-5">
          <Alert tone="info" title={tc('match_columns_title')}>
            {t('map_hint')}
          </Alert>
          {mapError && <Alert tone="danger">{mapError}</Alert>}
          <div className="grid gap-3 sm:grid-cols-2">
            {MAPPABLE_FIELDS.map((f) => (
              <Select
                key={f.key}
                label={f.label}
                value={fieldMap[f.key] ?? ''}
                onChange={(e) => setFieldMap((prev) => ({ ...prev, [f.key]: e.target.value }))}
              >
                <option value="">{tc('not_in_file')}</option>
                {sheetHeaders.map((h, i) => (
                  <option key={i} value={i}>{h || tc('column_n', { n: i + 1 })}</option>
                ))}
              </Select>
            ))}
          </div>
          {sampleRows.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-ink-100">
              <table className="w-full text-xs">
                <thead className="bg-ink-50 text-left uppercase tracking-wide text-ink-500">
                  <tr>{sheetHeaders.map((h, i) => <th key={i} className="px-3 py-2">{h || tc('col_n', { n: i + 1 })}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {sampleRows.map((r, i) => (
                    <tr key={i}>{sheetHeaders.map((_, j) => <td key={j} className="px-3 py-1.5 text-ink-600">{r[j] ?? ''}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {step === 'preview' && preview && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="success">{tc('badge_ready', { count: preview.ready })}</Badge>
            {preview.invalid > 0 && <Badge tone="danger">{tc('badge_invalid', { count: preview.invalid })}</Badge>}
          </div>
          <div className="max-h-[26rem] overflow-y-auto rounded-xl border border-ink-100">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-ink-50 text-left text-xs uppercase tracking-wide text-ink-500">
                <tr>
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">{t('th_adm')}</th>
                  <th className="px-3 py-2">{t('th_student')}</th>
                  <th className="px-3 py-2 text-right">{t('th_balance')}</th>
                  <th className="px-3 py-2">{tc('th_action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {preview.rows.map((row) => (
                  <tr key={row.row_index}>
                    <td className="px-3 py-2 text-ink-400">{row.row_index}</td>
                    <td className="px-3 py-2 font-mono text-xs text-ink-600">{row.admission_no || '—'}</td>
                    <td className="px-3 py-2">
                      <p className="font-medium text-ink-900">{row.matched_student ?? '—'}</p>
                      {row.message && <p className="text-xs text-ink-500">{row.message}</p>}
                    </td>
                    <td className="px-3 py-2 text-right font-medium text-ink-900">
                      {row.amount != null ? row.amount.toLocaleString() : '—'}
                    </td>
                    <td className="px-3 py-2">
                      {row.status !== 'new' ? (
                        <span className="text-xs text-ink-400">{tc('skipped')}</span>
                      ) : (
                        <select
                          value={decisions[row.row_index] ?? 'write'}
                          onChange={(e) => setDecisions((prev) => ({ ...prev, [row.row_index]: e.target.value as 'write' | 'skip' }))}
                          className="rounded-lg border border-ink-200 bg-white px-2 py-1 text-xs"
                        >
                          <option value="write">{t('act_write')}</option>
                          <option value="skip">{tc('skip')}</option>
                        </select>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {step === 'done' && result && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Badge tone="success">{t('done_written', { count: result.written })}</Badge>
            {result.skipped > 0 && <Badge tone="neutral">{tc('badge_skipped', { count: result.skipped })}</Badge>}
            {result.failed.length > 0 && <Badge tone="danger">{tc('badge_failed', { count: result.failed.length })}</Badge>}
          </div>
          <Alert tone="success" title={t('done_title')}>
            {t('done_body')}
          </Alert>
          {result.failed.length > 0 && (
            <div className="rounded-xl border border-danger-200 bg-danger-50 p-3 text-sm">
              <p className="mb-1 font-medium text-danger-800">{tc('rows_failed')}</p>
              <ul className="list-inside list-disc space-y-0.5 text-danger-700">
                {result.failed.map((f) => (
                  <li key={f.row_index}>{tc('row_n', { n: f.row_index })} {f.name} — {f.reason}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
