'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FileSpreadsheet, FileDown, Upload } from 'lucide-react';
import { api, downloadFile, uploadFile } from '@/lib/api';
import { Alert, Badge, Button, Modal, Select, useToast } from '@/components/ui';
import type { Classroom } from '@/lib/types';

type RowStatus = 'new' | 'existing' | 'duplicate' | 'invalid';
type RowAction = 'create' | 'link' | 'skip';

interface PreviewRow {
  row_index: number;
  first_name: string | null;
  last_name: string | null;
  gender: string | null;
  date_of_birth: string | null;
  unique_key: string | null;
  status: RowStatus;
  message: string | null;
  matched_student_id: number | null;
  matched_student: string | null;
  suggested_key: string | null;
}

interface PreviewResult {
  classroom_id: number;
  rows: PreviewRow[];
  new: number;
  existing: number;
  duplicates: number;
  invalid: number;
  headers?: string[] | null;
  sample_rows?: string[][] | null;
  auto_map?: Record<string, number> | null;
  needs_mapping?: boolean;
}

interface CommitResult {
  created: number;
  linked: number;
  skipped: number;
  failed: { row_index: number; name: string; reason: string }[];
}

interface Props {
  open: boolean;
  classrooms: Classroom[];
  onClose: () => void;
  onDone: () => void;
}

export function StudentImporter({ open, classrooms, onClose, onDone }: Props) {
  const t = useTranslations('imports.students');
  const tc = useTranslations('imports.common');
  const toast = useToast();
  const [step, setStep] = useState<'setup' | 'map' | 'preview' | 'done'>('setup');
  const [classroomId, setClassroomId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [decisions, setDecisions] = useState<Record<number, { action: RowAction; linkId?: number }>>({});
  const [result, setResult] = useState<CommitResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheetHeaders, setSheetHeaders] = useState<string[]>([]);
  const [sampleRows, setSampleRows] = useState<string[][]>([]);
  const [fieldMap, setFieldMap] = useState<Record<string, string>>({});
  const [usedMap, setUsedMap] = useState<Record<string, number>>({});
  const [mapError, setMapError] = useState('');

  const reset = () => {
    setStep('setup');
    setClassroomId('');
    setFile(null);
    setPreview(null);
    setDecisions({});
    setResult(null);
    setBusy(false);
    setSheetHeaders([]);
    setSampleRows([]);
    setFieldMap({});
    setUsedMap({});
    setMapError('');
  };

  const close = () => {
    reset();
    onClose();
  };

  const runPreview = async (withMapping = false) => {
    if (!classroomId || !file) return;
    if (withMapping) {
      const hasFull = fieldMap.full_name !== '' && fieldMap.full_name !== undefined;
      const hasSplit =
        fieldMap.first_name !== '' && fieldMap.first_name !== undefined &&
        fieldMap.last_name !== '' && fieldMap.last_name !== undefined;
      if (!hasFull && !hasSplit) {
        setMapError(t('map_error'));
        return;
      }
      setMapError('');
    }
    setBusy(true);
    try {
      const body = new FormData();
      body.append('classroom_id', classroomId);
      body.append('file', file);
      let submitted: Record<string, number> = {};
      if (withMapping) {
        for (const [k, v] of Object.entries(fieldMap)) {
          if (v !== '') submitted[k] = parseInt(v, 10);
        }
        body.append('mapping', JSON.stringify(submitted));
      }
      const data = await uploadFile<PreviewResult>('/students/import/preview', body);
      if (data.headers) setSheetHeaders(data.headers);
      if (data.sample_rows) setSampleRows(data.sample_rows);
      if (data.needs_mapping) {
        const prefill: Record<string, string> = {};
        for (const [k, v] of Object.entries(data.auto_map ?? {})) {
          prefill[k] = String(v);
        }
        setFieldMap((prev) => ({ ...prefill, ...prev }));
        setStep('map');
        return;
      }
      setUsedMap(withMapping ? submitted : (data.auto_map ?? {}));
      setPreview(data);
      const defaults: Record<number, { action: RowAction; linkId?: number }> = {};
      for (const row of data.rows) {
        if (row.status === 'new') {
          defaults[row.row_index] = { action: 'create' };
        } else if (row.status === 'existing' && row.matched_student_id) {
          const fileName = `${row.first_name ?? ''} ${row.last_name ?? ''}`.trim().toLowerCase();
          const same = row.matched_student?.toLowerCase().startsWith(fileName) ?? false;
          defaults[row.row_index] = same
            ? { action: 'link', linkId: row.matched_student_id }
            : { action: 'skip' };
        } else {
          defaults[row.row_index] = { action: 'skip' };
        }
      }
      setDecisions(defaults);
      setStep('preview');
    } catch (err) {
      toast.error(tc('read_error'), (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const actionable = useMemo(
    () => (preview?.rows ?? []).filter((r) => decisions[r.row_index]?.action !== 'skip'),
    [preview, decisions]
  );

  const commit = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const rows = preview.rows.map((row) => ({
        ...row,
        action: decisions[row.row_index]?.action ?? 'skip',
        link_student_id: decisions[row.row_index]?.linkId ?? null,
      }));
      const data = await api<CommitResult>('/students/import/commit', {
        method: 'POST',
        body: JSON.stringify({ classroom_id: preview.classroom_id, rows }),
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

  const className = classrooms.find((c) => String(c.id) === classroomId)?.name ?? '';

  const MAPPABLE_FIELDS = [
    { key: 'full_name', label: tc('field_full_name_single') },
    { key: 'first_name', label: tc('field_first_name') },
    { key: 'last_name', label: tc('field_last_name') },
    { key: 'gender', label: tc('field_gender') },
    { key: 'date_of_birth', label: tc('field_dob') },
    { key: 'unique_key', label: tc('field_adm') },
  ];
  const STATUS_BADGE: Record<RowStatus, { tone: 'success' | 'warning' | 'danger' | 'info'; label: string }> = {
    new: { tone: 'success', label: tc('status_new') },
    existing: { tone: 'info', label: tc('status_existing') },
    duplicate: { tone: 'warning', label: tc('status_check') },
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
            <Button onClick={() => runPreview()} loading={busy} disabled={!classroomId || !file} icon={<Upload size={15} />}>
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
              {t('import_n', { count: actionable.length })}
            </Button>
          </>
        ) : (
          <Button onClick={close}>{tc('done')}</Button>
        )
      }
    >
      {step === 'setup' && (
        <div className="space-y-5">
          <Alert tone="info" title={t('how_title')}>
            {t('how_body')}
          </Alert>

          <Select
            label={t('class_label')}
            value={classroomId}
            onChange={(e) => setClassroomId(e.target.value)}
            required
          >
            <option value="">{t('class_placeholder')}</option>
            {classrooms.map((c) => (
              <option key={c.id} value={c.id}>{c.name} · {c.academic_year}</option>
            ))}
          </Select>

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

          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              icon={<FileDown size={14} />}
              onClick={() => downloadFile('/students/import/template', 'student-import-template.xlsx')}
            >
              {tc('download_template')}
            </Button>
            {classroomId && (
              <Button
                variant="secondary"
                size="sm"
                icon={<FileDown size={14} />}
                onClick={() => downloadFile(`/students/export?classroom_id=${classroomId}`, `${className}-students.xlsx`)}
              >
                {t('download_list')}
              </Button>
            )}
          </div>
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
                  <tr>
                    {sheetHeaders.map((h, i) => (
                      <th key={i} className="px-3 py-2">{h || tc('col_n', { n: i + 1 })}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {sampleRows.map((r, i) => (
                    <tr key={i}>
                      {sheetHeaders.map((_, j) => (
                        <td key={j} className="px-3 py-1.5 text-ink-600">{r[j] ?? ''}</td>
                      ))}
                    </tr>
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
                  for (const [k, v] of Object.entries(usedMap)) {
                    prefill[k] = String(v);
                  }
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
            {preview.duplicates > 0 && <Badge tone="warning">{t('badge_check', { count: preview.duplicates })}</Badge>}
            {preview.invalid > 0 && <Badge tone="danger">{tc('badge_invalid', { count: preview.invalid })}</Badge>}
            <span className="ml-auto text-xs text-ink-500">
              {t('into_class', { name: className || `class #${preview.classroom_id}` })}
            </span>
          </div>

          <div className="max-h-[26rem] overflow-y-auto rounded-xl border border-ink-100">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-ink-50 text-left text-xs uppercase tracking-wide text-ink-500">
                <tr>
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">{t('th_student')}</th>
                  <th className="px-3 py-2">{t('th_adm')}</th>
                  <th className="px-3 py-2">{tc('th_status')}</th>
                  <th className="px-3 py-2">{tc('th_action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {preview.rows.map((row) => {
                  const d = decisions[row.row_index] ?? { action: 'skip' as RowAction };
                  const badge = STATUS_BADGE[row.status];
                  return (
                    <tr key={row.row_index}>
                      <td className="px-3 py-2 text-ink-400">{row.row_index}</td>
                      <td className="px-3 py-2">
                        <p className="font-medium text-ink-900">
                          {row.first_name} {row.last_name}
                        </p>
                        <p className="text-xs text-ink-500">
                          {[row.gender, row.date_of_birth].filter(Boolean).join(' · ') || '—'}
                        </p>
                        {row.message && (
                          <p className="mt-0.5 text-xs text-ink-500">
                            {row.message}
                            {row.matched_student ? ` — ${row.matched_student}` : ''}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-ink-600">
                        {row.unique_key || row.suggested_key || '—'}
                      </td>
                      <td className="px-3 py-2">
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                      </td>
                      <td className="px-3 py-2">
                        {row.status === 'invalid' ? (
                          <span className="text-xs text-ink-400">{tc('skipped')}</span>
                        ) : (
                          <select
                            value={d.action}
                            onChange={(e) => {
                              const action = e.target.value as RowAction;
                              setDecisions((prev) => ({
                                ...prev,
                                [row.row_index]: {
                                  action,
                                  linkId: action === 'link' ? row.matched_student_id ?? undefined : undefined,
                                },
                              }));
                            }}
                            className="rounded-lg border border-ink-200 bg-white px-2 py-1 text-xs"
                          >
                            {row.status === 'new' && <option value="create">{t('act_create')}</option>}
                            {(row.status === 'duplicate' || row.status === 'existing') && (
                              <option value="create">{t('act_create')}</option>
                            )}
                            {row.matched_student_id && (
                              <option value="link">{t('act_link')}</option>
                            )}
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
            {t('preview_note', { count: actionable.length, name: className || '—' })}
          </Alert>
        </div>
      )}

      {step === 'done' && result && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Badge tone="success">{t('done_added', { count: result.created })}</Badge>
            {result.linked > 0 && <Badge tone="info">{t('done_linked', { count: result.linked })}</Badge>}
            {result.skipped > 0 && <Badge tone="neutral">{tc('badge_skipped', { count: result.skipped })}</Badge>}
            {result.failed.length > 0 && <Badge tone="danger">{tc('badge_failed', { count: result.failed.length })}</Badge>}
          </div>
          <Alert tone="success" title={t('done_title')}>
            {t('done_body', { name: className || '—' })}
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
