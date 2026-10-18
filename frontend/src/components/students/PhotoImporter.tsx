'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { FileArchive, Upload } from 'lucide-react';
import { uploadFile } from '@/lib/api';
import { Alert, Badge, Button, Modal, useToast } from '@/components/ui';

interface MatchRow {
  filename: string;
  admission_no: string;
  status: 'matched' | 'unmatched' | 'duplicate';
  student_id: number | null;
  student_name: string | null;
  message: string | null;
}

interface PreviewResult {
  matched: MatchRow[];
  unmatched: MatchRow[];
  matched_count: number;
  unmatched_count: number;
}

interface CommitResult {
  uploaded: number;
  failed: { row_index: number; name: string; reason: string }[];
}

export function PhotoImporter({ open, onClose, onDone }: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('imports.photos');
  const tc = useTranslations('imports.common');
  const toast = useToast();
  const [step, setStep] = useState<'setup' | 'preview' | 'done'>('setup');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [result, setResult] = useState<CommitResult | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setStep('setup'); setFile(null); setPreview(null); setResult(null); setBusy(false);
  };
  const close = () => { reset(); onClose(); };

  const runPreview = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const body = new FormData();
      body.append('file', file);
      setPreview(await uploadFile<PreviewResult>('/students/photos/preview', body));
      setStep('preview');
    } catch (err) {
      toast.error(tc('read_error_zip'), (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const body = new FormData();
      body.append('file', file);
      setResult(await uploadFile<CommitResult>('/students/photos/commit', body));
      setStep('done');
      onDone();
    } catch (err) {
      toast.error(tc('upload_failed'), (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('title')}
      description={t('description')}
      size={step === 'preview' ? 'xl' : 'lg'}
      footer={
        step === 'setup' ? (
          <>
            <Button variant="secondary" onClick={close}>{tc('cancel')}</Button>
            <Button onClick={runPreview} loading={busy} disabled={!file} icon={<Upload size={15} />}>
              {t('check_matches')}
            </Button>
          </>
        ) : step === 'preview' ? (
          <>
            <Button variant="secondary" onClick={() => setStep('setup')}>{tc('back')}</Button>
            <Button onClick={commit} loading={busy} disabled={!preview || preview.matched_count === 0}>
              {t('upload_n', { count: preview?.matched_count ?? 0 })}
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
          <div>
            <span className="mb-1.5 block text-sm font-medium text-ink-700">{t('file_label')}</span>
            <label className="btn-secondary inline-flex cursor-pointer items-center gap-2 text-sm">
              <FileArchive size={15} />
              {file ? file.name : tc('choose_zip')}
              <input
                type="file"
                accept=".zip"
                className="sr-only"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
            <p className="mt-1.5 text-xs text-ink-500">{t('file_hint')}</p>
          </div>
          <p className="text-xs text-ink-500">{t('tip')}</p>
        </div>
      )}

      {step === 'preview' && preview && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="success">{tc('badge_matched', { count: preview.matched_count })}</Badge>
            {preview.unmatched_count > 0 && (
              <Badge tone="warning">{tc('badge_unmatched', { count: preview.unmatched_count })}</Badge>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-ink-100">
              <p className="border-b border-ink-100 bg-ink-50 px-3 py-2 text-xs font-medium uppercase tracking-wide text-ink-500">
                {t('matched_title')}
              </p>
              <ul className="max-h-72 divide-y divide-ink-100 overflow-y-auto text-sm">
                {preview.matched.map((m) => (
                  <li key={m.filename} className="px-3 py-1.5">
                    <div className="flex items-center justify-between">
                      <span className="truncate font-medium text-ink-900">{m.student_name}</span>
                      <span className="ml-2 shrink-0 font-mono text-xs text-ink-500">{m.filename}</span>
                    </div>
                    {m.message && <p className="text-xs text-warning-600">{m.message}</p>}
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl border border-warning-200">
              <p className="border-b border-warning-200 bg-warning-50 px-3 py-2 text-xs font-medium uppercase tracking-wide text-warning-700">
                {t('unmatched_title')}
              </p>
              <ul className="max-h-72 divide-y divide-ink-100 overflow-y-auto text-sm">
                {preview.unmatched.map((m) => (
                  <li key={m.filename} className="px-3 py-1.5">
                    <span className="font-mono text-xs text-ink-700">{m.filename}</span>
                    {m.message && <p className="text-xs text-ink-500">{m.message}</p>}
                  </li>
                ))}
                {preview.unmatched.length === 0 && (
                  <li className="px-3 py-3 text-xs text-ink-400">{t('all_matched')}</li>
                )}
              </ul>
            </div>
          </div>
        </div>
      )}

      {step === 'done' && result && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Badge tone="success">{t('done_uploaded', { count: result.uploaded })}</Badge>
            {result.failed.length > 0 && <Badge tone="danger">{tc('badge_failed', { count: result.failed.length })}</Badge>}
          </div>
          {result.failed.length > 0 && (
            <div className="rounded-xl border border-danger-200 bg-danger-50 p-3 text-sm">
              <ul className="list-inside list-disc space-y-0.5 text-danger-700">
                {result.failed.map((f, i) => (
                  <li key={i}>{f.name} — {f.reason}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
