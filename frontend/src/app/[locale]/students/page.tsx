'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  UserPlus,
  Search,
  Users,
  KeyRound,
  Camera,
  UserMinus,
  User,
  FileSpreadsheet,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { StudentPhotoUploader } from '@/components/students/StudentPhotoUploader';
import { StudentImporter } from '@/components/students/StudentImporter';
import { PhotoImporter } from '@/components/students/PhotoImporter';
import { ParentCodeDialog } from '@/components/students/ParentCodeDialog';
import { api, uploadFile } from '@/lib/api';
import { useDebounce } from '@/hooks/useDebounce';
import {
  Button,
  Card,
  Input,
  Select,
  Modal,
  DataTable,
  Avatar,
  Badge,
  Alert,
  useToast,
} from '@/components/ui';
import type { Column, PageMeta } from '@/components/ui';
import type { Classroom, Paginated, Student } from '@/lib/types';

interface StudentRow extends Student {
  guardian_count?: number;
}

const BLANK_FORM = {
  first_name: '',
  last_name: '',
  unique_key: '',
  gender: '',
  date_of_birth: '',
  classroom_id: '',
};

export default function StudentsPage() {
  const t = useTranslations('students');
  const ti = useTranslations('imports.students');
  const toast = useToast();

  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [classroomId, setClassroomId] = useState('');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 300);

  const [rows, setRows] = useState<StudentRow[]>([]);
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [loading, setLoading] = useState(true);

  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState(BLANK_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [dupWarning, setDupWarning] = useState('');

  const [importOpen, setImportOpen] = useState(false);
  const [photosOpen, setPhotosOpen] = useState(false);

  const [photoTarget, setPhotoTarget] = useState<StudentRow | null>(null);
  const [codeTarget, setCodeTarget] = useState<StudentRow | null>(null);
  const [removeTarget, setRemoveTarget] = useState<StudentRow | null>(null);
  const [removeReason, setRemoveReason] = useState<'transferred' | 'withdrawn'>('transferred');

  const classroomName = useCallback(
    (id: number) => classrooms.find((c) => c.id === id)?.name ?? '—',
    [classrooms]
  );

  useEffect(() => {
    api<Classroom[]>('/academic/classrooms')
      .then((rooms) => {
        setClassrooms(rooms);
        // A head of class only ever sees their own class — preselect it so
        // registering a student takes one click less and can never land in
        // the wrong class.
        if (rooms.length === 1) {
          setForm((f) => (f.classroom_id ? f : { ...f, classroom_id: String(rooms[0].id) }));
        }
      })
      .catch(() => toast.error('Could not load classes'));
    // Loading the class list once on mount is intentional.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    params.set('page', String(page));
    params.set('page_size', String(pageSize));
    if (classroomId) params.set('classroom_id', classroomId);
    if (debouncedSearch.trim()) params.set('q', debouncedSearch.trim());
    return params.toString();
  }, [page, pageSize, classroomId, debouncedSearch]);

  const load = useCallback(() => {
    setLoading(true);
    api<Paginated<StudentRow>>(`/students?${query}`)
      .then((data) => {
        setRows(data.items);
        setMeta({
          page: data.page,
          page_size: data.page_size,
          total: data.total,
          total_pages: data.total_pages,
          has_next: data.has_next,
          has_prev: data.has_prev,
        });
      })
      .catch((err: Error) => toast.error('Could not load students', err.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  // Any filter change should return to the first page.
  useEffect(() => {
    setPage(1);
  }, [classroomId, debouncedSearch, pageSize]);

  const pickPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setPhoto(file);
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoPreview(file ? URL.createObjectURL(file) : '');
  };

  const resetAddForm = () => {
    setForm(BLANK_FORM);
    setPhoto(null);
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoPreview('');
    setDupWarning('');
    setFormError('');
  };

  const addStudent = async (force = false) => {
    setSaving(true);
    setFormError('');

    try {
      const created = await api<Student>('/students', {
        method: 'POST',
        body: JSON.stringify({
          first_name: form.first_name.trim(),
          last_name: form.last_name.trim(),
          unique_key: form.unique_key.trim(),
          gender: form.gender || null,
          date_of_birth: form.date_of_birth || null,
          classroom_id: parseInt(form.classroom_id, 10),
          force,
        }),
      });

      if (photo) {
        const body = new FormData();
        body.append('file', photo);
        try {
          await uploadFile(`/students/${created.id}/photo`, body);
        } catch {
          toast.error('Student saved, but the photo could not be uploaded', 'You can add it later from the students list.');
        }
      }

      toast.success(
        'Student registered',
        'Next, generate a parent code so the guardian can sign up.'
      );
      resetAddForm();
      setAddOpen(false);
      load();
    } catch (err) {
      const message = (err as Error).message;
      if (message.startsWith('Possible duplicate')) {
        setDupWarning(message);
      } else {
        setFormError(message);
      }
    } finally {
      setSaving(false);
    }
  };

  const removeFromClass = async () => {
    if (!removeTarget) return;

    try {
      await api(`/enrollment/roster/${removeTarget.classroom_id}/remove`, {
        method: 'POST',
        body: JSON.stringify({
          student_id: removeTarget.id,
          reason: removeReason,
        }),
      });
      toast.success(
        'Removed from the class list',
        'All past attendance, marks, and fees are kept.'
      );
      setRemoveTarget(null);
      load();
    } catch (err) {
      toast.error('Could not remove the student', (err as Error).message);
    }
  };

  const columns: Column<StudentRow>[] = [
    {
      key: 'student',
      header: 'Student',
      render: (row) => (
        <div className="flex items-center gap-3">
          <Avatar
            name={`${row.first_name} ${row.last_name}`}
            src={row.photo_url}
            size="sm"
          />
          <div className="min-w-0">
            <p className="truncate font-medium text-ink-900">
              {row.first_name} {row.last_name}
            </p>
            <p className="truncate text-xs text-ink-500">{row.unique_key}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'class',
      header: 'Class',
      hideOnMobile: true,
      render: (row) => classroomName(row.classroom_id),
    },
    {
      key: 'gender',
      header: 'Gender',
      hideOnMobile: true,
      render: (row) => (
        <span className="capitalize text-ink-600">{row.gender || '—'}</span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      hideOnMobile: true,
      render: (row) =>
        row.active ? (
          <Badge tone="success" dot>
            Active
          </Badge>
        ) : (
          <Badge tone="neutral" dot>
            Left
          </Badge>
        ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (row) => (
        <div className="flex items-center justify-end gap-1">
          <button
            type="button"
            onClick={() => setPhotoTarget(row)}
            className="btn-icon"
            title="Upload passport photo"
            aria-label={`Upload photo for ${row.first_name}`}
          >
            <Camera size={16} />
          </button>
          <button
            type="button"
            onClick={() => setCodeTarget(row)}
            className="btn-icon"
            title="Generate parent access code"
            aria-label={`Generate parent code for ${row.first_name}`}
          >
            <KeyRound size={16} />
          </button>
          <button
            type="button"
            onClick={() => {
              setRemoveTarget(row);
              setRemoveReason('transferred');
            }}
            className="btn-icon hover:text-danger-600"
            title="Remove from class list"
            aria-label={`Remove ${row.first_name} from the class list`}
          >
            <UserMinus size={16} />
          </button>
        </div>
      ),
    },
  ];

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('title')}</h1>
          <p className="page-subtitle">
            The school office owns these records. Every other module looks students up
            from here, so names stay identical everywhere.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setPhotosOpen(true)} icon={<Camera size={16} />}>
            {ti('photos_button')}
          </Button>
          <Button variant="secondary" onClick={() => setImportOpen(true)} icon={<FileSpreadsheet size={16} />}>
            {ti('import_button')}
          </Button>
          <Button onClick={() => setAddOpen(true)} icon={<UserPlus size={16} />}>
            {t('add')}
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Card className="mb-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Input
            label="Search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name or admission number"
            leftIcon={<Search size={16} />}
          />
          <Select
            label={t('classroom')}
            value={classroomId}
            onChange={(e) => setClassroomId(e.target.value)}
          >
            <option value="">All classes</option>
            {classrooms.map((classroom) => (
              <option key={classroom.id} value={classroom.id}>
                {classroom.name} · {classroom.academic_year}
              </option>
            ))}
          </Select>
          <div className="flex items-end">
            <div className="flex w-full items-center gap-2 rounded-xl bg-ink-50 px-3 py-2.5 text-sm text-ink-600">
              <Users size={16} className="text-ink-400" />
              <span>
                <strong className="text-ink-900">{meta?.total ?? 0}</strong> students
              </span>
            </div>
          </div>
        </div>
      </Card>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        loading={loading}
        meta={meta}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyIcon={<User size={26} />}
        emptyTitle={t('no_students')}
        emptyDescription="Register a student to start recording attendance, marks, and fees."
        emptyAction={
          <Button onClick={() => setAddOpen(true)} icon={<UserPlus size={16} />}>
            {t('add')}
          </Button>
        }
      />

      {/* Add student */}
      <Modal
        open={addOpen}
        onClose={() => { setAddOpen(false); resetAddForm(); }}
        title={t('add')}
        description="Create the official record. A parent code can be issued straight afterwards."
        size="lg"
      >
        <form id="add-student" onSubmit={(e) => { e.preventDefault(); addStudent(); }} className="space-y-5">
          {formError && <Alert tone="danger">{formError}</Alert>}
          {dupWarning && (
            <Alert tone="warning" title="Possible duplicate">
              <p>{dupWarning}</p>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="mt-2"
                loading={saving}
                onClick={() => addStudent(true)}
              >
                This is a different child — register anyway
              </Button>
            </Alert>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label={t('first_name')}
              value={form.first_name}
              onChange={(e) => setForm({ ...form, first_name: e.target.value })}
              autoFocus
              required
            />
            <Input
              label={t('last_name')}
              value={form.last_name}
              onChange={(e) => setForm({ ...form, last_name: e.target.value })}
              required
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label={t('unique_key')}
              value={form.unique_key}
              onChange={(e) => setForm({ ...form, unique_key: e.target.value })}
              placeholder="e.g. 2026-P5-014"
              hint="Must be unique across the whole school."
              required
            />
            <Select
              label={t('classroom')}
              value={form.classroom_id}
              onChange={(e) => setForm({ ...form, classroom_id: e.target.value })}
              required
            >
              <option value="">Select a class…</option>
              {classrooms.map((classroom) => (
                <option key={classroom.id} value={classroom.id}>
                  {classroom.name} · {classroom.academic_year}
                </option>
              ))}
            </Select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label={t('gender')}
              value={form.gender}
              onChange={(e) => setForm({ ...form, gender: e.target.value })}
            >
              <option value="">Not specified</option>
              <option value="male">Male</option>
              <option value="female">Female</option>
            </Select>
            <Input
              label={t('dob')}
              type="date"
              value={form.date_of_birth}
              onChange={(e) => setForm({ ...form, date_of_birth: e.target.value })}
            />
          </div>

          <div>
            <span className="mb-1.5 block text-sm font-medium text-ink-700">
              Passport photo <span className="font-normal text-ink-400">(optional)</span>
            </span>
            <div className="flex items-center gap-3">
              <Avatar
                name={`${form.first_name} ${form.last_name}`}
                src={photoPreview || null}
                size="lg"
              />
              <label className="btn-secondary inline-flex cursor-pointer items-center gap-2 text-sm">
                <Camera size={15} />
                {photo ? photo.name : 'Choose a photo…'}
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={pickPhoto}
                />
              </label>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-1">
            <Button type="button" variant="secondary" onClick={() => { setAddOpen(false); resetAddForm(); }}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {t('save')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Bulk import */}
      <StudentImporter
        open={importOpen}
        classrooms={classrooms}
        onClose={() => setImportOpen(false)}
        onDone={load}
      />
      <PhotoImporter
        open={photosOpen}
        onClose={() => setPhotosOpen(false)}
        onDone={load}
      />

      {/* Photo */}
      {photoTarget && (
        <StudentPhotoUploader
          student={photoTarget}
          onClose={() => setPhotoTarget(null)}
          onUpdated={() => {
            setPhotoTarget(null);
            load();
          }}
        />
      )}

      {/* Parent code */}
      {codeTarget && (
        <ParentCodeDialog
          student={codeTarget}
          onClose={() => setCodeTarget(null)}
        />
      )}

      {/* Remove from class */}
      <Modal
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        title="Remove from class list"
        description={
          removeTarget
            ? `${removeTarget.first_name} ${removeTarget.last_name} will no longer appear on the register.`
            : undefined
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoveTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={removeFromClass}>
              Remove
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label="Reason"
            value={removeReason}
            onChange={(e) =>
              setRemoveReason(e.target.value as 'transferred' | 'withdrawn')
            }
          >
            <option value="transferred">Transferred to another school</option>
            <option value="withdrawn">Withdrawn / left</option>
          </Select>

          <Alert tone="info" title="Nothing is deleted">
            Attendance, marks, discipline records, and payments already recorded for this
            student remain in the system and in all reports.
          </Alert>
        </div>
      </Modal>
    </DashboardLayout>
  );
}
