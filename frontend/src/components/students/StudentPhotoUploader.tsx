'use client';

import { useRef, useState } from 'react';
import { Upload, Trash2, Image as ImageIcon } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Feedback';
import { Avatar } from '@/components/ui/Avatar';
import { useToast } from '@/components/ui/Toast';
import { uploadFile, api } from '@/lib/api';
import type { Student } from '@/lib/types';

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

/**
 * Optional passport photo capture.
 *
 * Files go straight to the object-storage bucket via the API; the database only
 * ever stores the resulting URL. Photos then appear in autosuggest results,
 * which is what stops staff picking the wrong child with a similar name.
 */
export function StudentPhotoUploader({
  student,
  onClose,
  onUpdated,
}: {
  student: Student;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);

  const [preview, setPreview] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const fullName = `${student.first_name} ${student.last_name}`;

  const pick = (selected: File | undefined) => {
    if (!selected) return;
    setError('');

    if (!ACCEPTED.includes(selected.type)) {
      setError('Please choose a JPEG, PNG, or WebP image.');
      return;
    }
    if (selected.size > MAX_BYTES) {
      setError('That photo is larger than 5 MB. Please choose a smaller one.');
      return;
    }

    setFile(selected);
    setPreview(URL.createObjectURL(selected));
  };

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    setError('');

    try {
      const body = new FormData();
      body.append('file', file);
      await uploadFile(`/students/${student.id}/photo`, body);
      toast.success('Photo saved', `${fullName}'s photo is now on their record.`);
      onUpdated();
    } catch (err) {
      setError((err as Error).message || 'The upload failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError('');

    try {
      await api(`/students/${student.id}/photo`, { method: 'DELETE' });
      toast.success('Photo removed');
      onUpdated();
    } catch (err) {
      setError((err as Error).message || 'Could not remove the photo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Passport photo"
      description={`${fullName} · ${student.unique_key}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Close
          </Button>
          {student.photo_url && !file && (
            <Button
              variant="danger"
              onClick={remove}
              loading={busy}
              icon={<Trash2 size={16} />}
            >
              Remove photo
            </Button>
          )}
          {file && (
            <Button onClick={upload} loading={busy} icon={<Upload size={16} />}>
              Save photo
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-5">
        {error && <Alert tone="danger">{error}</Alert>}

        <div className="flex flex-col items-center gap-4">
          <Avatar name={fullName} src={preview ?? student.photo_url} size="xl" />

          <input
            ref={inputRef}
            type="file"
            accept={ACCEPTED.join(',')}
            className="hidden"
            onChange={(e) => pick(e.target.files?.[0])}
          />

          <Button
            variant="secondary"
            onClick={() => inputRef.current?.click()}
            icon={<ImageIcon size={16} />}
            disabled={busy}
          >
            {student.photo_url || preview ? 'Choose a different photo' : 'Choose a photo'}
          </Button>
        </div>

        <Alert tone="info" title="Optional, but recommended">
          A photo makes the student search unmistakable when two children share a name.
          Use a clear, front-facing picture under 5 MB.
        </Alert>
      </div>
    </Modal>
  );
}
