'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { UserCog, Plus, KeyRound, Pencil, Users2, FileSpreadsheet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { DashboardLayout } from '@/components/DashboardLayout';
import { StaffImporter } from '@/components/users/StaffImporter';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { roleLabel } from '@/lib/navigation';
import type { Role } from '@/lib/navigation';
import {
  Button,
  Input,
  Select,
  Modal,
  DataTable,
  Badge,
  Alert,
  useToast,
} from '@/components/ui';
import type { Column } from '@/components/ui';
import type { StaffUser } from '@/lib/types';

/** Roles above the staff line — only the owner may create or edit these. */
const PRIVILEGED: Role[] = ['owner', 'admin'];

const STAFF_ROLES: Role[] = [
  'head_of_studies',
  'head_of_class',
  'teacher',
  'finance',
  'discipline',
  'discipline_manager',
  'store',
  'librarian',
  'parent',
];

/**
 * Staff account management.
 *
 * The owner manages everyone (including other owners and admins); admins
 * manage staff only. New accounts always receive a temporary password — the
 * person sets their own at first sign-in.
 */
export default function UsersPage() {
  const t = useTranslations('users');
  const ti = useTranslations('imports.staff');
  const toast = useToast();
  const me = useAuthStore((s) => s.user);
  const isOwner = me?.role === 'owner';

  const roleOptions = useMemo<Role[]>(
    () => (isOwner ? [...PRIVILEGED, ...STAFF_ROLES] : STAFF_ROLES),
    [isOwner]
  );

  const [users, setUsers] = useState<StaffUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewFilter, setViewFilter] = useState<'all' | 'staff' | 'parents'>('all');
  // Which classroom each head of class manages, resolved after the user list.
  const [headAssignments, setHeadAssignments] = useState<Record<number, string>>({});

  // Create form
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<Role>('teacher');
  const [tempPassword, setTempPassword] = useState('');

  // Edit form
  const [editTarget, setEditTarget] = useState<StaffUser | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editRole, setEditRole] = useState<Role>('teacher');
  const [editActive, setEditActive] = useState(true);

  // Reset password form
  const [resetTarget, setResetTarget] = useState<StaffUser | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    api<{ items: StaffUser[] }>('/users')
      .then((data) => setUsers(data.items))
      .catch((err: Error) => toast.error('Could not load staff accounts', err.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    load();
    api<any[]>('/academic/classrooms')
      .then((rooms) => {
        const map: Record<number, string> = {};
        (rooms || []).forEach((room) => {
          if (room.head_of_class_id) map[room.head_of_class_id] = room.name;
        });
        setHeadAssignments(map);
      })
      .catch(() => undefined);
  }, [load]);

  const canManage = (row: StaffUser) =>
    String(row.id) !== me?.sub && (isOwner || !PRIVILEGED.includes(row.role as Role));

  const openCreate = () => {
    setFullName('');
    setEmail('');
    setPhone('');
    setRole('teacher');
    setTempPassword('');
    setError('');
    setCreateOpen(true);
  };

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await api('/users', {
        method: 'POST',
        body: JSON.stringify({
          full_name: fullName.trim(),
          email: email.trim(),
          phone: phone.trim() || null,
          role,
          password: tempPassword,
        }),
      });
      toast.success(`${fullName.trim()} can now sign in`, 'They will set their own password first.');
      setCreateOpen(false);
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (row: StaffUser) => {
    setEditTarget(row);
    setEditName(row.full_name);
    setEditPhone(row.phone ?? '');
    setEditRole(row.role as Role);
    setEditActive(row.is_active);
    setError('');
  };

  const saveEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editTarget) return;
    setSaving(true);
    setError('');
    try {
      await api(`/users/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: editName.trim(),
          phone: editPhone.trim() || null,
          role: editRole,
          is_active: editActive,
        }),
      });
      toast.success('Account updated');
      setEditTarget(null);
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const openReset = (row: StaffUser) => {
    setResetTarget(row);
    setResetPassword('');
    setError('');
  };

  const saveReset = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!resetTarget) return;
    setSaving(true);
    setError('');
    try {
      await api(`/users/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ new_password: resetPassword }),
      });
      toast.success('Password reset', 'They must set their own password at next sign-in.');
      setResetTarget(null);
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const visibleUsers = useMemo(() => {
    if (viewFilter === 'parents') return users.filter((u) => u.role === 'parent');
    if (viewFilter === 'staff') return users.filter((u) => u.role !== 'parent');
    return users;
  }, [users, viewFilter]);

  const columns: Column<StaffUser>[] = [
    {
      key: 'name',
      header: 'Name',
      render: (row) => (
        <div>
          <p className="font-semibold text-ink-900">{row.full_name}</p>
          <p className="text-xs text-ink-500">{row.email}</p>
          {row.role === 'parent' && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              <Users2 size={12} className="text-ink-400" />
              {row.children && row.children.length > 0 ? (
                row.children.map((child) => (
                  <span
                    key={child.id}
                    className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-2xs font-medium text-brand-700"
                  >
                    {child.full_name}
                    {child.classroom_name && (
                      <span className="text-brand-500">· {child.classroom_name}</span>
                    )}
                  </span>
                ))
              ) : (
                <span className="text-2xs italic text-ink-400">{t('no_children')}</span>
              )}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'phone',
      header: 'Phone',
      hideOnMobile: true,
      render: (row) => row.phone || '—',
    },
    {
      key: 'role',
      header: 'Role',
      render: (row) => (
        <div className="flex flex-col gap-1.5">
          <Badge tone={PRIVILEGED.includes(row.role as Role) ? 'brand' : 'neutral'} className="w-fit">
            {roleLabel(row.role)}
          </Badge>
          {row.role === 'head_of_class' && (
            headAssignments[row.id] ? (
              <span className="inline-flex w-fit items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-2xs font-medium text-brand-700">
                Heads {headAssignments[row.id]}
              </span>
            ) : (
              <span className="inline-flex w-fit items-center gap-1 rounded-full bg-warning-50 px-2 py-0.5 text-2xs font-medium text-warning-700">
                No class assigned yet
              </span>
            )
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <div className="flex flex-wrap items-center gap-1.5">
          {row.is_active ? (
            <Badge tone="success" dot>
              Active
            </Badge>
          ) : (
            <Badge tone="danger" dot>
              Disabled
            </Badge>
          )}
          {row.must_change_password && (
            <Badge tone="warning">Password pending</Badge>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (row) =>
        canManage(row) ? (
          <div className="flex items-center justify-end gap-1">
            <Button
              size="sm"
              variant="ghost"
              icon={<Pencil size={14} />}
              onClick={() => openEdit(row)}
            >
              Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              icon={<KeyRound size={14} />}
              onClick={() => openReset(row)}
            >
              Reset password
            </Button>
          </div>
        ) : (
          <span className="text-xs text-ink-400">
            {String(row.id) === me?.sub ? 'You' : 'Owner only'}
          </span>
        ),
    },
  ];

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">Staff accounts</h1>
          <p className="page-subtitle">
            Give each person a temporary password — they set their own at first
            sign-in.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Select
            aria-label="Filter accounts"
            value={viewFilter}
            onChange={(e) => setViewFilter(e.target.value as typeof viewFilter)}
          >
            <option value="all">{t('filter_all')}</option>
            <option value="staff">{t('filter_staff')}</option>
            <option value="parents">{t('filter_parents')}</option>
          </Select>
          <Button variant="secondary" onClick={() => setImportOpen(true)} icon={<FileSpreadsheet size={16} />}>
            {ti('import_button')}
          </Button>
          <Button onClick={openCreate} icon={<Plus size={16} />}>
            New account
          </Button>
        </div>
      </div>

      <DataTable
        columns={columns}
        rows={visibleUsers}
        rowKey={(row) => row.id}
        loading={loading}
        emptyIcon={<UserCog size={26} />}
        emptyTitle="No staff accounts yet"
        emptyDescription="Create accounts for teachers, finance, store, and other staff."
        emptyAction={
          <Button onClick={openCreate} icon={<Plus size={16} />}>
            New account
          </Button>
        }
      />

      {/* Bulk import */}
      <StaffImporter
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onDone={load}
      />

      {/* Create */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New staff account"
        description="They sign in with this email and the temporary password, then choose their own."
      >
        <form onSubmit={create} className="space-y-5">
          {error && <Alert tone="danger">{error}</Alert>}

          <Input
            label="Full name"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            autoFocus
            required
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <Input
              label="Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="07…"
            />
          </div>

          <Select
            label="Role"
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
            hint={
              isOwner
                ? 'Owners and admins can manage the school. Staff roles are limited to their module.'
                : 'Only the school owner can create admin accounts.'
            }
          >
            {roleOptions.map((r) => (
              <option key={r} value={r}>
                {roleLabel(r)}
              </option>
            ))}
          </Select>

          <Input
            label="Temporary password"
            type="text"
            value={tempPassword}
            onChange={(e) => setTempPassword(e.target.value)}
            hint="At least 8 characters. Share it privately — it works only until they set their own."
            minLength={8}
            autoComplete="off"
            required
          />

          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Create account
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit */}
      <Modal
        open={editTarget !== null}
        onClose={() => setEditTarget(null)}
        title={editTarget ? `Edit ${editTarget.full_name}` : 'Edit account'}
      >
        <form onSubmit={saveEdit} className="space-y-5">
          {error && <Alert tone="danger">{error}</Alert>}

          <Input
            label="Full name"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            required
          />

          <Input
            label="Phone"
            value={editPhone}
            onChange={(e) => setEditPhone(e.target.value)}
          />

          <Select
            label="Role"
            value={editRole}
            onChange={(e) => setEditRole(e.target.value as Role)}
            hint={
              isOwner
                ? undefined
                : 'Only the school owner can assign admin roles.'
            }
          >
            {roleOptions.map((r) => (
              <option key={r} value={r}>
                {roleLabel(r)}
              </option>
            ))}
          </Select>

          <label className="flex items-start gap-2.5 rounded-xl bg-ink-50 p-3">
            <input
              type="checkbox"
              className="checkbox mt-0.5"
              checked={editActive}
              onChange={(e) => setEditActive(e.target.checked)}
            />
            <span className="text-sm text-ink-600">
              Account is active
              <span className="mt-0.5 block text-xs text-ink-500">
                A disabled account cannot sign in. Nothing is deleted.
              </span>
            </span>
          </label>

          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save changes
            </Button>
          </div>
        </form>
      </Modal>

      {/* Reset password */}
      <Modal
        open={resetTarget !== null}
        onClose={() => setResetTarget(null)}
        title={resetTarget ? `Reset password — ${resetTarget.full_name}` : 'Reset password'}
        description="Set a new temporary password. They will be asked to choose their own at next sign-in."
      >
        <form onSubmit={saveReset} className="space-y-5">
          {error && <Alert tone="danger">{error}</Alert>}

          <Input
            label="New temporary password"
            type="text"
            value={resetPassword}
            onChange={(e) => setResetPassword(e.target.value)}
            hint="At least 8 characters."
            minLength={8}
            autoComplete="off"
            autoFocus
            required
          />

          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setResetTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Reset password
            </Button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
