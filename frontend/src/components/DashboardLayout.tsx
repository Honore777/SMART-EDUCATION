'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/store';
import { registerPushNotifications } from '@/lib/push';
import { LoadingState } from '@/components/ui/Feedback';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

/**
 * Shell for every authenticated screen.
 *
 * Guards the route (anyone without a session is bounced to the login page),
 * provides the toast channel, and lays out the sidebar / topbar / content grid.
 */
export function DashboardLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const [navOpen, setNavOpen] = useState(false);
  const [checked, setChecked] = useState(false);

  // Zustand rehydrates from localStorage on the client, so wait one tick
  // before deciding the visitor is unauthenticated.
  useEffect(() => {
    const timer = setTimeout(() => setChecked(true), 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!checked) return;
    if (!user) {
      router.replace('/login');
    } else if (user.must_change_password) {
      router.replace('/change-password');
    } else {
      // Best-effort: register this device for push once signed in.
      void registerPushNotifications();
    }
  }, [checked, user, router]);

  if (!checked || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink-50">
        <LoadingState label="Preparing your workspace…" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-ink-50">
      <Sidebar mobileOpen={navOpen} onClose={() => setNavOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onOpenNav={() => setNavOpen(true)} />
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto w-full max-w-7xl animate-fade-in">{children}</div>
        </main>
      </div>
    </div>
  );
}
