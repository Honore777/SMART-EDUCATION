'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Menu, Bell, LogOut, CalendarRange, KeyRound } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { roleLabel } from '@/lib/navigation';
import { Avatar } from '@/components/ui/Avatar';
import { LocaleSwitcher } from './LocaleSwitcher';

interface NotificationItem {
  id: number;
  title: string;
  body: string;
  read_at: string | null;
  created_at: string;
}

interface Profile {
  full_name: string;
  email?: string | null;
}

/**
 * Application top bar: mobile menu trigger, active academic year, notification
 * bell, language switch, and the signed-in identity.
 */
export function Topbar({ onOpenNav }: { onOpenNav: () => void }) {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const clearUser = useAuthStore((s) => s.logout);

  const [year, setYear] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [profile, setProfile] = useState<Profile | null>(null);

  // Showing the active year in the chrome prevents the classic mistake of
  // recording marks or fees against the wrong school year.
  useEffect(() => {
    api<{ academic_year: string }>('/academic/years/active')
      .then((data) => setYear(data.academic_year))
      .catch(() => setYear(null));
    api<Profile>('/users/me')
      .then(setProfile)
      .catch(() => setProfile(null));
  }, []);

  useEffect(() => {
    let cancelled = false;

    const load = () => {
      api<NotificationItem[]>('/notifications')
        .then((items) => {
          if (!cancelled) {
            setUnread(items.filter((item) => !item.read_at).length);
          }
        })
        .catch(() => undefined);
    };

    load();
    const timer = setInterval(load, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const logout = async () => {
    // Detach this device first, so the next person to sign in on a shared
    // phone or school computer never receives the previous family's alerts.
    await api('/notifications/push-token', { method: 'DELETE' }).catch(() => undefined);
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    clearUser();
    router.push('/');
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-ink-200 bg-white/90 px-4 backdrop-blur sm:px-6">
      <button
        type="button"
        onClick={onOpenNav}
        className="btn-icon lg:hidden"
        aria-label="Open navigation"
      >
        <Menu size={20} />
      </button>

      {year && (
        <span className="hidden items-center gap-1.5 rounded-full bg-ink-100 px-3 py-1.5 text-xs font-medium text-ink-600 sm:inline-flex">
          <CalendarRange size={13} aria-hidden />
          {year}
        </span>
      )}

      <div className="ml-auto flex items-center gap-2 sm:gap-3">
        <button
          type="button"
          onClick={() => router.push('/notifications')}
          className="btn-icon relative"
          aria-label={unread > 0 ? `${unread} unread notifications` : 'Notifications'}
        >
          <Bell size={19} />
          {unread > 0 && (
            <span className="absolute right-1 top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-danger-500 px-1 text-[10px] font-bold text-white">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </button>

        <LocaleSwitcher />

        <div className="hidden h-8 w-px bg-ink-200 sm:block" aria-hidden />

        <div className="flex items-center gap-2.5">
          <Avatar name={profile?.full_name ?? roleLabel(user?.role)} size="sm" />
          <div className="hidden leading-tight sm:block">
            <p className="text-sm font-semibold text-ink-900">
              {profile?.full_name ?? roleLabel(user?.role)}
            </p>
            <p className="text-2xs text-ink-500">
              {profile?.email ?? roleLabel(user?.role)}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => router.push('/change-password')}
          className="btn-icon text-ink-500 hover:text-ink-700"
          aria-label="Change password"
          title="Change password"
        >
          <KeyRound size={18} />
        </button>

        <button
          type="button"
          onClick={logout}
          className="btn-icon text-ink-500 hover:text-danger-600"
          aria-label="Sign out"
          title="Sign out"
        >
          <LogOut size={18} />
        </button>
      </div>
    </header>
  );
}
