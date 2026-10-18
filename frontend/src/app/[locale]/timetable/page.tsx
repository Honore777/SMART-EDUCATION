'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import {
  ArrowLeft, CalendarDays, Clock3, Coffee, GripVertical, Megaphone, Plus,
  Printer, RefreshCw, Settings2, Trash2, X,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { cn } from '@/lib/cn';
import {
  Alert, Badge, Button, Card, Input, Modal, Select,
  EmptyState, LoadingState, useToast,
} from '@/components/ui';
import type { Classroom } from '@/lib/types';

const TERMS = ['Term 1', 'Term 2', 'Term 3'];
const MANAGERS = ['owner', 'admin', 'head_of_studies'];

interface Timetable {
  id: number;
  classroom_id: number;
  classroom_name: string | null;
  name: string;
  term: string;
  academic_year: string;
  days_per_week: number;
  slots_per_day: number;
  start_time: string;
  end_time: string | null;
  period_minutes: number;
  break_minutes: number;
  break1_at: string | null;
  break1_minutes: number | null;
  break2_at: string | null;
  break2_minutes: number | null;
  break_slots: number[];
  status: string;
  created_at: string | null;
}

interface Slot {
  id: number;
  day: number;
  slot_index: number;
  subject_id: number;
  subject_name: string | null;
  teacher_id: number;
  teacher_name: string | null;
}

interface SlotTime { index: number; start: string; end: string; is_break: boolean; label: 'lesson' | 'break' | 'lunch' }
interface Load { assignment_id: number; subject_id: number; subject_name: string | null; teacher_id: number; teacher_name: string | null; count: number }

interface TimetableDetail extends Timetable {
  slots: Slot[];
  slot_times: SlotTime[];
  unplaced: Load[];
  loads: Load[];
}

interface TeacherSlot {
  day: number; slot_index: number; start: string; end: string;
  subject_name: string | null; classroom_name: string | null; timetable_name: string | null;
}

const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** Drag payloads — a placed lesson moves, a tray lesson is placed fresh. */
type DragPayload =
  | { kind: 'slot'; slotId: number }
  | { kind: 'lesson'; subject_id: number; teacher_id: number };

/**
 * Class timetables. The head of studies (or office) creates a named weekly
 * grid per class, hits Generate for a clash-free draft, then drags lessons
 * into place. The server enforces the one hard rule: a teacher can never
 * be in two classrooms at the same time. Teachers see their own week
 * read-only; heads of class see their class read-only.
 */
export default function TimetablePage() {
  const t = useTranslations('timetable');
  const tc = useTranslations('common');
  const toast = useToast();
  const user = useAuthStore((s) => s.user);
  const canEdit = MANAGERS.includes(user?.role ?? '');
  const isTeacherView = user?.role === 'teacher';

  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [activeYear, setActiveYear] = useState('');
  const [classroomId, setClassroomId] = useState('');
  const [term, setTerm] = useState('Term 1');
  const [list, setList] = useState<Timetable[]>([]);
  const [detail, setDetail] = useState<TimetableDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [myWeek, setMyWeek] = useState<TeacherSlot[] | null>(null);
  const [dragOver, setDragOver] = useState<string>('');
  const [confirmBox, setConfirmBox] = useState<{
    title: string; body: React.ReactNode; label: string; danger?: boolean;
    action: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [form, setForm] = useState({ name: '', days_per_week: '5', start_time: '08:00', end_time: '15:30', period_minutes: '45', break1_at: '10:15', break1_minutes: '15', break2_at: '12:30', break2_minutes: '45' });
  const [settings, setSettings] = useState({ name: '', days_per_week: '5', start_time: '08:00', end_time: '13:00', period_minutes: '45', break1_at: '10:15', break1_minutes: '15', break2_at: '12:30', break2_minutes: '45' });
  const [loadEdits, setLoadEdits] = useState<Record<number, number>>({});

  useEffect(() => {
    Promise.all([
      api<Classroom[]>('/academic/classrooms'),
      api<{ academic_year: string }>('/academic/years/active'),
    ]).then(([rooms, active]) => {
      const mine = rooms.filter((r) => r.head_of_class_id === Number(user?.sub));
      const visible = user?.role === 'head_of_class' ? (mine.length ? mine : rooms) : rooms;
      setClassrooms(visible);
      if (visible.length === 1) setClassroomId(String(visible[0].id));
      setActiveYear(active.academic_year || '');
    }).catch((e: Error) => setError(e.message));
  }, [user?.sub, user?.role]);

  const loadList = useCallback(async () => {
    if (!classroomId || !activeYear) return setList([]);
    setList(await api<Timetable[]>(`/timetables?classroom_id=${classroomId}&academic_year=${encodeURIComponent(activeYear)}&term=${encodeURIComponent(term)}`));
  }, [classroomId, activeYear, term]);

  useEffect(() => {
    setDetail(null);
    loadList().catch((e: Error) => setError(e.message));
  }, [loadList]);

  // Teacher's personal week — loaded once, read-only.
  useEffect(() => {
    if (!isTeacherView || !activeYear) return;
    api<TeacherSlot[]>(`/timetables/mine?academic_year=${encodeURIComponent(activeYear)}&term=${encodeURIComponent(term)}`)
      .then(setMyWeek)
      .catch(() => setMyWeek([]));
  }, [isTeacherView, activeYear, term]);

  const openDetail = async (id: number) => {
    try {
      setDetail(await api<TimetableDetail>(`/timetables/${id}`));
      setSettingsOpen(false);
    } catch (e) {
      toast.error(tc('error'), (e as Error).message);
    }
  };

  const refreshDetail = async (d: TimetableDetail) => {
    setDetail(d);
    loadList().catch(() => {});
  };

  const run = async (fn: () => Promise<TimetableDetail>) => {
    setBusy(true);
    try {
      await refreshDetail(await fn());
    } catch (e) {
      toast.error(tc('error'), (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const createTimetable = async (e: React.FormEvent) => {
    e.preventDefault();
    await run(() => api<TimetableDetail>('/timetables', {
      method: 'POST',
      body: JSON.stringify({
        classroom_id: Number(classroomId), name: form.name, term,
        academic_year: activeYear,
        days_per_week: Number(form.days_per_week),
        start_time: form.start_time,
        end_time: form.end_time,
        period_minutes: Number(form.period_minutes),
        break1_at: form.break1_at, break1_minutes: Number(form.break1_minutes),
        break2_at: form.break2_at, break2_minutes: Number(form.break2_minutes),
      }),
    })).then(() => setCreateOpen(false)).catch(() => {});
  };

  const generateAll = async () => {
    setBusy(true);
    try {
      // Peek at what already exists so the dialog can name the classes
      // whose drafts will be replaced — updates, not silent skips.
      const existing = await api<Timetable[]>(
        `/timetables?academic_year=${encodeURIComponent(activeYear)}&term=${encodeURIComponent(term)}`
      );
      setBusy(false);
      setConfirmBox({
        title: t('generate_all'),
        label: t('generate_all'),
        body: (
          <div className="space-y-2 text-sm text-ink-600">
            <p>{existing.length ? t('generate_all_update', { count: existing.length }) : t('generate_all_fresh')}</p>
            {existing.length > 0 && (
              <ul className="max-h-40 space-y-1 overflow-y-auto rounded-lg bg-ink-50 p-3 text-xs">
                {existing.map((tt) => (
                  <li key={tt.id} className="flex items-center justify-between gap-2">
                    <span>{tt.classroom_name} — {tt.name}</span>
                    <Badge tone={tt.status === 'published' ? 'success' : 'neutral'}>{t(`status_${tt.status}`)}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ),
        action: async () => {
          const r = await api<{ created: number; skipped: number; placed: number; unplaced: number; lines: string[] }>(
            `/timetables/generate-all?academic_year=${encodeURIComponent(activeYear)}&term=${encodeURIComponent(term)}&overwrite=1`,
            { method: 'POST' },
          );
          toast.success(t('generate_all_done', { placed: r.placed }), r.lines.join(' · '));
          loadList().catch(() => {});
        },
      });
    } catch (e) {
      setBusy(false);
      toast.error(tc('error'), (e as Error).message);
    }
  };

  const publishAll = async () => {
    setBusy(true);
    try {
      const existing = await api<Timetable[]>(
        `/timetables?academic_year=${encodeURIComponent(activeYear)}&term=${encodeURIComponent(term)}`
      );
      const drafts = existing.filter((tt) => tt.status === 'draft');
      setBusy(false);
      if (!drafts.length) {
        toast.success(t('publish_all_none'));
        return;
      }
      setConfirmBox({
        title: t('publish_all'),
        label: t('publish'),
        body: (
          <div className="space-y-2 text-sm text-ink-600">
            <p>{t('publish_all_confirm', { count: drafts.length })}</p>
            <ul className="max-h-40 space-y-1 overflow-y-auto rounded-lg bg-ink-50 p-3 text-xs">
              {drafts.map((tt) => <li key={tt.id}>{tt.classroom_name} — {tt.name}</li>)}
            </ul>
            <Alert tone="info">{t('publish_reminder')}</Alert>
          </div>
        ),
        action: async () => {
          const r = await api<{ published: number; teachers_notified: number; classes: string[] }>(
            `/timetables/publish-all?academic_year=${encodeURIComponent(activeYear)}&term=${encodeURIComponent(term)}`,
            { method: 'POST' },
          );
          toast.success(
            t('publish_all_done', { count: r.published, teachers: r.teachers_notified }),
            t('publish_reminder')
          );
          loadList().catch(() => {});
          if (detail) openDetail(detail.id).catch(() => {});
        },
      });
    } catch (e) {
      setBusy(false);
      toast.error(tc('error'), (e as Error).message);
    }
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    await run(() => api<TimetableDetail>(`/timetables/${detail.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: settings.name,
        days_per_week: Number(settings.days_per_week),
        start_time: settings.start_time,
        end_time: settings.end_time,
        period_minutes: Number(settings.period_minutes),
        break1_at: settings.break1_at, break1_minutes: Number(settings.break1_minutes),
        break2_at: settings.break2_at, break2_minutes: Number(settings.break2_minutes),
      }),
    }));
    // Weekly loads changed? PATCH each touched assignment, then refresh.
    const changed = Object.entries(loadEdits).filter(([id, v]) => {
      const cur = detail.loads.find((l) => l.assignment_id === Number(id));
      return cur && cur.count !== v;
    });
    if (changed.length) {
      try {
        for (const [id, v] of changed) {
          await api(`/academic/assignments/${id}`, {
            method: 'PATCH', body: JSON.stringify({ periods_per_week: v }),
          });
        }
        setLoadEdits({});
        await refreshDetail(await api<TimetableDetail>(`/timetables/${detail.id}`));
      } catch (err) {
        toast.error(tc('error'), (err as Error).message);
      }
    }
  };

  const openSettings = () => {
    if (!detail) return;
    setSettings({
      name: detail.name, days_per_week: String(detail.days_per_week),
      start_time: detail.start_time, end_time: detail.end_time ?? '13:00',
      period_minutes: String(detail.period_minutes),
      break1_at: detail.break1_at ?? '10:15', break1_minutes: String(detail.break1_minutes ?? 15),
      break2_at: detail.break2_at ?? '12:30', break2_minutes: String(detail.break2_minutes ?? 45),
    });
    setLoadEdits({});
    setSettingsOpen(true);
  };

  // ---- drag & drop -------------------------------------------------------
  const onDragStart = (e: React.DragEvent, payload: DragPayload) => {
    e.dataTransfer.setData('application/json', JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'move';
  };

  const onDrop = (day: number, slot: number) => (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver('');
    if (!detail || !canEdit) return;
    const raw = e.dataTransfer.getData('application/json');
    if (!raw) return;
    try {
      const payload = JSON.parse(raw) as DragPayload;
      if (payload.kind === 'slot') {
        run(() => api<TimetableDetail>(`/timetables/${detail.id}/slots/${payload.slotId}`, {
          method: 'PATCH', body: JSON.stringify({ day, slot_index: slot }),
        }));
      } else {
        run(() => api<TimetableDetail>(`/timetables/${detail.id}/slots`, {
          method: 'POST',
          body: JSON.stringify({ day, slot_index: slot, subject_id: payload.subject_id, teacher_id: payload.teacher_id }),
        }));
      }
    } catch { /* malformed drag data — ignore */ }
  };

  const cellKey = (d: number, s: number) => `${d}:${s}`;
  const slotMap = useMemo(() => {
    const m = new Map<string, Slot>();
    detail?.slots.forEach((s) => m.set(cellKey(s.day, s.slot_index), s));
    return m;
  }, [detail]);

  const days = t.raw('days') as Record<string, string> | undefined;
  const dayName = (i: number) => days?.[DAY_KEYS[i]] ?? DAY_KEYS[i];

  // ---- teacher view ------------------------------------------------------
  if (isTeacherView) {
    return (
      <DashboardLayout>
        <div className="mx-auto max-w-6xl space-y-5">
          <div className="flex items-center justify-between">
            <h1 className="font-display text-2xl font-bold text-ink-900">{t('my_week')}</h1>
            <Select value={term} onChange={(e) => setTerm(e.target.value)} className="w-36">
              {TERMS.map((x) => <option key={x}>{x}</option>)}
            </Select>
          </div>
          {myWeek === null ? <LoadingState /> : myWeek.length === 0 ? (
            <Card><EmptyState icon={<CalendarDays size={26} />} title={t('no_week')} description={t('no_week_hint')} /></Card>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {Array.from({ length: 7 }, (_, d) => {
                const items = myWeek.filter((s) => s.day === d);
                return (
                  <Card key={d} className="p-3">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wide text-ink-400">{dayName(d)}</p>
                    {items.length === 0
                      ? <p className="text-xs text-ink-300">{t('free_day')}</p>
                      : items.map((s, i) => (
                        <div key={i} className="mb-1.5 rounded-lg bg-brand-50 px-2.5 py-2">
                          <p className="text-[11px] font-semibold text-brand-700">{s.start}–{s.end}</p>
                          <p className="text-sm font-semibold text-ink-900">{s.subject_name}</p>
                          <p className="text-xs text-ink-500">{s.classroom_name}</p>
                        </div>
                      ))}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </DashboardLayout>
    );
  }

  // ---- manager / head-of-class view ---------------------------------------
  return (
    <DashboardLayout>
      <div className="mx-auto max-w-7xl space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold text-ink-900">{t('title')}</h1>
            <p className="mt-1 text-sm text-ink-500">{t('subtitle')}</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-500">{t('class_label')}</label>
              <Select value={classroomId} onChange={(e) => setClassroomId(e.target.value)} className="w-44">
                <option value="">{t('pick_class')}</option>
                {classrooms.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-500">{t('term_label')}</label>
              <Select value={term} onChange={(e) => setTerm(e.target.value)} className="w-32">
                {TERMS.map((x) => <option key={x}>{x}</option>)}
              </Select>
            </div>
            {canEdit && (
              <>
                <Button variant="secondary" icon={<RefreshCw size={15} />} loading={busy} onClick={generateAll} disabled={!activeYear}>
                  {t('generate_all')}
                </Button>
                <Button variant="secondary" icon={<Megaphone size={15} />} loading={busy} onClick={publishAll} disabled={!activeYear}>
                  {t('publish_all')}
                </Button>
              </>
            )}
            {canEdit && classroomId && (
              <Button icon={<Plus size={15} />} onClick={() => { setForm((f) => ({ ...f, name: '' })); setCreateOpen(true); }}>
                {t('new_timetable')}
              </Button>
            )}
          </div>
        </div>

        {error && <Alert tone="danger">{error}</Alert>}

        {!detail ? (
          <div className="space-y-4">
            {!classroomId ? (
              <Card><EmptyState icon={<CalendarDays size={26} />} title={t('pick_class')} description={t('pick_class_hint')} /></Card>
            ) : list.length === 0 ? (
              <Card><EmptyState icon={<CalendarDays size={26} />} title={t('none_yet')} description={canEdit ? t('none_yet_hint') : t('none_yet_viewer')} /></Card>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {list.map((tt) => (
                  <button key={tt.id} onClick={() => openDetail(tt.id)} className="text-left">
                    <Card className="p-4 transition hover:border-brand-300 hover:shadow-card">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-ink-900">{tt.name}</p>
                          <p className="mt-0.5 text-xs text-ink-500">{tt.classroom_name} · {tt.term} · {tt.academic_year}</p>
                        </div>
                        <Badge tone={tt.status === 'published' ? 'success' : 'neutral'}>{t(`status_${tt.status}`)}</Badge>
                      </div>
                      <p className="mt-3 flex items-center gap-1.5 text-xs text-ink-400">
                        <Clock3 size={12} /> {tt.start_time} · {tt.days_per_week} {t('days_unit')} · {tt.slots_per_day} {t('slots_unit')}
                      </p>
                    </Card>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {/* toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button onClick={() => setDetail(null)} className="inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-900">
                <ArrowLeft size={14} /> {t('all_timetables')}
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={detail.status === 'published' ? 'success' : 'neutral'}>{t(`status_${detail.status}`)}</Badge>
                {canEdit && (
                  <>
                    <Button variant="secondary" icon={<Settings2 size={15} />} onClick={openSettings}>{t('settings')}</Button>
                    <Button variant="secondary" icon={<RefreshCw size={15} />} loading={busy}
                      onClick={() => setConfirmBox({
                        title: t('generate'), label: t('generate'),
                        body: <p className="text-sm text-ink-600">{t('generate_confirm')}</p>,
                        action: () => run(() => api<TimetableDetail>(`/timetables/${detail.id}/generate`, { method: 'POST' })),
                      })}>
                      {t('generate')}
                    </Button>
                    <Button variant="secondary"
                      onClick={() => {
                        if (detail.status === 'published') {
                          run(() => api<TimetableDetail>(`/timetables/${detail.id}`, {
                            method: 'PATCH', body: JSON.stringify({ status: 'draft' }),
                          }));
                        } else {
                          setConfirmBox({
                            title: t('publish'), label: t('publish'),
                            body: (
                              <div className="space-y-2 text-sm text-ink-600">
                                <p>{t('publish_confirm', { name: detail.name, class: detail.classroom_name })}</p>
                                <Alert tone="info">{t('publish_reminder')}</Alert>
                              </div>
                            ),
                            action: async () => {
                              await run(() => api<TimetableDetail>(`/timetables/${detail.id}`, {
                                method: 'PATCH', body: JSON.stringify({ status: 'published' }),
                              }));
                              toast.success(t('published_toast'), t('publish_reminder'));
                            },
                          });
                        }
                      }}>
                      {detail.status === 'published' ? t('unpublish') : t('publish')}
                    </Button>
                    <Link href={`/timetable/${detail.id}/print`}>
                      <Button variant="secondary" icon={<Printer size={15} />}>{t('print')}</Button>
                    </Link>
                    <Button variant="ghost" icon={<Trash2 size={15} />}
                      onClick={() => setConfirmBox({
                        title: t('delete'), label: t('delete'), danger: true,
                        body: <p className="text-sm text-ink-600">{t('delete_confirm')}</p>,
                        action: async () => {
                          await api(`/timetables/${detail.id}`, { method: 'DELETE' });
                          setDetail(null);
                          loadList().catch(() => {});
                        },
                      })}>
                      {t('delete')}
                    </Button>
                  </>
                )}
                {!canEdit && (
                  <Link href={`/timetable/${detail.id}/print`}>
                    <Button variant="secondary" icon={<Printer size={15} />}>{t('print')}</Button>
                  </Link>
                )}
              </div>
            </div>

            <div>
              <h2 className="font-display text-lg font-bold text-ink-900">{detail.name}</h2>
              <p className="text-xs text-ink-500">{detail.classroom_name} · {detail.term} · {detail.academic_year}</p>
            </div>

            {/* settings editor */}
            {settingsOpen && canEdit && (
              <Card className="p-4">
                <form onSubmit={saveSettings} className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-semibold text-ink-500">{t('name_label')}</label>
                      <Input value={settings.name} onChange={(e) => setSettings({ ...settings, name: e.target.value })} required />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-ink-500">{t('days_per_week')}</label>
                      <Select value={settings.days_per_week} onChange={(e) => setSettings({ ...settings, days_per_week: e.target.value })}>
                        {[5, 6, 7].map((n) => <option key={n} value={n}>{n}</option>)}
                      </Select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-ink-500">{t('start_time')}</label>
                      <Input type="time" value={settings.start_time} onChange={(e) => setSettings({ ...settings, start_time: e.target.value })} />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-ink-500">{t('end_time')}</label>
                      <Input type="time" value={settings.end_time} onChange={(e) => setSettings({ ...settings, end_time: e.target.value })} />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-ink-500">{t('period_minutes')}</label>
                      <Input type="number" min={10} max={180} value={settings.period_minutes} onChange={(e) => setSettings({ ...settings, period_minutes: e.target.value })} />
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-ink-200 bg-ink-50/50 p-3">
                      <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-ink-600"><Coffee size={12} /> {t('break1_label')}</p>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="mb-1 block text-[11px] text-ink-500">{t('break_at')}</label>
                          <Input type="time" value={settings.break1_at} onChange={(e) => setSettings({ ...settings, break1_at: e.target.value })} />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] text-ink-500">{t('break_len')}</label>
                          <Input type="number" min={0} max={120} value={settings.break1_minutes} onChange={(e) => setSettings({ ...settings, break1_minutes: e.target.value })} />
                        </div>
                      </div>
                    </div>
                    <div className="rounded-lg border border-ink-200 bg-ink-50/50 p-3">
                      <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-ink-600"><Coffee size={12} /> {t('break2_label')}</p>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="mb-1 block text-[11px] text-ink-500">{t('break_at')}</label>
                          <Input type="time" value={settings.break2_at} onChange={(e) => setSettings({ ...settings, break2_at: e.target.value })} />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] text-ink-500">{t('break_len')}</label>
                          <Input type="number" min={0} max={180} value={settings.break2_minutes} onChange={(e) => setSettings({ ...settings, break2_minutes: e.target.value })} />
                        </div>
                      </div>
                    </div>
                  </div>
                  <p className="text-[11px] text-ink-400">{t('layout_hint')}</p>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-500">{t('loads_label')}</label>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {detail.loads.map((l) => (
                        <label key={l.assignment_id} className="flex items-center justify-between gap-2 rounded-lg border border-ink-200 bg-white px-3 py-2 text-xs">
                          <span className="font-medium text-ink-800">{l.subject_name} <span className="text-ink-400">· {l.teacher_name}</span></span>
                          <span className="flex items-center gap-1">
                            <input
                              type="number" min={0} max={20}
                              value={loadEdits[l.assignment_id] ?? l.count}
                              onChange={(e) => setLoadEdits({ ...loadEdits, [l.assignment_id]: Math.max(0, Math.min(20, Number(e.target.value) || 0)) })}
                              className="w-14 rounded-md border border-ink-200 px-2 py-1 text-center text-xs"
                            />
                            <span className="text-ink-400">×/wk</span>
                          </span>
                        </label>
                      ))}
                    </div>
                    <p className="mt-1 text-[11px] text-ink-400">{t('loads_hint')}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit" loading={busy}>{t('save_settings')}</Button>
                    <Button type="button" variant="ghost" onClick={() => setSettingsOpen(false)}>{tc('cancel')}</Button>
                  </div>
                </form>
              </Card>
            )}

            {/* unplaced tray */}
            {detail.unplaced.length > 0 && (
              <Card className="border-amber-200 bg-amber-50/50 p-3">
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-amber-700">
                  {t('unplaced', { count: detail.unplaced.reduce((a, u) => a + u.count, 0) })}
                </p>
                <div className="flex flex-wrap gap-2">
                  {detail.unplaced.map((u) => (
                    <div key={`${u.subject_id}-${u.teacher_id}`}
                      draggable={canEdit}
                      onDragStart={(e) => onDragStart(e, { kind: 'lesson', subject_id: u.subject_id, teacher_id: u.teacher_id })}
                      className={cn('flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-ink-800 shadow-sm', canEdit && 'cursor-grab')}>
                      {canEdit && <GripVertical size={12} className="text-ink-300" />}
                      {u.subject_name} <span className="text-ink-400">· {u.teacher_name}</span>
                      <span className="rounded-full bg-amber-100 px-1.5 text-amber-700">×{u.count}</span>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-amber-600">{t('unplaced_hint')}</p>
              </Card>
            )}

            {/* the grid */}
            <Card className="overflow-x-auto p-0">
              <table className="w-full min-w-[720px] border-collapse text-sm">
                <thead>
                  <tr>
                    <th className="w-28 border-b border-r border-ink-100 bg-ink-50 p-2 text-left text-xs font-bold uppercase tracking-wide text-ink-400">{t('time_col')}</th>
                    {Array.from({ length: detail.days_per_week }, (_, d) => (
                      <th key={d} className="border-b border-ink-100 bg-ink-50 p-2 text-left text-xs font-bold uppercase tracking-wide text-ink-500">{dayName(d)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {detail.slot_times.map((st) => (
                    <tr key={st.index}>
                      <td className={cn('border-b border-r border-ink-100 p-2 text-xs font-medium', st.is_break ? 'bg-amber-50/60 text-amber-600' : 'text-ink-500')}>
                        {st.start}–{st.end}
                        {st.is_break && <span className="ml-1 inline-flex items-center gap-0.5"><Coffee size={10} />{t(st.label)}</span>}
                      </td>
                      {Array.from({ length: detail.days_per_week }, (_, d) => {
                        const slot = slotMap.get(cellKey(d, st.index));
                        if (st.is_break) {
                          return <td key={d} className="border-b border-ink-100 bg-amber-50/40 p-1.5" />;
                        }
                        return (
                          <td key={d}
                            onDragOver={(e) => { if (canEdit) { e.preventDefault(); setDragOver(cellKey(d, st.index)); } }}
                            onDragLeave={() => setDragOver('')}
                            onDrop={onDrop(d, st.index)}
                            className={cn(
                              'border-b border-ink-100 p-1.5 align-top transition-colors',
                              dragOver === cellKey(d, st.index) && 'bg-brand-50 ring-1 ring-inset ring-brand-300',
                            )}>
                            {slot && (
                              <div
                                draggable={canEdit}
                                onDragStart={(e) => onDragStart(e, { kind: 'slot', slotId: slot.id })}
                                className={cn(
                                  'group flex items-start justify-between gap-1 rounded-lg border border-brand-200 bg-brand-50 px-2 py-1.5',
                                  canEdit && 'cursor-grab active:cursor-grabbing',
                                )}>
                                <div>
                                  <p className="text-xs font-bold leading-tight text-ink-900">{slot.subject_name}</p>
                                  <p className="text-[11px] text-ink-500">{slot.teacher_name}</p>
                                </div>
                                {canEdit && (
                                  <button
                                    onClick={() => run(() => api<TimetableDetail>(`/timetables/${detail.id}/slots/${slot.id}`, { method: 'DELETE' }))}
                                    className="rounded p-0.5 text-ink-300 opacity-0 transition hover:bg-red-50 hover:text-red-500 group-hover:opacity-100"
                                    title={t('remove_lesson')}>
                                    <X size={12} />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <p className="text-[11px] text-ink-400">{canEdit ? t('drag_hint') : t('readonly_hint')}</p>
          </div>
        )}

        {/* create modal */}
        <Modal open={createOpen} onClose={() => setCreateOpen(false)} title={t('new_timetable')}>
          <form onSubmit={createTimetable} className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-500">{t('name_label')}</label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder={t('name_placeholder')} required autoFocus />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-500">{t('days_per_week')}</label>
                <Select value={form.days_per_week} onChange={(e) => setForm({ ...form, days_per_week: e.target.value })}>
                  <option value="5">{t('days_5')}</option>
                  <option value="6">{t('days_6')}</option>
                  <option value="7">{t('days_7')}</option>
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-500">{t('period_minutes')}</label>
                <Input type="number" min={10} max={180} value={form.period_minutes} onChange={(e) => setForm({ ...form, period_minutes: e.target.value })} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-500">{t('start_time')}</label>
                <Input type="time" value={form.start_time} onChange={(e) => setForm({ ...form, start_time: e.target.value })} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-500">{t('end_time')}</label>
                <Input type="time" value={form.end_time} onChange={(e) => setForm({ ...form, end_time: e.target.value })} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-500">{t('break1_label')}</label>
                <div className="flex gap-2">
                  <Input type="time" value={form.break1_at} onChange={(e) => setForm({ ...form, break1_at: e.target.value })} />
                  <Input type="number" min={0} max={120} value={form.break1_minutes} onChange={(e) => setForm({ ...form, break1_minutes: e.target.value })} className="w-20" title={t('break_len')} />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-500">{t('break2_label')}</label>
                <div className="flex gap-2">
                  <Input type="time" value={form.break2_at} onChange={(e) => setForm({ ...form, break2_at: e.target.value })} />
                  <Input type="number" min={0} max={180} value={form.break2_minutes} onChange={(e) => setForm({ ...form, break2_minutes: e.target.value })} className="w-20" title={t('break_len')} />
                </div>
              </div>
            </div>
            <Alert tone="info">{t('layout_hint')}</Alert>
            <div className="flex gap-2">
              <Button type="submit" loading={busy}>{tc('create')}</Button>
              <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>{tc('cancel')}</Button>
            </div>
          </form>
        </Modal>

        {/* shared confirmation dialog — no browser "localhost says" boxes */}
        <Modal open={!!confirmBox} onClose={() => setConfirmBox(null)} title={confirmBox?.title ?? ''}>
          <div className="space-y-4">
            {confirmBox?.body}
            <div className="flex justify-end gap-3">
              <Button type="button" variant="secondary" onClick={() => setConfirmBox(null)}>{tc('cancel')}</Button>
              <Button
                type="button"
                loading={confirmBusy}
                variant={confirmBox?.danger ? 'danger' : 'primary'}
                onClick={async () => {
                  if (!confirmBox) return;
                  setConfirmBusy(true);
                  try {
                    await confirmBox.action();
                    setConfirmBox(null);
                  } catch (e) {
                    toast.error(tc('error'), (e as Error).message);
                  } finally {
                    setConfirmBusy(false);
                  }
                }}>
                {confirmBox?.label}
              </Button>
            </div>
          </div>
        </Modal>
      </div>
    </DashboardLayout>
  );
}
