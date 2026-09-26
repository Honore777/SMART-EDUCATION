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
  status: 'active' | 'suspended' | 'expired' | 'deleted';
}

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  active: 'success',
  suspended: 'warning',
  expired: 'danger',
  deleted: 'neutral',
};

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
  const [extendDays, setExtendDays] = useState('365');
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

      {/* Stats */}
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          { label: 'Total schools', value: stats.total, icon: Building2 },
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
                          setExtendDays('365');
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
                          title="Reactivate"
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
                    days: parseInt(extendDays, 10),
                    note: extendNote || undefined,
                  }),
                })
              );
            }}
          >
            <p className="text-sm text-ink-600">
              Current expiry for <strong>{extending.name}</strong>:{' '}
              {fmtDate(extending.subscription_expires_at)}. Extra days are added
              on top of the current expiry (or from today if already expired).
            </p>
            <Input
              label="Days to add"
              type="number"
              min={1}
              max={3660}
              value={extendDays}
              onChange={(e) => setExtendDays(e.target.value)}
              required
            />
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
                Extend
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </DashboardLayout>
  );
}
