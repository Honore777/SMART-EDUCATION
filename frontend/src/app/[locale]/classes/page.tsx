'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Plus,
  School,
  BookOpen,
  UserCheck,
  Trash2,
  Pencil,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api } from '@/lib/api';
import {
  Button,
  Card,
  Input,
  Select,
  Modal,
  DataTable,
  Badge,
  Alert,
  useToast,
} from '@/components/ui';
import type { Column } from '@/components/ui';
import type { AcademicYear, Classroom, StaffUser } from '@/lib/types';

interface Subject {
  id: number;
  name: string;
  code?: string | null;
}

interface Assignment {
  id: number;
  classroom_id: number;
  classroom_name: string;
  subject_id: number;
  subject_name: string;
  teacher_id: number;
  teacher_name: string;
}

/** Staff who may lead a class or teach a subject. */
const TEACHABLE_ROLES = new Set(['head_of_class', 'teacher', 'admin', 'owner']);

export default function ClassesPage() {
  const toast = useToast();

  const [years, setYears] = useState<AcademicYear[]>([]);
  const [year, setYear] = useState('');
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [staff, setStaff] = useState<StaffUser[]>([]);
  const [loading, setLoading] = useState(true);

  const [classModal, setClassModal] = useState<'closed' | 'new' | Classroom>('closed');
  const [classForm, setClassForm] = useState({ name: '', level: '', head_of_class_id: '', academic_year: '' });
  const [subjectOpen, setSubjectOpen] = useState(false);
  const [subjectForm, setSubjectForm] = useState({ name: '', code: '' });
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignForm, setAssignForm] = useState({ classroom_id: '', subject_id: '', teacher_id: '' });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const teachers = useMemo(
    () => staff.filter((u) => u.is_active && TEACHABLE_ROLES.has(u.role)),
    [staff]
  );

  const headName = useCallback(
    (id?: number | null) => staff.find((u) => u.id === id)?.full_name ?? '—',
    [staff]
  );

  const load = useCallback(async (selectedYear: string) => {
    setLoading(true);
    try {
      const params = selectedYear ? `?academic_year=${encodeURIComponent(selectedYear)}` : '';
      const [cls, subs, asg, users] = await Promise.all([
        api<Classroom[]>(`/academic/classrooms${params}`),
        api<Subject[]>('/academic/subjects'),
        api<Assignment[]>(`/academic/assignments${params}`),
        api<{ items: StaffUser[] }>('/users'),
      ]);
      setClassrooms(cls);
      setSubjects(subs);
      setAssignments(asg);
      setStaff(users.items);
    } catch (err) {
      toast.error('Could not load classes', (err as Error).message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [yrList, active] = await Promise.all([
          api<AcademicYear[]>('/academic/years'),
          api<{ academic_year: string }>('/academic/years/active'),
        ]);
        setYears(yrList);
        const y = active.academic_year || yrList[0]?.year || '';
        setYear(y);
        await load(y);
      } catch (err) {
        toast.error('Could not load academic years', (err as Error).message);
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openNewClass = () => {
    setClassForm({ name: '', level: '', head_of_class_id: '', academic_year: year });
    setFormError('');
    setClassModal('new');
  };

  const openEditClass = (room: Classroom) => {
    setClassForm({
      name: room.name,
      level: room.level,
      head_of_class_id: room.head_of_class_id ? String(room.head_of_class_id) : '',
      academic_year: room.academic_year,
    });
    setFormError('');
    setClassModal(room);
  };

  const saveClass = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      const body = {
        name: classForm.name.trim(),
        level: classForm.level.trim(),
        head_of_class_id: classForm.head_of_class_id ? parseInt(classForm.head_of_class_id, 10) : null,
        academic_year: classForm.academic_year,
      };
      if (!editingClass) {
        await api('/academic/classrooms', { method: 'POST', body: JSON.stringify(body) });
        toast.success('Class created');
      } else {
        await api(`/academic/classrooms/${editingClass.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
        toast.success('Class updated');
      }
      setClassModal('closed');
      load(year);
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const saveSubject = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      await api('/academic/subjects', {
        method: 'POST',
        body: JSON.stringify({ name: subjectForm.name.trim(), code: subjectForm.code.trim() || null }),
      });
      toast.success('Subject created');
      setSubjectForm({ name: '', code: '' });
      setSubjectOpen(false);
      load(year);
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const saveAssignment = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      await api('/academic/assignments', {
        method: 'POST',
        body: JSON.stringify({
          classroom_id: parseInt(assignForm.classroom_id, 10),
          subject_id: parseInt(assignForm.subject_id, 10),
          teacher_id: parseInt(assignForm.teacher_id, 10),
        }),
      });
      toast.success('Teacher assigned');
      setAssignForm({ classroom_id: '', subject_id: '', teacher_id: '' });
      setAssignOpen(false);
      load(year);
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const removeAssignment = async (id: number) => {
    try {
      await api(`/academic/assignments/${id}`, { method: 'DELETE' });
      toast.success('Assignment removed');
      load(year);
    } catch (err) {
      toast.error('Could not remove assignment', (err as Error).message);
    }
  };

  const editingClass = classModal !== 'new' && classModal !== 'closed' ? classModal : null;

  const classColumns: Column<Classroom>[] = [
    { key: 'name', header: 'Class', render: (row) => <span className="font-medium text-ink-900">{row.name}</span> },
    { key: 'level', header: 'Level', render: (row) => <span className="text-ink-600">{row.level}</span>, hideOnMobile: true },
    {
      key: 'head',
      header: 'Head of class',
      render: (row) =>
        row.head_of_class_id ? (
          <Badge tone="info" dot>{headName(row.head_of_class_id)}</Badge>
        ) : (
          <span className="text-ink-400">Not assigned</span>
        ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (row) => (
        <button
          type="button"
          onClick={() => openEditClass(row)}
          className="btn-icon"
          title="Edit class / assign head"
          aria-label={`Edit ${row.name}`}
        >
          <Pencil size={16} />
        </button>
      ),
    },
  ];

  const assignmentColumns: Column<Assignment>[] = [
    { key: 'class', header: 'Class', render: (row) => <span className="font-medium text-ink-900">{row.classroom_name}</span> },
    { key: 'subject', header: 'Subject', render: (row) => row.subject_name },
    { key: 'teacher', header: 'Teacher', render: (row) => row.teacher_name },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (row) => (
        <button
          type="button"
          onClick={() => removeAssignment(row.id)}
          className="btn-icon hover:text-danger-600"
          title="Remove assignment"
          aria-label={`Remove ${row.subject_name} assignment`}
        >
          <Trash2 size={16} />
        </button>
      ),
    },
  ];

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">Classes & Subjects</h1>
          <p className="page-subtitle">
            Create classes, choose who leads each one, and assign teachers to subjects.
          </p>
        </div>
        <Select label="Academic year" value={year} onChange={(e) => { setYear(e.target.value); load(e.target.value); }}>
          {years.map((y) => (
            <option key={y.id} value={y.year}>
              {y.year}{y.is_active ? ' (active)' : ''}
            </option>
          ))}
        </Select>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-semibold text-ink-900">
              <School size={18} className="text-ink-400" /> Classes
            </h2>
            <Button size="sm" onClick={openNewClass} icon={<Plus size={15} />}>New class</Button>
          </div>
          <DataTable
            columns={classColumns}
            rows={classrooms}
            rowKey={(row) => row.id}
            loading={loading}
            emptyTitle="No classes yet"
            emptyDescription="Create the classes for this year — P5 A, S2 B, and so on — then assign a head of class."
            emptyAction={<Button onClick={openNewClass} icon={<Plus size={15} />}>New class</Button>}
          />
        </Card>

        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-semibold text-ink-900">
              <BookOpen size={18} className="text-ink-400" /> Subjects
            </h2>
            <Button size="sm" onClick={() => { setSubjectForm({ name: '', code: '' }); setFormError(''); setSubjectOpen(true); }} icon={<Plus size={15} />}>
              New subject
            </Button>
          </div>
          {subjects.length ? (
            <ul className="divide-y divide-ink-100">
              {subjects.map((s) => (
                <li key={s.id} className="flex items-center justify-between py-2.5 text-sm">
                  <span className="font-medium text-ink-900">{s.name}</span>
                  {s.code && <Badge tone="neutral">{s.code}</Badge>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-6 text-center text-sm text-ink-500">
              No subjects yet — add Maths, English, Science…
            </p>
          )}
        </Card>
      </div>

      <Card className="mt-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-semibold text-ink-900">
            <UserCheck size={18} className="text-ink-400" /> Teaching assignments
          </h2>
          <Button
            size="sm"
            onClick={() => { setAssignForm({ classroom_id: '', subject_id: '', teacher_id: '' }); setFormError(''); setAssignOpen(true); }}
            icon={<Plus size={15} />}
          >
            Assign teacher
          </Button>
        </div>
        <DataTable
          columns={assignmentColumns}
          rows={assignments}
          rowKey={(row) => row.id}
          loading={loading}
          emptyTitle="No assignments yet"
          emptyDescription="Assign each subject in each class to the teacher who will teach it — marks entry depends on this."
        />
      </Card>

      {/* Class create / edit */}
      <Modal
        open={classModal !== 'closed'}
        onClose={() => setClassModal('closed')}
        title={editingClass ? `Edit ${editingClass.name}` : 'New class'}
        description="The head of class manages this class's register, students, and parent codes."
      >
        <form onSubmit={saveClass} className="space-y-5">
              {formError && <Alert tone="danger">{formError}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Class name" value={classForm.name} onChange={(e) => setClassForm({ ...classForm, name: e.target.value })} placeholder="e.g. P5 A" autoFocus required />
            <Input label="Level" value={classForm.level} onChange={(e) => setClassForm({ ...classForm, level: e.target.value })} placeholder="e.g. Primary 5" required />
          </div>
          <Select label="Head of class" value={classForm.head_of_class_id} onChange={(e) => setClassForm({ ...classForm, head_of_class_id: e.target.value })}>
            <option value="">Not assigned</option>
            {teachers.map((u) => (
              <option key={u.id} value={u.id}>{u.full_name}</option>
            ))}
          </Select>
          <Select label="Academic year" value={classForm.academic_year} onChange={(e) => setClassForm({ ...classForm, academic_year: e.target.value })} required>
            {years.map((y) => (
              <option key={y.id} value={y.year}>{y.year}{y.is_active ? ' (active)' : ''}</option>
            ))}
          </Select>
          <div className="flex justify-end gap-3 pt-1">
            <Button type="button" variant="secondary" onClick={() => setClassModal('closed')}>Cancel</Button>
            <Button type="submit" loading={saving}>{classModal === 'new' ? 'Create class' : 'Save changes'}</Button>
          </div>
        </form>
      </Modal>

      {/* Subject */}
      <Modal open={subjectOpen} onClose={() => setSubjectOpen(false)} title="New subject">
        <form onSubmit={saveSubject} className="space-y-5">
          {formError && <Alert tone="danger">{formError}</Alert>}
          <Input label="Subject name" value={subjectForm.name} onChange={(e) => setSubjectForm({ ...subjectForm, name: e.target.value })} placeholder="e.g. Mathematics" autoFocus required />
          <Input label="Code (optional)" value={subjectForm.code} onChange={(e) => setSubjectForm({ ...subjectForm, code: e.target.value })} placeholder="e.g. MATH" />
          <div className="flex justify-end gap-3 pt-1">
            <Button type="button" variant="secondary" onClick={() => setSubjectOpen(false)}>Cancel</Button>
            <Button type="submit" loading={saving}>Create subject</Button>
          </div>
        </form>
      </Modal>

      {/* Assignment */}
      <Modal open={assignOpen} onClose={() => setAssignOpen(false)} title="Assign teacher" description="Pick the class, the subject, and the teacher.">
        <form onSubmit={saveAssignment} className="space-y-5">
          {formError && <Alert tone="danger">{formError}</Alert>}
          <Select label="Class" value={assignForm.classroom_id} onChange={(e) => setAssignForm({ ...assignForm, classroom_id: e.target.value })} required>
            <option value="">Select a class…</option>
            {classrooms.map((c) => (
              <option key={c.id} value={c.id}>{c.name} · {c.academic_year}</option>
            ))}
          </Select>
          <Select label="Subject" value={assignForm.subject_id} onChange={(e) => setAssignForm({ ...assignForm, subject_id: e.target.value })} required>
            <option value="">Select a subject…</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
          <Select label="Teacher" value={assignForm.teacher_id} onChange={(e) => setAssignForm({ ...assignForm, teacher_id: e.target.value })} required>
            <option value="">Select a teacher…</option>
            {teachers.map((u) => (
              <option key={u.id} value={u.id}>{u.full_name}</option>
            ))}
          </Select>
          <div className="flex justify-end gap-3 pt-1">
            <Button type="button" variant="secondary" onClick={() => setAssignOpen(false)}>Cancel</Button>
            <Button type="submit" loading={saving}>Assign</Button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
