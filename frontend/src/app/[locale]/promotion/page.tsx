'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  GraduationCap,
  ArrowRight,
  RotateCcw,
  LogOut,
  Award,
  CheckCheck,
  AlertTriangle,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api } from '@/lib/api';
import {
  Button,
  Card,
  CardHeader,
  Select,
  Modal,
  Avatar,
  Badge,
  Alert,
  EmptyState,
  LoadingState,
  useToast,
} from '@/components/ui';
import type { AcademicYear, Classroom, RosterRow, PromotionAction } from '@/lib/types';

interface PromotionOutcome {
  promoted: number;
  repeated: number;
  transferred: number;
  withdrawn: number;
  graduated: number;
  skipped: string[];
}

const ACTIONS: {
  value: PromotionAction;
  label: string;
  tone: 'success' | 'warning' | 'neutral' | 'info';
  needsTarget: boolean;
}[] = [
  { value: 'promote', label: 'Promote', tone: 'success', needsTarget: true },
  { value: 'repeat', label: 'Repeat', tone: 'warning', needsTarget: true },
  { value: 'transfer', label: 'Transfer out', tone: 'neutral', needsTarget: false },
  { value: 'withdraw', label: 'Withdraw', tone: 'neutral', needsTarget: false },
  { value: 'graduate', label: 'Graduate', tone: 'info', needsTarget: false },
];

/**
 * End-of-year promotion.
 *
 * Closes each student's enrollment in the outgoing year and opens a new one in
 * the incoming year. History is never deleted, so last year's marks and
 * attendance stay attached to the class the child actually sat in.
 */
export default function PromotionPage() {
  const toast = useToast();

  const [years, setYears] = useState<AcademicYear[]>([]);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);

  const [sourceClass, setSourceClass] = useState('');
  const [fromYear, setFromYear] = useState('');
  const [toYear, setToYear] = useState('');
  const [defaultTarget, setDefaultTarget] = useState('');

  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [decisions, setDecisions] = useState<
    Record<number, { action: PromotionAction; target_classroom_id?: number }>
  >({});

  const [loadingRoster, setLoadingRoster] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<PromotionOutcome | null>(null);

  useEffect(() => {
    Promise.all([
      api<AcademicYear[]>('/academic/years').catch(() => [] as AcademicYear[]),
      api<Classroom[]>('/academic/classrooms').catch(() => [] as Classroom[]),
    ]).then(([yearList, classList]) => {
      setYears(yearList);
      setClassrooms(classList);
      const active = yearList.find((y) => y.is_active);
      if (active) setFromYear(active.year);
    });
  }, []);

  const targetClasses = useMemo(
    () => classrooms.filter((c) => !toYear || c.academic_year === toYear),
    [classrooms, toYear]
  );

  const loadRoster = useCallback(async () => {
    if (!sourceClass || !fromYear) return;

    setLoadingRoster(true);
    setOutcome(null);
    try {
      const rows = await api<RosterRow[]>(
        `/enrollment/roster/${sourceClass}?academic_year=${encodeURIComponent(fromYear)}`
      );
      setRoster(rows);
      // Default everyone to "promote" — the common case — so the office only
      // has to change the exceptions.
      setDecisions(
        Object.fromEntries(
          rows.map((row) => [
            row.student_id,
            {
              action: 'promote' as PromotionAction,
              target_classroom_id: defaultTarget ? Number(defaultTarget) : undefined,
            },
          ])
        )
      );
    } catch (err) {
      toast.error('Could not load the class list', (err as Error).message);
    } finally {
      setLoadingRoster(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceClass, fromYear, defaultTarget]);

  // Applying a default destination should update everyone still set to promote.
  const applyDefaultTarget = (classroomId: string) => {
    setDefaultTarget(classroomId);
    setDecisions((current) => {
      const next = { ...current };
      for (const key of Object.keys(next)) {
        const id = Number(key);
        if (next[id].action === 'promote') {
          next[id] = { ...next[id], target_classroom_id: Number(classroomId) || undefined };
        }
      }
      return next;
    });
  };

  const setAction = (studentId: number, action: PromotionAction) => {
    setDecisions((current) => ({
      ...current,
      [studentId]: {
        action,
        target_classroom_id:
          action === 'promote'
            ? Number(defaultTarget) || current[studentId]?.target_classroom_id
            : action === 'repeat'
            ? Number(sourceClass)
            : undefined,
      },
    }));
  };

  const setTarget = (studentId: number, classroomId: string) => {
    setDecisions((current) => ({
      ...current,
      [studentId]: {
        ...current[studentId],
        target_classroom_id: Number(classroomId) || undefined,
      },
    }));
  };

  const summary = useMemo(() => {
    const counts: Record<PromotionAction, number> = {
      promote: 0,
      repeat: 0,
      transfer: 0,
      withdraw: 0,
      graduate: 0,
    };
    Object.values(decisions).forEach((d) => {
      counts[d.action] += 1;
    });
    return counts;
  }, [decisions]);

  const missingTargets = useMemo(
    () =>
      Object.entries(decisions).filter(
        ([, d]) => d.action === 'promote' && !d.target_classroom_id
      ).length,
    [decisions]
  );

  const run = async () => {
    setRunning(true);
    try {
      const result = await api<PromotionOutcome>('/enrollment/promotion', {
        method: 'POST',
        body: JSON.stringify({
          source_classroom_id: Number(sourceClass),
          from_academic_year: fromYear,
          to_academic_year: toYear,
          decisions: Object.entries(decisions).map(([studentId, decision]) => ({
            student_id: Number(studentId),
            action: decision.action,
            target_classroom_id: decision.target_classroom_id ?? null,
          })),
        }),
      });

      setOutcome(result);
      setConfirmOpen(false);
      setRoster([]);
      setDecisions({});
      toast.success('Promotion complete', `${result.promoted} student(s) moved up.`);
    } catch (err) {
      toast.error('Promotion failed', (err as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const ready = sourceClass && fromYear && toYear && fromYear !== toYear;

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">Promotion</h1>
          <p className="page-subtitle">
            Move a class into the next academic year. Every past record stays exactly
            where it is.
          </p>
        </div>
      </div>

      {/* Setup */}
      <Card flush className="mb-5">
        <CardHeader
          title="Choose the class and years"
          description="Promotion always moves students from one academic year into another."
          icon={<GraduationCap size={20} className="text-brand-600" />}
        />
        <div className="card-body grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Select
            label="Current class"
            value={sourceClass}
            onChange={(e) => setSourceClass(e.target.value)}
          >
            <option value="">Select a class…</option>
            {classrooms.map((classroom) => (
              <option key={classroom.id} value={classroom.id}>
                {classroom.name} · {classroom.academic_year}
              </option>
            ))}
          </Select>

          <Select
            label="From year"
            value={fromYear}
            onChange={(e) => setFromYear(e.target.value)}
          >
            <option value="">Select…</option>
            {years.map((year) => (
              <option key={year.id} value={year.year}>
                {year.year}
                {year.is_active ? ' (active)' : ''}
              </option>
            ))}
          </Select>

          <Select label="To year" value={toYear} onChange={(e) => setToYear(e.target.value)}>
            <option value="">Select…</option>
            {years
              .filter((year) => year.year !== fromYear)
              .map((year) => (
                <option key={year.id} value={year.year}>
                  {year.year}
                </option>
              ))}
          </Select>

          <Select
            label="Default destination class"
            value={defaultTarget}
            onChange={(e) => applyDefaultTarget(e.target.value)}
            hint="Applied to everyone marked 'Promote'."
            disabled={!toYear}
          >
            <option value="">Select…</option>
            {targetClasses.map((classroom) => (
              <option key={classroom.id} value={classroom.id}>
                {classroom.name} · {classroom.academic_year}
              </option>
            ))}
          </Select>
        </div>

        <div className="card-body border-t border-ink-200 pt-4">
          <Button onClick={loadRoster} disabled={!ready} loading={loadingRoster}>
            Load class list
            <ArrowRight size={16} />
          </Button>
          {fromYear && toYear && fromYear === toYear && (
            <p className="error-text">The two academic years must be different.</p>
          )}
        </div>
      </Card>

      {/* Result of the last run */}
      {outcome && (
        <Card className="mb-5">
          <div className="flex items-start gap-3">
            <span className="rounded-xl bg-success-50 p-2.5 text-success-600">
              <CheckCheck size={22} />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold text-ink-900">Promotion completed</h3>
              <div className="mt-3 flex flex-wrap gap-2">
                <Badge tone="success">{outcome.promoted} promoted</Badge>
                <Badge tone="warning">{outcome.repeated} repeating</Badge>
                <Badge tone="neutral">{outcome.transferred} transferred</Badge>
                <Badge tone="neutral">{outcome.withdrawn} withdrawn</Badge>
                <Badge tone="info">{outcome.graduated} graduated</Badge>
              </div>
              {outcome.skipped.length > 0 && (
                <Alert tone="warning" title="Some students were skipped" className="mt-4">
                  <ul className="mt-1 list-inside list-disc space-y-0.5">
                    {outcome.skipped.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                </Alert>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* Decisions */}
      {loadingRoster ? (
        <Card>
          <LoadingState label="Loading the class list…" />
        </Card>
      ) : roster.length > 0 ? (
        <>
          <Card flush>
            <CardHeader
              title={`${roster.length} student(s) on the list`}
              description="Everyone defaults to Promote. Change only the exceptions."
              action={
                <div className="hidden flex-wrap gap-1.5 sm:flex">
                  <Badge tone="success">{summary.promote} promote</Badge>
                  <Badge tone="warning">{summary.repeat} repeat</Badge>
                  <Badge tone="neutral">
                    {summary.transfer + summary.withdraw} leaving
                  </Badge>
                  <Badge tone="info">{summary.graduate} graduate</Badge>
                </div>
              }
            />

            <div className="divide-y divide-ink-100">
              {roster.map((row) => {
                const decision = decisions[row.student_id];
                const needsTarget =
                  decision?.action === 'promote' || decision?.action === 'repeat';

                return (
                  <div
                    key={row.student_id}
                    className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar name={row.full_name} src={row.photo_url} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink-900">
                          {row.full_name}
                        </p>
                        <p className="truncate text-xs text-ink-500">{row.unique_key}</p>
                      </div>
                    </div>

                    {/* Action chips */}
                    <div className="flex flex-wrap gap-1.5">
                      {ACTIONS.map((action) => {
                        const selected = decision?.action === action.value;
                        return (
                          <button
                            key={action.value}
                            type="button"
                            onClick={() => setAction(row.student_id, action.value)}
                            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                              selected
                                ? 'bg-brand-600 text-white shadow-sm'
                                : 'bg-ink-100 text-ink-600 hover:bg-ink-200'
                            }`}
                          >
                            {action.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Destination */}
                    <div className="w-full sm:w-56">
                      {needsTarget ? (
                        <select
                          value={decision?.target_classroom_id ?? ''}
                          onChange={(e) => setTarget(row.student_id, e.target.value)}
                          className={`select py-2 text-xs ${
                            !decision?.target_classroom_id ? 'input-error' : ''
                          }`}
                          aria-label={`Destination class for ${row.full_name}`}
                        >
                          <option value="">Choose destination…</option>
                          {(decision.action === 'repeat' ? classrooms : targetClasses).map(
                            (classroom) => (
                              <option key={classroom.id} value={classroom.id}>
                                {classroom.name} · {classroom.academic_year}
                              </option>
                            )
                          )}
                        </select>
                      ) : (
                        <p className="text-xs text-ink-400">Leaving the school</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          <div className="sticky bottom-0 mt-5 flex flex-col gap-3 rounded-2xl border border-ink-200 bg-white/95 p-4 shadow-float backdrop-blur sm:flex-row sm:items-center sm:justify-between">
            <div className="text-sm text-ink-600">
              {missingTargets > 0 ? (
                <span className="flex items-center gap-1.5 font-medium text-warning-700">
                  <AlertTriangle size={15} />
                  {missingTargets} student(s) still need a destination class
                </span>
              ) : (
                <span>
                  Moving <strong className="text-ink-900">{roster.length}</strong> student(s)
                  from {fromYear} to {toYear}
                </span>
              )}
            </div>
            <Button
              onClick={() => setConfirmOpen(true)}
              disabled={missingTargets > 0}
              icon={<GraduationCap size={16} />}
            >
              Review and confirm
            </Button>
          </div>
        </>
      ) : (
        !outcome && (
          <Card>
            <EmptyState
              icon={<GraduationCap size={26} />}
              title="No class loaded"
              description="Choose the current class and the two academic years, then load the class list."
            />
          </Card>
        )
      )}

      {/* Confirm */}
      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirm promotion"
        description={`${fromYear} → ${toYear}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmOpen(false)} disabled={running}>
              Go back
            </Button>
            <Button onClick={run} loading={running}>
              Run promotion
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            {[
              { label: 'Promoted', value: summary.promote, Icon: ArrowRight, tone: 'text-success-600' },
              { label: 'Repeating', value: summary.repeat, Icon: RotateCcw, tone: 'text-warning-600' },
              {
                label: 'Leaving',
                value: summary.transfer + summary.withdraw,
                Icon: LogOut,
                tone: 'text-ink-600',
              },
              { label: 'Graduating', value: summary.graduate, Icon: Award, tone: 'text-info-600' },
            ].map(({ label, value, Icon, tone }) => (
              <div key={label} className="rounded-xl border border-ink-200 p-3">
                <div className={`flex items-center gap-2 ${tone}`}>
                  <Icon size={15} />
                  <span className="text-xs font-medium">{label}</span>
                </div>
                <p className="mt-1 text-2xl font-bold text-ink-900">{value}</p>
              </div>
            ))}
          </div>

          <Alert tone="warning" title="This closes the current year for these students">
            After running, they will no longer appear on the {fromYear} register. All
            attendance, marks, discipline, and payment history is preserved and remains
            visible in reports.
          </Alert>
        </div>
      </Modal>
    </DashboardLayout>
  );
}
