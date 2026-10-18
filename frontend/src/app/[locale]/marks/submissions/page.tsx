'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  CalendarCheck2, CheckCircle2, ClipboardList, FileCheck2, RotateCcw,
  Search, SendHorizonal,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { cn } from '@/lib/cn';
import {
  Alert, Badge, Button, Card, Select, EmptyState, useToast,
} from '@/components/ui';
import type { Classroom } from '@/lib/types';

interface AssessmentEvent {
  id: number;
  subject_id: number;
  subject_name: string;
  type: 'quiz' | 'test' | 'exam';
  title: string | null;
  term: string;
  academic_year: string;
  date: string | null;
  marked_count: number;
  average_pct: number | null;
}

interface Batch {
  id: number;
  classroom_id: number;
  classroom_name: string;
  term: string;
  academic_year: string;
  title: string;
  status: 'open' | 'frozen' | 'published';
  subjects_expected: number;
  subjects_submitted: number;
}

interface Selection {
  id: number;
  subject_id: number;
  status: 'draft' | 'submitted' | 'returned';
  event_ids: number[];
}

interface Assignment {
  classroom_id: number;
  subject_id: number;
  subject_name: string;
  teacher_id: number;
}

const TYPE_TONE = { quiz: 'info', test: 'warning', exam: 'danger' } as const;
const SEL_TONE = { draft: 'neutral', submitted: 'success', returned: 'warning', pending: 'neutral' } as const;

const eventLabel = (e: AssessmentEvent, fallback: string) =>
  e.title || `${fallback} · ${e.date ?? ''}`;

/**
 * For each report batch the head of class opens, the teacher ticks which of
 * their sittings (Quiz 1, Mid-term test…) count, then submits. Drafts and
 * returned selections stay editable while the batch is open.
 */
export default function SubmissionsPage() {
  const t = useTranslations('submissions');
  const tm = useTranslations('marks');
  const tc = useTranslations('common');
  const toast = useToast();
  const user = useAuthStore((s) => s.user);
  // The office and head of studies may still adjust a frozen batch's
  // selections — teachers and heads of class see it read-only.
  const canOversee = ['owner', 'admin', 'head_of_studies'].includes(user?.role ?? '');

  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [classroomId, setClassroomId] = useState('');
  const [batches, setBatches] = useState<Batch[]>([]);
  const [events, setEvents] = useState<Record<number, AssessmentEvent[]>>({});
  const [selections, setSelections] = useState<Record<number, Selection[]>>({});
  const [checked, setChecked] = useState<Record<string, Set<number>>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [eventQueries, setEventQueries] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([
      api<Classroom[]>('/academic/classrooms'),
      api<{ academic_year: string }>('/academic/years/active'),
    ])
      .then(async ([rooms, active]) => {
        setClassrooms(rooms);
        const year = active?.academic_year;
        const a = await api<Assignment[]>(
          `/academic/assignments${year ? `?academic_year=${encodeURIComponent(year)}` : ''}`
        );
        const mine = a.filter((x) => x.teacher_id === Number(user?.sub));
        setAssignments(user?.role === 'teacher' ? mine : a);
        const myRooms = user?.role === 'teacher' ? rooms.filter((r) => mine.some((m) => m.classroom_id === r.id)) : rooms;
        if (myRooms.length === 1) setClassroomId(String(myRooms[0].id));
      })
      .catch((e: Error) => setError(e.message));
  }, [user?.sub, user?.role]);

  const mySubjects = useMemo(() => {
    const seen = new Map<number, string>();
    assignments
      .filter((a) => String(a.classroom_id) === classroomId)
      .forEach((a) => !seen.has(a.subject_id) && seen.set(a.subject_id, a.subject_name));
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [assignments, classroomId]);

  const loadBatchData = useCallback(async () => {
    if (!classroomId) return;
    const bs = await api<Batch[]>(`/marks/batches?classroom_id=${classroomId}`);
    setBatches(bs);
    for (const b of bs) {
      const qs = new URLSearchParams({
        classroom_id: classroomId, term: b.term, academic_year: b.academic_year,
      });
      const [ev, sel] = await Promise.all([
        api<AssessmentEvent[]>(`/marks/events?${qs}`),
        api<Selection[]>(`/marks/batches/${b.id}/selections`),
      ]);
      setEvents((prev) => ({ ...prev, [b.id]: ev }));
      setSelections((prev) => ({ ...prev, [b.id]: sel }));
      // Prefill the checkboxes from any existing selection.
      setChecked((prev) => {
        const next = { ...prev };
        sel.forEach((s) => (next[`${b.id}:${s.subject_id}`] = new Set(s.event_ids)));
        return next;
      });
    }
  }, [classroomId]);

  useEffect(() => {
    setBatches([]);
    setEvents({});
    setSelections({});
    loadBatchData().catch((e: Error) => setError(e.message));
  }, [loadBatchData]);

  const key = (batchId: number, subjectId: number) => `${batchId}:${subjectId}`;
  const selectionFor = (batchId: number, subjectId: number) =>
    (selections[batchId] || []).find((s) => s.subject_id === subjectId);

  const toggle = (batchId: number, subjectId: number, eventId: number) => {
    const k = key(batchId, subjectId);
    setChecked((prev) => {
      const next = new Set(prev[k] ?? []);
      next.has(eventId) ? next.delete(eventId) : next.add(eventId);
      return { ...prev, [k]: next };
    });
  };

  const save = async (batchId: number, subjectId: number, submit: boolean) => {
    const k = key(batchId, subjectId);
    setSavingKey(k);
    try {
      const sel = await api<Selection>(`/marks/batches/${batchId}/selections/${subjectId}`, {
        method: 'PUT',
        body: JSON.stringify({
          event_ids: Array.from(checked[k] ?? []),
          submit,
        }),
      });
      setSelections((prev) => ({
        ...prev,
        [batchId]: [...(prev[batchId] || []).filter((s) => s.subject_id !== subjectId), sel],
      }));
      toast.success(submit ? t('submitted_toast') : t('draft_toast'));
      if (submit) loadBatchData().catch(() => {});
    } catch (err) {
      toast.error(tc('error'), (err as Error).message);
    } finally {
      setSavingKey(null);
    }
  };

  const open = batches.filter((b) => b.status === 'open');
  const closed = batches.filter((b) => b.status !== 'open');

  const batchCard = (b: Batch, readOnly: boolean) => {
    const ev = events[b.id] || [];
    return (
      <Card key={b.id} className="mb-5 overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-200 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
              <FileCheck2 size={17} />
            </span>
            <div>
              <h2 className="font-semibold text-ink-900">{b.title}</h2>
              <p className="text-sm text-ink-500">{b.classroom_name} · {b.term} · {b.academic_year}</p>
            </div>
          </div>
          <Badge
            tone={b.status === 'open' ? 'info' : b.status === 'frozen' ? 'warning' : 'success'}
            dot
          >
            {t(`batch_${b.status}`)}
          </Badge>
        </div>

        {mySubjects.length === 0 ? (
          <div className="p-5">
            <EmptyState title={t('no_subjects')} description={t('no_subjects_hint')} />
          </div>
        ) : (
          mySubjects.map((subject) => {
            const k = key(b.id, subject.id);
            const q = (eventQueries[k] ?? '').trim().toLowerCase();
            const allSubjectEvents = ev.filter((e) => e.subject_id === subject.id);
            const subjectEvents = q
              ? allSubjectEvents.filter((e) =>
                  (e.title ?? '').toLowerCase().includes(q) ||
                  (e.date ?? '').includes(q) ||
                  tm(`type_${e.type}`).toLowerCase().includes(q))
              : allSubjectEvents;
            const sel = selectionFor(b.id, subject.id);
            const selStatus = sel?.status ?? 'pending';
            const chosen = checked[k] ?? new Set<number>();
            // Frozen batches stay editable for the head of studies / office;
            // published ones are locked for everyone.
            const locked = b.status === 'published' || (readOnly && !canOversee);
            return (
              <div key={subject.id} className="border-b border-ink-100 px-5 py-4 last:border-0">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="font-medium text-ink-900">{subject.name}</h3>
                    <Badge tone={SEL_TONE[selStatus]} dot>{t(`sel_${selStatus}`)}</Badge>
                    {sel?.status === 'returned' && (
                      <span className="inline-flex items-center gap-1 text-xs text-warning-600">
                        <RotateCcw size={12} /> {t('returned_hint')}
                      </span>
                    )}
                  </div>
                  {!locked && (
                    <div className="flex gap-2">
                      <Button
                        size="sm" variant="secondary"
                        loading={savingKey === key(b.id, subject.id)}
                        onClick={() => save(b.id, subject.id, false)}
                      >
                        {t('save_draft')}
                      </Button>
                      <Button
                        size="sm"
                        loading={savingKey === key(b.id, subject.id)}
                        disabled={chosen.size === 0}
                        onClick={() => save(b.id, subject.id, true)}
                        icon={<SendHorizonal size={14} />}
                      >
                        {sel?.status === 'submitted' ? t('resubmit') : t('submit')}
                      </Button>
                    </div>
                  )}
                </div>

                {allSubjectEvents.length > 4 && (
                  <div className="relative mb-3 max-w-xs">
                    <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
                    <input
                      value={eventQueries[k] ?? ''}
                      onChange={(e) => setEventQueries({ ...eventQueries, [k]: e.target.value })}
                      placeholder={t('search_events')}
                      className="w-full rounded-lg border border-ink-200 bg-white py-1.5 pl-8 pr-3 text-sm text-ink-900 placeholder:text-ink-400 focus:border-brand-400 focus:outline-none focus:ring-1 focus:ring-brand-400"
                    />
                  </div>
                )}

                {subjectEvents.length === 0 ? (
                  <p className="text-sm text-ink-400">{t('no_events')}</p>
                ) : (
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {subjectEvents.map((e) => {
                      const isChecked = chosen.has(e.id);
                      return (
                        <li key={e.id}>
                          <label
                            className={cn(
                              'flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition',
                              isChecked ? 'border-brand-400 bg-brand-50' : 'border-ink-200 hover:border-ink-300',
                              locked && 'cursor-default'
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              disabled={locked}
                              onChange={() => toggle(b.id, subject.id, e.id)}
                              className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-2">
                                <Badge tone={TYPE_TONE[e.type]}>{tm(`type_${e.type}`)}</Badge>
                                <span className="truncate text-sm font-medium text-ink-900">
                                  {eventLabel(e, tm(`type_${e.type}`))}
                                </span>
                              </span>
                              <span className="mt-0.5 block text-xs text-ink-500">
                                {e.date} · {t('marked_count', { count: e.marked_count })}
                                {e.average_pct !== null && ` · ${t('avg')} ${e.average_pct}%`}
                              </span>
                            </span>
                            {isChecked && <CheckCircle2 size={16} className="shrink-0 text-brand-600" />}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })
        )}
      </Card>
    );
  };

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('title')}</h1>
          <p className="page-subtitle">{t('subtitle')}</p>
        </div>
        <Select value={classroomId} onChange={(e) => setClassroomId(e.target.value)} className="w-56">
          <option value="">{tm('select_class')}</option>
          {classrooms.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.academic_year}</option>)}
        </Select>
      </div>

      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}

      {!classroomId ? (
        <Card><EmptyState icon={<ClipboardList size={22} />} title={t('pick_class')} /></Card>
      ) : batches.length === 0 ? (
        <Card>
          <EmptyState
            icon={<CalendarCheck2 size={22} />}
            title={t('no_batches')}
            description={t('no_batches_hint')}
          />
        </Card>
      ) : (
        <>
          {open.map((b) => batchCard(b, false))}
          {closed.length > 0 && (
            <>
              <h2 className="mb-3 mt-8 text-sm font-semibold uppercase tracking-wide text-ink-500">
                {t('published_section')}
              </h2>
              {closed.map((b) => batchCard(b, true))}
            </>
          )}
        </>
      )}
    </DashboardLayout>
  );
}
