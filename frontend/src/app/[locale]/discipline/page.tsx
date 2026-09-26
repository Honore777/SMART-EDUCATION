'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ShieldAlert, Plus, Filter, RotateCcw, BellRing } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { StudentSearch } from '@/components/StudentSearch';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import {
  Button,
  Card,
  Input,
  Select,
  Textarea,
  Modal,
  DataTable,
  Badge,
  StatusBadge,
  Alert,
  useToast,
} from '@/components/ui';
import type { Column, PageMeta } from '@/components/ui';
import type { Paginated, StudentSuggestion } from '@/lib/types';

interface Incident {
  id: number;
  student_id: number;
  severity: string;
  description: string;
  action_taken?: string | null;
  parent_notified: boolean;
  date: string;
  classroom_id?: number | null;
  subject_id?: number | null;
  created_at: string;
}

const MANAGER_ROLES = ['owner', 'admin', 'discipline_manager', 'discipline'];

/**
 * Discipline register, owned by the discipline manager.
 *
 * Teachers may report what they witnessed; only the discipline manager and
 * school leadership can amend an entry afterwards to record the action taken.
 */
export default function DisciplinePage() {
  const toast = useToast();
  const role = useAuthStore((s) => s.user?.role) ?? '';
  const isManager = MANAGER_ROLES.includes(role);

  const [rows, setRows] = useState<Incident[]>([]);
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [loading, setLoading] = useState(true);

  const [severityFilter, setSeverityFilter] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Incident | null>(null);
  const [student, setStudent] = useState<StudentSuggestion | null>(null);
  const [classrooms, setClassrooms] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [subjectId, setSubjectId] = useState('');
  const [severity, setSeverity] = useState('low');
  const [description, setDescription] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  const [notifyParent, setNotifyParent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const query = useMemo(() => {
    const params = new URLSearchParams();
    params.set('page', String(page));
    params.set('page_size', String(pageSize));
    if (severityFilter) params.set('severity', severityFilter);
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
    return params.toString();
  }, [page, pageSize, severityFilter, startDate, endDate]);

  const load = useCallback(() => {
    setLoading(true);
    api<Paginated<Incident>>(`/discipline?${query}`)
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
      .catch((err: Error) => toast.error('Could not load incidents', err.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  // Names for the "where" column + the lesson picker in the form.
  useEffect(() => {
    api<any[]>('/academic/classrooms').then(setClassrooms).catch(() => undefined);
    api<any[]>('/academic/subjects').then(setSubjects).catch(() => undefined);
    api<any>('/academic/years/active')
      .then((y) => api<any[]>(`/academic/assignments?academic_year=${encodeURIComponent(y.academic_year)}`))
      .then(setAssignments)
      .catch(() => setAssignments([]));
  }, []);

  useEffect(() => {
    setPage(1);
  }, [severityFilter, startDate, endDate, pageSize]);

  const classroomName = (id?: number | null) =>
    classrooms.find((c) => c.id === id)?.name ?? (id ? `Class ${id}` : null);
  const subjectName = (id?: number | null) =>
    subjects.find((s) => s.id === id)?.name ?? (id ? `Subject ${id}` : null);

  // Lessons the reporter may tag: the student's class, and for a teacher only
  // the subjects they personally teach there.
  const studentClassId = student?.classroom_id ?? null;
  const subjectOptions = useMemo(() => {
    if (!studentClassId) return [];
    const mine = assignments.filter(
      (a) =>
        a.classroom_id === studentClassId &&
        (role !== 'teacher' || a.teacher_id === Number(useAuthStore.getState().user?.sub))
    );
    const seen = new Map<number, string>();
    mine.forEach((a) => {
      if (!seen.has(a.subject_id)) seen.set(a.subject_id, a.subject_name);
    });
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [assignments, studentClassId, role]);

  const openNew = () => {
    setEditing(null);
    setStudent(null);
    setSubjectId('');
    setSeverity('low');
    setDescription('');
    setActionTaken('');
    setNotifyParent(false);
    setFormError('');
    setFormOpen(true);
  };

  const openEdit = (incident: Incident) => {
    setEditing(incident);
    setStudent(null);
    setSubjectId(incident.subject_id ? String(incident.subject_id) : '');
    setSeverity(incident.severity);
    setDescription(incident.description);
    setActionTaken(incident.action_taken ?? '');
    setNotifyParent(incident.parent_notified);
    setFormError('');
    setFormOpen(true);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();

    if (!editing && !student) {
      setFormError('Please select the student this incident relates to.');
      return;
    }

    setSaving(true);
    setFormError('');

    const body = JSON.stringify({
      student_id: editing ? editing.student_id : student!.id,
      severity,
      description: description.trim(),
      action_taken: actionTaken.trim() || null,
      parent_notified: notifyParent,
      classroom_id: editing ? editing.classroom_id : student?.classroom_id ?? undefined,
      subject_id: subjectId ? parseInt(subjectId, 10) : undefined,
    });

    try {
      if (editing) {
        await api(`/discipline/${editing.id}`, { method: 'PATCH', body });
        toast.success('Incident updated');
      } else {
        await api('/discipline', { method: 'POST', body });
        toast.success(
          'Incident recorded',
          severity === 'low' && !notifyParent
            ? 'Guardians were not notified for this low-severity entry.'
            : 'All registered guardians have been notified.'
        );
      }
      setFormOpen(false);
      load();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const columns: Column<Incident>[] = [
    {
      key: 'date',
      header: 'Date',
      className: 'whitespace-nowrap',
      render: (row) => (
        <span className="text-sm text-ink-600">
          {new Date(row.date).toLocaleDateString()}
        </span>
      ),
    },
    {
      key: 'student',
      header: 'Student',
      render: (row) => (
        <span className="font-mono text-xs text-ink-600">#{row.student_id}</span>
      ),
    },
    {
      key: 'where',
      header: 'Where',
      hideOnMobile: true,
      render: (row) => {
        const place = [classroomName(row.classroom_id), subjectName(row.subject_id)]
          .filter(Boolean)
          .join(' · ');
        return place ? (
          <span className="text-sm text-ink-600">{place}</span>
        ) : (
          <span className="text-sm text-ink-400">—</span>
        );
      },
    },
    {
      key: 'severity',
      header: 'Severity',
      render: (row) => <StatusBadge status={row.severity} />,
    },
    {
      key: 'description',
      header: 'What happened',
      className: 'max-w-sm',
      render: (row) => (
        <span className="block truncate text-sm text-ink-700" title={row.description}>
          {row.description}
        </span>
      ),
    },
    {
      key: 'action',
      header: 'Action taken',
      hideOnMobile: true,
      className: 'max-w-xs',
      render: (row) =>
        row.action_taken ? (
          <span className="block truncate text-sm text-ink-600" title={row.action_taken}>
            {row.action_taken}
          </span>
        ) : (
          <Badge tone="warning">Pending</Badge>
        ),
    },
    {
      key: 'notified',
      header: 'Guardians',
      hideOnMobile: true,
      render: (row) =>
        row.parent_notified ? (
          <Badge tone="success" icon={<BellRing size={11} />}>
            Notified
          </Badge>
        ) : (
          <Badge tone="neutral">Not notified</Badge>
        ),
    },
    ...(isManager
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            align: 'right' as const,
            render: (row: Incident) => (
              <Button size="sm" variant="ghost" onClick={() => openEdit(row)}>
                Update
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">Discipline</h1>
          <p className="page-subtitle">
            {isManager
              ? 'You manage this register. Record incidents and close them with the action taken.'
              : 'Report what you witnessed. The discipline manager decides the action taken.'}
          </p>
        </div>
        <Button onClick={openNew} icon={<Plus size={16} />}>
          Record incident
        </Button>
      </div>

      <Card className="mb-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label="Severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
          >
            <option value="">All severities</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </Select>
          <Input
            label="From"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
          <Input
            label="To"
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-ink-100 pt-4">
          <p className="flex items-center gap-1.5 text-sm text-ink-500">
            <Filter size={15} className="text-ink-400" />
            <strong className="text-ink-900">{meta?.total ?? 0}</strong> incidents
          </p>
          <Button
            variant="ghost"
            size="sm"
            icon={<RotateCcw size={14} />}
            onClick={() => {
              setSeverityFilter('');
              setStartDate('');
              setEndDate('');
            }}
          >
            Reset filters
          </Button>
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
        emptyIcon={<ShieldAlert size={26} />}
        emptyTitle="No incidents recorded"
        emptyDescription="A quiet register is a good sign. New entries will appear here."
      />

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? 'Update incident' : 'Record a discipline incident'}
        description={
          editing
            ? 'Record the outcome and any sanction applied.'
            : 'Medium and high severity incidents notify all registered guardians immediately.'
        }
        size="lg"
      >
        <form onSubmit={submit} className="space-y-5">
          {formError && <Alert tone="danger">{formError}</Alert>}

          {!editing && (
            <StudentSearch
              value={student}
              onSelect={(s) => {
                setStudent(s);
                setSubjectId('');
              }}
              label="Student"
              hint="Search the official record so the incident attaches to the right child."
              required
            />
          )}

          {!editing && student && (
            <Select
              label="During which lesson?"
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              hint={
                role === 'teacher'
                  ? `Only subjects you teach in ${classroomName(studentClassId) ?? 'this class'} are listed.`
                  : 'Recorded against the student’s class; pick a subject if it happened in a lesson.'
              }
            >
              <option value="">
                Not linked to a lesson{classroomName(studentClassId) ? ` — ${classroomName(studentClassId)}` : ''}
              </option>
              {subjectOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          )}

          <Select
            label="Severity"
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
            hint="Medium and high automatically notify guardians."
          >
            <option value="low">Low — noted internally</option>
            <option value="medium">Medium — guardians notified</option>
            <option value="high">High — guardians notified urgently</option>
          </Select>

          <Textarea
            label="What happened"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe the incident factually, including date, place, and who was involved."
            required
          />

          <Textarea
            label="Action taken"
            value={actionTaken}
            onChange={(e) => setActionTaken(e.target.value)}
            placeholder="e.g. Verbal warning issued and guardian meeting scheduled."
            hint="Can be filled in later by the discipline manager."
          />

          {severity === 'low' && (
            <label className="flex items-start gap-2.5 rounded-xl bg-ink-50 p-3">
              <input
                type="checkbox"
                className="checkbox mt-0.5"
                checked={notifyParent}
                onChange={(e) => setNotifyParent(e.target.checked)}
              />
              <span className="text-sm text-ink-600">
                Notify guardians anyway for this low-severity incident
              </span>
            </label>
          )}

          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {editing ? 'Save changes' : 'Record incident'}
            </Button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
