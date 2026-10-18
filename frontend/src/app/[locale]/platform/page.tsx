'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  Users,
  GraduationCap,
  CalendarClock,
  Pencil,
  PauseCircle,
  PlayCircle,
  Trash2,
  RotateCcw,
  Plus,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { DashboardLayout } from '@/components/DashboardLayout';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Field';
import { Alert, LoadingState, EmptyState } from '@/components/ui/Feedback';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { PushOptIn } from '@/components/PushOptIn';

interface PlatformSchool {
  id: number;
  name: string;
  slug: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  active: boolean;
  subscription_expires_at?: string | null;
  deleted_at?: string | null;
  created_at: string;
  user_count: number;
  student_count: number;
  subscription_starts_at?: string | null;
  status: 'active' | 'pending' | 'scheduled' | 'suspended' | 'expired' | 'deleted';
}

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  active: 'success',
  pending: 'warning',
  scheduled: 'neutral',
  suspended: 'warning',
  expired: 'danger',
  deleted: 'neutral',
};

/** A date + n days, formatted for a date input. */
function plusDays(n: number, from?: string) {
  const d = from ? new Date(`${from}T00:00:00`) : new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

const todayISO = () => new Date().toISOString().slice(0, 10);

function fmtDate(iso?: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Platform owner console: every registered school with subscription and
 * lifecycle controls (edit, extend, suspend, reactivate, soft-delete, restore).
 */
export default function PlatformPage() {
  const [schools, setSchools] = useState<PlatformSchool[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);

  const [editing, setEditing] = useState<PlatformSchool | null>(null);
  const [extending, setExtending] = useState<PlatformSchool | null>(null);
  const [busy, setBusy] = useState(false);

  const [editForm, setEditForm] = useState({ name: '', phone: '', email: '', address: '' });
  const [extendStart, setExtendStart] = useState(todayISO());
  const [extendUntil, setExtendUntil] = useState(plusDays(365));
  const [extendNote, setExtendNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api<PlatformSchool[]>(
        `/platform/schools${showDeleted ? '?include_deleted=true' : ''}`
      );
      setSchools(data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [showDeleted]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      setEditing(null);
      setExtending(null);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openEdit = (s: PlatformSchool) => {
    setEditForm({
      name: s.name,
      phone: s.phone || '',
      email: s.email || '',
      address: s.address || '',
    });
    setEditing(s);
  };

  const stats = {
    total: schools.length,
    pending: schools.filter((s) => s.status === 'pending').length,
    active: schools.filter((s) => s.status === 'active').length,
    expired: schools.filter((s) => s.status === 'expired').length,
    suspended: schools.filter((s) => s.status === 'suspended').length,
  };

  return (
    <DashboardLayout>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink-900">Platform console</h1>
          <p className="mt-1 text-sm text-ink-500">
            Manage registered schools, subscriptions, and account status.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm text-ink-600">
          <input
            type="checkbox"
            checked={showDeleted}
            onChange={(e) => setShowDeleted(e.target.checked)}
            className="h-4 w-4 rounded border-ink-300 text-brand-600"
          />
          Show deleted
        </label>
      </div>

      {error && (
        <Alert tone="danger" className="mb-4">
          {error}
        </Alert>
      )}

      {/* Push opt-in: new registrations and subscription expiries are pushed
          to this browser once enabled. */}
      <div className="mb-6 empty:hidden">
        <PushOptIn />
      </div>

      {/* Stats */}
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-5">
        {[
          { label: 'Total schools', value: stats.total, icon: Building2 },
          { label: 'Pending approval', value: stats.pending, icon: CalendarClock },
          { label: 'Active', value: stats.active, icon: PlayCircle },
          { label: 'Expired', value: stats.expired, icon: CalendarClock },
          { label: 'Suspended', value: stats.suspended, icon: PauseCircle },
        ].map(({ label, value, icon: Icon }) => (
          <div key={label} className="card-elevated flex items-center gap-3">
            <span className="rounded-xl bg-brand-50 p-2.5 text-brand-600">
              <Icon size={20} />
            </span>
            <div>
              <p className="text-2xl font-bold text-ink-900">{value}</p>
              <p className="text-xs text-ink-500">{label}</p>
            </div>
          </div>
        ))}
      </div>

      {loading ? (
        <LoadingState label="Loading schools…" />
      ) : schools.length === 0 ? (
        <EmptyState
          title="No schools yet"
          description="Schools that register through the sign-up page will appear here."
        />
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead>
              <tr>
                <th>School</th>
                <th>Contact</th>
                <th>Usage</th>
                <th>Subscription</th>
                <th>Status</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {schools.map((s) => (
                <tr key={s.id} className={s.deleted_at ? 'opacity-60' : ''}>
                  <td>
                    <p className="font-semibold text-ink-900">{s.name}</p>
                    <p className="text-xs text-ink-400">
                      {s.slug} · joined {fmtDate(s.created_at)}
                    </p>
                  </td>
                  <td>
                    <p className="text-sm text-ink-700">{s.email || '—'}</p>
                    <p className="text-xs text-ink-400">{s.phone || ''}</p>
                  </td>
                  <td>
                    <p className="flex items-center gap-1.5 text-sm text-ink-700">
                      <Users size={14} className="text-ink-400" /> {s.user_count}
                      <GraduationCap size={14} className="ml-2 text-ink-400" />{' '}
                      {s.student_count}
                    </p>
                  </td>
                  <td>
                    <p className="text-sm text-ink-700">
                      {fmtDate(s.subscription_expires_at)}
                    </p>
                    {s.subscription_starts_at &&
                      new Date(s.subscription_starts_at) > new Date() && (
                        <p className="text-xs text-ink-400">
                          starts {fmtDate(s.subscription_starts_at)}
                        </p>
                      )}
                  </td>
                  <td>
                    <Badge tone={STATUS_TONE[s.status]}>{s.status}</Badge>
                  </td>
                  <td>
                    <div className="flex justify-end gap-1">
                      <button
                        className="btn-icon"
                        title="Edit details"
                        onClick={() => openEdit(s)}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        className="btn-icon"
                        title="Extend subscription"
                        onClick={() => {
                          // Still active → start after the current expiry;
                          // expired/none → start today.
                          const exp = s.subscription_expires_at;
                          setExtendStart(
                            exp && new Date(exp) > new Date() ? exp.slice(0, 10) : todayISO()
                          );
                          setExtendUntil(plusDays(365));
                          setExtendNote('');
                          setExtending(s);
                        }}
                      >
                        <Plus size={15} />
                      </button>
                      {s.deleted_at ? (
                        <button
                          className="btn-icon text-success-600"
                          title="Restore"
                          disabled={busy}
                          onClick={() =>
                            act(() =>
                              api(`/platform/schools/${s.id}/restore`, { method: 'POST' })
                            )
                          }
                        >
                          <RotateCcw size={15} />
                        </button>
                      ) : s.active ? (
                        <button
                          className="btn-icon text-warning-600"
                          title="Suspend"
                          disabled={busy}
                          onClick={() =>
                            act(() =>
                              api(`/platform/schools/${s.id}/deactivate`, { method: 'POST' })
                            )
                          }
                        >
                          <PauseCircle size={15} />
                        </button>
                      ) : (
                        <button
                          className="btn-icon text-success-600"
                          title={s.status === 'pending' ? 'Approve school' : 'Reactivate'}
                          disabled={busy}
                          onClick={() =>
                            act(() =>
                              api(`/platform/schools/${s.id}/activate`, { method: 'POST' })
                            )
                          }
                        >
                          <PlayCircle size={15} />
                        </button>
                      )}
                      {!s.deleted_at && (
                        <button
                          className="btn-icon text-danger-600"
                          title="Delete (soft)"
                          disabled={busy}
                          onClick={() =>
                            act(() =>
                              api(`/platform/schools/${s.id}`, { method: 'DELETE' })
                            )
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Edit modal */}
      <Modal open={!!editing} onClose={() => setEditing(null)} title="Edit school">
        {editing && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              act(() =>
                api(`/platform/schools/${editing.id}`, {
                  method: 'PATCH',
                  body: JSON.stringify({
                    name: editForm.name || undefined,
                    phone: editForm.phone || undefined,
                    email: editForm.email || undefined,
                    address: editForm.address || undefined,
                  }),
                })
              );
            }}
          >
            <Input
              label="School name"
              value={editForm.name}
              onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              required
            />
            <Input
              label="Email"
              type="email"
              value={editForm.email}
              onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
            />
            <Input
              label="Phone"
              value={editForm.phone}
              onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
            />
            <Input
              label="Address"
              value={editForm.address}
              onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setEditing(null)}>
                <X size={15} /> Cancel
              </Button>
              <Button type="submit" loading={busy}>
                Save changes
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Extend subscription modal */}
      <Modal
        open={!!extending}
        onClose={() => setExtending(null)}
        title="Extend subscription"
      >
        {extending && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              act(() =>
                api(`/platform/schools/${extending.id}/subscription`, {
                  method: 'POST',
                  body: JSON.stringify({
                    start: extendStart,
                    until: extendUntil,
                    note: extendNote || undefined,
                  }),
                })
              );
            }}
          >
            <p className="text-sm text-ink-600">
              <strong>{extending.name}</strong> currently expires:{' '}
              {fmtDate(extending.subscription_expires_at)}.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Starts"
                type="date"
                value={extendStart}
                onChange={(e) => setExtendStart(e.target.value)}
                hint="Pick a future date to schedule the subscription."
                required
              />
              <Input
                label="Valid until"
                type="date"
                min={extendStart}
                value={extendUntil}
                onChange={(e) => setExtendUntil(e.target.value)}
                required
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-ink-400">Until = start +</span>
              {[30, 90, 365].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setExtendUntil(plusDays(d, extendStart))}
                  className="rounded-lg border border-ink-200 px-2.5 py-1 text-xs font-medium text-ink-600 transition hover:border-brand-400 hover:text-brand-700"
                >
                  {d}d
                </button>
              ))}
            </div>
            <Input
              label="Note (optional)"
              value={extendNote}
              onChange={(e) => setExtendNote(e.target.value)}
              placeholder="e.g. Paid via MoMo, invoice #1042"
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setExtending(null)}>
                <X size={15} /> Cancel
              </Button>
              <Button type="submit" loading={busy}>
                Save subscription
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </DashboardLayout>
  );
}
