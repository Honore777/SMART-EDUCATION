'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { publicImage } from '@/lib/images';
import { LocaleSwitcher } from './LocaleSwitcher';

export function Header() {
  const t = useTranslations('nav');
  const th = useTranslations('home');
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
    <header className="sticky top-0 z-50 border-b border-ink-200/70 bg-white/85 backdrop-blur-md">
      <div className="mx-auto flex h-[4.25rem] max-w-7xl items-center justify-between px-6">
        <Link href="/" className="flex items-center gap-3">
          <Image
            src={publicImage('systemlogo.webp')}
            alt="SmartEducation"
            width={44}
            height={44}
            className="h-11 w-11 object-contain"
            unoptimized
          />
          <span className="font-display text-xl font-bold tracking-tight text-ink-900">
            SmartEducation
          </span>
        </Link>

        <nav className="hidden items-center gap-8 text-sm font-medium text-ink-600 md:flex">
          <Link href="#features" className="transition hover:text-ink-900">{th('nav_features')}</Link>
          <Link href="#faq" className="transition hover:text-ink-900">{th('nav_faq')}</Link>
        </nav>

        <div className="flex items-center gap-3">
          <LocaleSwitcher />
          {user ? (
            <>
              <span className="hidden text-sm font-medium text-ink-700 lg:inline">{name ?? ''}</span>
              <Link href="/dashboard" className="btn-primary rounded-full px-5">
                {t('dashboard')}
              </Link>
              <button onClick={logout} className="text-sm font-medium text-ink-500 transition hover:text-ink-900">
                {t('logout')}
              </button>
            </>
          ) : (
            <>
              <Link href="/login" className="hidden text-sm font-medium text-ink-700 transition hover:text-ink-900 sm:inline">
                {t('login')}
              </Link>
              <Link href="/register" className="btn-primary rounded-full px-5">
                {th('get_started')}
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
