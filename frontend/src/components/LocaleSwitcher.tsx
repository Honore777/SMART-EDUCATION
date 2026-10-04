'use client';

import { useTransition } from 'react';
import { Globe } from 'lucide-react';
import { usePathname, useRouter } from '@/i18n/routing';
import { useParams } from 'next/navigation';

const locales = [
  { code: 'en', label: 'English' },
  { code: 'rw', label: 'Kinyarwanda' },
  { code: 'fr', label: 'Français' },
];

export function LocaleSwitcher() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useParams();
  const [isPending, startTransition] = useTransition();

  const locale = (params?.locale as string) || 'en';

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const nextLocale = e.target.value;
    startTransition(() => {
      router.replace(pathname, { locale: nextLocale } as any);
    });
  };

  return (
    <label className="relative inline-flex items-center">
      <Globe size={15} className="pointer-events-none absolute left-3 text-ink-500" aria-hidden />
      <select
        value={locale}
        onChange={handleChange}
        disabled={isPending}
        aria-label="Language"
        className="select h-10 w-auto rounded-full border-ink-300 py-0 pl-9 pr-9 text-sm font-medium shadow-none"
      >
        {locales.map((l) => (
          <option key={l.code} value={l.code}>
            {l.label}
          </option>
        ))}
      </select>
    </label>
  );
}
