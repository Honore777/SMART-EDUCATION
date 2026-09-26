'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { LocaleSwitcher } from '@/components/LocaleSwitcher';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Field';
import { Alert } from '@/components/ui/Feedback';
import { GraduationCap, Lock, ShieldCheck, LogOut } from 'lucide-react';

/**
 * Forced first-run password screen.
 *
 * Staff accounts are provisioned with a temporary password; the API refuses
 * every other call until this succeeds, so the page sits outside the
 * dashboard shell on purpose.
 */
export default function ChangePasswordPage() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const logout = useAuthStore((s) => s.logout);

  // Same rehydration dance as DashboardLayout: wait one tick for the
  // persisted store before deciding nobody is signed in.
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setChecked(true), 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (checked && !user) {
      router.replace('/login');
    }
  }, [checked, user, router]);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const signOut = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    logout();
    router.push('/login');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const data = await api('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      setUser({
        sub: String(data.user_id),
        role: data.role,
        tenant_id: data.tenant_id,
        must_change_password: false,
      });
      router.push(data.role === 'parent' ? '/my-children' : '/dashboard');
    } catch (err: any) {
      setError(err?.message || 'Could not update your password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-ink-50">
      <div className="flex items-center justify-between p-6">
        <div className="flex items-center gap-2.5">
          <div className="rounded-xl bg-brand-600 p-2">
            <GraduationCap size={20} className="text-white" />
          </div>
          <span className="text-lg font-bold text-ink-900">SmartEducation</span>
        </div>
        <LocaleSwitcher />
      </div>

      <div className="flex flex-1 items-center justify-center px-6 pb-16">
        <form onSubmit={handleSubmit} className="w-full max-w-md space-y-5">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-100 text-brand-700">
            <ShieldCheck size={24} />
          </div>

          <div className="text-center">
            <h1 className="text-2xl font-bold text-ink-900">Set your own password</h1>
            <p className="mt-1.5 text-sm text-ink-500">
              {user?.must_change_password
                ? 'Your account was created with a temporary password. Choose your own to continue.'
                : 'Choose a new password for your account.'}
            </p>
          </div>

          {error && <Alert tone="danger">{error}</Alert>}

          <Input
            label="Current password"
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            leftIcon={<Lock size={16} />}
            autoComplete="current-password"
            autoFocus
            required
          />

          <Input
            label="New password"
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            leftIcon={<Lock size={16} />}
            autoComplete="new-password"
            hint="At least 8 characters."
            minLength={8}
            required
          />

          <Input
            label="Confirm new password"
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            leftIcon={<Lock size={16} />}
            autoComplete="new-password"
            minLength={8}
            required
          />

          <Button type="submit" loading={loading} fullWidth size="lg">
            Save password and continue
          </Button>

          <button
            type="button"
            onClick={signOut}
            className="mx-auto flex items-center gap-1.5 text-sm text-ink-500 hover:text-ink-700"
          >
            <LogOut size={14} />
            Sign out instead
          </button>
        </form>
      </div>
    </div>
  );
}
