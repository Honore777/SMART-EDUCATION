'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { Link, usePathname } from '@/i18n/routing';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { navigationFor, roleLabel } from '@/lib/navigation';
import { publicImage } from '@/lib/images';
import { cn } from '@/lib/cn';

/**
 * Primary navigation.
 *
 * Rendered as a fixed rail on desktop and a slide-over drawer on phones, since
 * teachers frequently mark attendance from a handset.
 */
export function Sidebar({
  mobileOpen = false,
  onClose,
}: {
  mobileOpen?: boolean;
  onClose?: () => void;
}) {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const user = useAuthStore((s) => s.user);
  const sections = navigationFor(user?.role);

  const [profileName, setProfileName] = useState<string | null>(null);
  const [schoolName, setSchoolName] = useState<string | null>(null);

  // The chrome shows the person and the school — never raw ids.
  useEffect(() => {
    api<{ full_name: string }>('/users/me')
      .then((p) => setProfileName(p.full_name))
      .catch(() => setProfileName(null));
    api<{ name: string }>('/schools/me')
      .then((s) => setSchoolName(s.name))
      .catch(() => setSchoolName(null));
  }, [user?.sub]);

  // Fall back to the bundled English label when a locale is missing the key,
  // so navigation never renders a raw translation key to a school.
  const translate = (key: string, fallback: string) => {
    try {
      const value = t(key);
      return value === key ? fallback : value;
    } catch {
      return fallback;
    }
  };

  const content = (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center gap-2.5 border-b border-ink-200 px-4">
        <Image
          src={publicImage('systemlogo.jfif')}
          alt=""
          width={36}
          height={36}
          className="h-9 w-9 rounded-lg object-contain"
          unoptimized
        />
        <span className="text-base font-bold text-ink-900">SmartEducation</span>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="btn-icon ml-auto lg:hidden"
            aria-label="Close navigation"
          >
            <X size={18} />
          </button>
        )}
      </div>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
        {sections.map((section, index) => (
          <div key={section.title ?? `section-${index}`}>
            {section.title && (
              <p className="mb-2 px-3 text-2xs font-semibold uppercase tracking-wider text-ink-400">
                {section.titleKey ? translate(section.titleKey, section.title) : section.title}
              </p>
            )}
            <div className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                const active =
                  pathname === item.href || pathname.startsWith(`${item.href}/`);

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={onClose}
                    aria-current={active ? 'page' : undefined}
                    className={cn('nav-link', active && 'nav-link-active')}
                  >
                    <Icon size={18} className="shrink-0" aria-hidden />
                    <span className="truncate">{translate(item.key, item.label)}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-ink-200 p-4">
        <div className="rounded-xl bg-ink-50 px-3 py-2.5">
          <p className="truncate text-xs font-semibold text-ink-700">
            {profileName ?? roleLabel(user?.role)}
          </p>
          <p className="mt-0.5 truncate text-2xs text-ink-500">
            {user?.role === 'platform_owner'
              ? 'Platform'
              : schoolName ?? roleLabel(user?.role)}
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop rail */}
      <aside className="hidden w-[17rem] shrink-0 border-r border-ink-200 bg-white lg:block">
        <div className="sticky top-0 h-screen">{content}</div>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-ink-950/50 backdrop-blur-sm animate-fade-in"
            onClick={onClose}
            aria-hidden
          />
          <aside className="absolute inset-y-0 left-0 w-[17rem] bg-white shadow-popover animate-slide-down">
            {content}
          </aside>
        </div>
      )}
    </>
  );
}
