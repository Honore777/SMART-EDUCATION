'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { Link } from '@/i18n/routing';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { publicImage } from '@/lib/images';
import { LocaleSwitcher } from './LocaleSwitcher';

export function Header() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const clearUser = useAuthStore((s) => s.logout);
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    api<{ full_name: string }>('/users/me')
      .then((p) => setName(p.full_name))
      .catch(() => setName(null));
  }, [user?.sub]);

  const logout = async () => {
    // Detach this device first, so a shared phone or school computer does not
    // keep receiving alerts meant for the account that just signed out.
    await api('/notifications/push-token', { method: 'DELETE' }).catch(() => {});
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    clearUser();
    router.push('/');
  };

  return (
    <header className="bg-white border-b border-slate-200 h-16 flex items-center justify-between px-6 sticky top-0 z-10">
      <div className="flex items-center gap-3">
        <Image
          src={publicImage('systemlogo.jfif')}
          alt="SmartEducation"
          width={56}
          height={56}
          className="h-14 w-14 object-contain"
          unoptimized
        />
        <span className="font-bold text-primary-700 text-2xl">SmartEducation</span>
      </div>
      <div className="flex items-center gap-4">
        {user && (
          <>
            <span className="text-sm font-medium text-slate-700 hidden sm:inline">
              {name ?? 'Account'}
            </span>
            <Link href="/dashboard" className="text-sm font-medium text-primary-700 hover:underline">
              Dashboard
            </Link>
          </>
        )}
        <LocaleSwitcher />
        {user && (
          <button onClick={logout} className="text-sm text-danger font-medium hover:underline">
            Logout
          </button>
        )}
      </div>
    </header>
  );
}
