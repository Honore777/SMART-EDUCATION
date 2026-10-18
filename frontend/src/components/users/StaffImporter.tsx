'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FileSpreadsheet, FileDown, Upload, Copy } from 'lucide-react';
import { api, downloadFile, uploadFile } from '@/lib/api';
import { Alert, Badge, Button, Modal, Select, useToast } from '@/components/ui';

type RowStatus = 'new' | 'existing' | 'invalid';
type RowAction = 'create' | 'skip';

interface PreviewRow {
  row_index: number;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  status: RowStatus;
  message: string | null;
  matched_user_id: number | null;
  matched_user: string | null;
  signin_hint: string | null;
}

interface PreviewResult {
  rows: PreviewRow[];
  new: number;
  existing: number;
  invalid: number;
  headers?: string[] | null;
  sample_rows?: string[][] | null;
  auto_map?: Record<string, number> | null;
  needs_mapping?: boolean;
}

interface CommitResult {
  created: number;
  skipped: number;
  failed: { row_index: number; name: string; reason: string }[];
  credentials: { name: string; signin: string; password: string }[];
}

export function StaffImporter({ open, onClose, onDone }: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('imports.staff');
  const tc = useTranslations('imports.common');
  const toast = useToast();
  const [step, setStep] = useState<'setup' | 'map' | 'preview' | 'done'>('setup');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [decisions, setDecisions] = useState<Record<number, RowAction>>({});
  const [result, setResult] = useState<CommitResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheetHeaders, setSheetHeaders] = useState<string[]>([]);
  const [sampleRows, setSampleRows] = useState<string[][]>([]);
  const [fieldMap, setFieldMap] = useState<Record<string, string>>({});
  const [usedMap, setUsedMap] = useState<Record<string, number>>({});
  const [mapError, setMapError] = useState('');

  const reset = () => {
    setStep('setup'); setFile(null); setPreview(null); setDecisions({});
    setResult(null); setBusy(false); setSheetHeaders([]); setSampleRows([]);
    setFieldMap({}); setUsedMap({}); setMapError('');
  };
  const close = () => { reset(); onClose(); };

  const runPreview = async (withMapping = false) => {
    if (!file) return;
    if (withMapping) {
      const hasFull = Boolean(fieldMap.full_name);
      const hasSplit = Boolean(fieldMap.first_name) && Boolean(fieldMap.last_name);
      if (!hasFull && !hasSplit) {
        setMapError(t('map_error'));
        return;
      }
      setMapError('');
    }
    setBusy(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const submitted: Record<string, number> = {};
      if (withMapping) {
        for (const [k, v] of Object.entries(fieldMap)) {
          if (v !== '') submitted[k] = parseInt(v, 10);
        }
        body.append('mapping', JSON.stringify(submitted));
      }
      const data = await uploadFile<PreviewResult>('/users/import/preview', body);
      if (data.headers) setSheetHeaders(data.headers);
      if (data.sample_rows) setSampleRows(data.sample_rows);
      if (data.needs_mapping) {
        const prefill: Record<string, string> = {};
        for (const [k, v] of Object.entries(data.auto_map ?? {})) prefill[k] = String(v);
        setFieldMap((prev) => ({ ...prefill, ...prev }));
        setStep('map');
        return;
      }
      setUsedMap(withMapping ? submitted : (data.auto_map ?? {}));
      setPreview(data);
      const defaults: Record<number, RowAction> = {};
      for (const row of data.rows) defaults[row.row_index] = row.status === 'new' ? 'create' : 'skip';
      setDecisions(defaults);
      setStep('preview');
    } catch (err) {
      toast.error(tc('read_error'), (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const actionable = useMemo(
    () => (preview?.rows ?? []).filter((r) => decisions[r.row_index] === 'create'),
    [preview, decisions]
  );

  const commit = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const rows = preview.rows.map((row) => ({
        row_index: row.row_index, full_name: row.full_name,
        email: row.email, phone: row.phone,
        action: decisions[row.row_index] ?? 'skip',
      }));
      const data = await api<CommitResult>('/users/import/commit', {
        method: 'POST',
        body: JSON.stringify({ rows }),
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

  const downloadCredentials = () => {
    if (!result?.credentials.length) return;
    const lines = ['name,sign_in,temporary_password'];
    for (const c of result.credentials) {
      lines.push(`"${c.name.replace(/"/g, '""')}","${c.signin}","${c.password}"`);
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'staff-credentials.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const MAPPABLE_FIELDS = [
    { key: 'full_name', label: tc('field_full_name') },
    { key: 'first_name', label: tc('field_first_name') },
    { key: 'last_name', label: tc('field_last_name') },
    { key: 'phone', label: tc('field_phone') },
    { key: 'email', label: tc('field_email') },
  ];
  const STATUS_BADGE: Record<RowStatus, { tone: 'success' | 'info' | 'danger'; label: string }> = {
    new: { tone: 'success', label: tc('status_new') },
    existing: { tone: 'info', label: tc('status_has_account') },
    invalid: { tone: 'danger', label: tc('status_problem') },
  };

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
              {t('create_n', { count: actionable.length })}
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={close}>{tc('done')}</Button>
            {result && result.credentials.length > 0 && (
              <Button onClick={downloadCredentials} icon={<FileDown size={15} />}>
                {t('download_creds')}
              </Button>
            )}
          </>
        )
      }
    >
      {step === 'setup' && (
        <div className="space-y-5">
          <Alert tone="info" title={t('how_title')}>
            {t('how_body')}
          </Alert>

          <div>
            <span className="mb-1.5 block text-sm font-medium text-ink-700">{t('file_label')}</span>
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
            onClick={() => downloadFile('/users/import/template', 'teacher-import-template.xlsx')}
          >
            {tc('download_template')}
          </Button>
        </div>
      )}

      {step === 'map' && (
        <div className="space-y-5">
          <Alert tone="info" title={tc('match_columns_title')}>
            {tc('match_columns_hint')}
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
          {Object.keys(usedMap).length > 0 && (
            <p className="text-xs text-ink-500">
              {tc('columns_used')}{' '}
              {Object.entries(usedMap)
                .map(([f, i]) => `${MAPPABLE_FIELDS.find((m) => m.key === f)?.label ?? f} ← ${sheetHeaders[i] ?? tc('col_n', { n: i + 1 })}`)
                .join(' · ')}
              <button
                type="button"
                className="ml-2 font-medium text-brand-600 hover:underline"
                onClick={() => {
                  const prefill: Record<string, string> = {};
                  for (const [k, v] of Object.entries(usedMap)) prefill[k] = String(v);
                  setFieldMap(prefill);
                  setStep('map');
                }}
              >
                {tc('adjust')}
              </button>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="success">{tc('badge_new', { count: preview.new })}</Badge>
            {preview.existing > 0 && <Badge tone="info">{t('badge_existing', { count: preview.existing })}</Badge>}
            {preview.invalid > 0 && <Badge tone="danger">{tc('badge_invalid', { count: preview.invalid })}</Badge>}
          </div>

          <div className="max-h-[26rem] overflow-y-auto rounded-xl border border-ink-100">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-ink-50 text-left text-xs uppercase tracking-wide text-ink-500">
                <tr>
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">{t('th_name')}</th>
                  <th className="px-3 py-2">{t('th_signin')}</th>
                  <th className="px-3 py-2">{tc('th_status')}</th>
                  <th className="px-3 py-2">{tc('th_action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {preview.rows.map((row) => {
                  const badge = STATUS_BADGE[row.status];
                  return (
                    <tr key={row.row_index}>
                      <td className="px-3 py-2 text-ink-400">{row.row_index}</td>
                      <td className="px-3 py-2">
                        <p className="font-medium text-ink-900">{row.full_name || '—'}</p>
                        <p className="text-xs text-ink-500">
                          {[row.email, row.phone].filter(Boolean).join(' · ') || '—'}
                        </p>
                        {row.message && (
                          <p className="mt-0.5 text-xs text-ink-500">
                            {row.message}{row.matched_user ? ` — ${row.matched_user}` : ''}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-ink-600">
                        {row.status === 'new' ? row.signin_hint : '—'}
                      </td>
                      <td className="px-3 py-2"><Badge tone={badge.tone}>{badge.label}</Badge></td>
                      <td className="px-3 py-2">
                        {row.status !== 'new' ? (
                          <span className="text-xs text-ink-400">{tc('skipped')}</span>
                        ) : (
                          <select
                            value={decisions[row.row_index] ?? 'create'}
                            onChange={(e) => setDecisions((prev) => ({ ...prev, [row.row_index]: e.target.value as RowAction }))}
                            className="rounded-lg border border-ink-200 bg-white px-2 py-1 text-xs"
                          >
                            <option value="create">{t('act_create')}</option>
                            <option value="skip">{tc('skip')}</option>
                          </select>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <Alert tone="info">
            {t('preview_note', { count: actionable.length })}
          </Alert>
        </div>
      )}

      {step === 'done' && result && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Badge tone="success">{t('done_created', { count: result.created })}</Badge>
            {result.skipped > 0 && <Badge tone="neutral">{tc('badge_skipped', { count: result.skipped })}</Badge>}
            {result.failed.length > 0 && <Badge tone="danger">{tc('badge_failed', { count: result.failed.length })}</Badge>}
          </div>

          {result.credentials.length > 0 && (
            <>
              <Alert tone="warning" title={t('creds_title')}>
                {t('creds_body')}
              </Alert>
              <div className="max-h-64 overflow-y-auto rounded-xl border border-ink-100">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-ink-50 text-left text-xs uppercase tracking-wide text-ink-500">
                    <tr>
                      <th className="px-3 py-2">{t('th_name')}</th>
                      <th className="px-3 py-2">{t('th_signin')}</th>
                      <th className="px-3 py-2">{t('th_temp_password')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-100">
                    {result.credentials.map((c, i) => (
                      <tr key={i}>
                        <td className="px-3 py-2 font-medium text-ink-900">{c.name}</td>
                        <td className="px-3 py-2 font-mono text-xs text-ink-600">{c.signin}</td>
                        <td className="px-3 py-2 font-mono text-xs font-semibold text-ink-900">
                          {c.password}
                          <button
                            type="button"
                            className="ml-2 text-ink-400 hover:text-brand-600"
                            title={t('copy_password')}
                            onClick={() => { navigator.clipboard?.writeText(c.password); toast.success(t('copied')); }}
                          >
                            <Copy size={12} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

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

          <Alert tone="info" title={t('next_title')}>
            {t('next_body')}
          </Alert>
        </div>
      )}
    </Modal>
  );
}
