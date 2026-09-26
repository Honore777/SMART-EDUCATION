'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { formatDateLong } from '@/lib/dates';

/**
 * The register is taken per lesson: the teacher assigned to that subject in
 * that class. Rows start blank — nobody is marked until the teacher taps a
 * status — and a saved register loads its values back for correction.
 */
export default function AttendancePage() {
  const t = useTranslations('attendance');
  const user = useAuthStore((s) => s.user);
  const isTeacher = user?.role === 'teacher';

  const [classrooms, setClassrooms] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [students, setStudents] = useState<any[]>([]);
  const [classroomId, setClassroomId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [records, setRecords] = useState<Record<number, string>>({});
  const [alreadySaved, setAlreadySaved] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    api('/academic/classrooms').then(setClassrooms).catch((e: Error) => setError(e.message));
    api('/academic/years/active')
      .then((y: any) => api(`/academic/assignments?academic_year=${encodeURIComponent(y.academic_year)}`))
      .then(setAssignments)
      .catch(() => setAssignments([]));
  }, []);

  // Subjects taught in the selected class. A teacher only sees the lessons
  // they are actually assigned to; staff with wider rights also get the
  // whole-day register.
  const subjectOptions = useMemo(() => {
    const mine = assignments.filter((a) => String(a.classroom_id) === classroomId);
    const visible = isTeacher
      ? mine.filter((a) => a.teacher_id === Number(user?.sub))
      : mine;
    const seen = new Map<number, string>();
    visible.forEach((a) => {
      if (!seen.has(a.subject_id)) seen.set(a.subject_id, a.subject_name);
    });
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [assignments, classroomId, isTeacher, user?.sub]);

  useEffect(() => {
    if (!classroomId) {
      setStudents([]);
      return;
    }
    api(`/students?classroom_id=${classroomId}`)
      .then((d) => setStudents(d.items || []))
      .catch((e: Error) => setError(e.message));
  }, [classroomId]);

  // A teacher must always pick a lesson; reset a stale choice on class change.
  useEffect(() => {
    setSubjectId('');
  }, [classroomId]);

  // Load what was already saved for this class/date/subject so the register can
  // be corrected later instead of being re-entered from scratch.
  useEffect(() => {
    if (students.length === 0) {
      setRecords({});
      return;
    }
    // Registers start blank: nobody is marked until the teacher deliberately
    // taps a status, so "already recorded" can never block a fresh register.
    const base: Record<number, string> = {};
    students.forEach((s: any) => (base[s.id] = ''));

    if (!classroomId || !subjectId || !date) {
      setRecords(base);
      setAlreadySaved(false);
      return;
    }
    api(
      `/attendance?classroom_id=${classroomId}&subject_id=${subjectId}&date=${date}`
    )
      .then((rows: any[]) => {
        const saved = { ...base };
        (rows || []).forEach((r) => {
          saved[r.student_id] = r.status;
        });
        setRecords(saved);
        setAlreadySaved((rows || []).length > 0);
      })
      .catch(() => {
        setRecords(base);
        setAlreadySaved(false);
      });
  }, [students, classroomId, subjectId, date]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (!subjectId) {
      setError(t('select_subject'));
      return;
    }
    const marked = Object.entries(records).filter(([, status]) => status !== '');
    if (marked.length === 0) {
      setError(t('nothing_marked'));
      return;
    }
    try {
      const payload = {
        classroom_id: parseInt(classroomId, 10),
        date,
        subject_id: parseInt(subjectId, 10),
        records: marked.map(([student_id, status]) => ({
          student_id: parseInt(student_id, 10),
          status,
        })),
      };
      await api('/attendance/bulk', { method: 'POST', body: JSON.stringify(payload) });
      setSuccess(alreadySaved ? t('update_success') : t('save_success'));
      setAlreadySaved(true);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const setStatus = (studentId: number, status: string) => {
    setRecords((prev) => ({ ...prev, [studentId]: status }));
  };

  const markAll = (status: string) =>
    setRecords((prev) => {
      const next = { ...prev };
      students.forEach((s: any) => {
        next[s.id] = status;
      });
      return next;
    });

  const markedCount = Object.values(records).filter((s) => s !== '').length;

  const className = classrooms.find((c) => c.id === Number(classroomId))?.name;
  const subjectName = subjectOptions.find((s) => s.id === Number(subjectId))?.name;

  return (
    <DashboardLayout>
      <h1 className="text-2xl font-bold mb-6">{t('title')}</h1>

      <form onSubmit={handleSubmit} className="card space-y-6">
        {error && <p className="text-danger text-sm">{error}</p>}
        {success && <p className="text-success text-sm">{success}</p>}

        <div className="grid md:grid-cols-3 gap-4">
          <div>
            <label className="label">{t('classroom')}</label>
            <select className="input" value={classroomId} onChange={(e) => setClassroomId(e.target.value)} required>
              <option value="" />
              {classrooms.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">{t('subject')}</label>
            <select
              className="input"
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              required
              disabled={!classroomId}
            >
              <option value="">Select the lesson…</option>
              {subjectOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            {classroomId && subjectOptions.length === 0 && (
              <p className="mt-1 text-xs text-slate-500">
                {isTeacher
                  ? 'No subject is assigned to you in this class yet — ask the office to create the assignment.'
                  : 'No subject assignments in this class — assign teachers on the Classes page before attendance can be taken.'}
              </p>
            )}
          </div>
          <div>
            <label className="label">{t('date')}</label>
            <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} required />
          </div>
        </div>

        {students.length > 0 && (
          <div>
            <p className="mb-3 rounded-lg bg-slate-100 px-3 py-2 text-sm font-medium text-slate-700">
              Register for{' '}
              <strong>{className ?? 'class'}</strong>
              {subjectName && <> · <strong>{subjectName}</strong></>}
              {' — '}
              <strong>{formatDateLong(date)}</strong>
              {alreadySaved && (
                <span className="ml-2 rounded-full bg-warning-100 px-2 py-0.5 text-xs font-semibold text-warning-700">
                  {t('already_saved')}
                </span>
              )}
            </p>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-slate-500">
                {t('marked_count', { marked: markedCount, total: students.length })}
                {markedCount < students.length && ` — ${t('unmarked')}`}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => markAll('present')}
                  className="rounded-lg border border-success-200 bg-success-50 px-3 py-1.5 text-sm font-medium text-success-700 hover:bg-success-100"
                >
                  {t('mark_all_present')}
                </button>
                <button
                  type="button"
                  onClick={() => markAll('')}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
                >
                  {t('clear_all')}
                </button>
              </div>
            </div>
          <table className="w-full text-sm">
            <thead className="bg-slate-100 text-left">
              <tr>
                <th className="p-2">Student</th>
                <th className="p-2 text-center">{t('present')}</th>
                <th className="p-2 text-center">{t('absent')}</th>
                <th className="p-2 text-center">{t('late')}</th>
                <th className="p-2 text-center">{t('excused')}</th>
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr key={s.id} className="border-b">
                  <td className="p-2">{s.first_name} {s.last_name}</td>
                  {['present', 'absent', 'late', 'excused'].map((status) => (
                    <td key={status} className="p-2 text-center">
                      <input
                        type="radio"
                        name={`status-${s.id}`}
                        checked={records[s.id] === status}
                        onChange={() => setStatus(s.id, status)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}

        <button type="submit" className="btn-primary w-full md:w-auto">
          {alreadySaved ? t('update_success') : t('submit')}
        </button>
      </form>
    </DashboardLayout>
  );
}
