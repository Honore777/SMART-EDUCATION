'use client';

import { Link, usePathname } from '@/i18n/routing';

const TABS = [
  { href: '/accounting', label: 'Overview' },
  { href: '/accounting/accounts', label: 'Chart of Accounts' },
  { href: '/accounting/journals', label: 'Journal Entries' },
  { href: '/accounting/expenses', label: 'Expenses' },
  { href: '/accounting/assets', label: 'Fixed Assets' },
  { href: '/accounting/reports', label: 'Statements' },
  { href: '/accounting/periods', label: 'Periods' },
  { href: '/accounting/opening-balances', label: 'Opening Balances' },
];

/** Tab strip shared by every page inside the accounting module. */
export function AccountingNav() {
  const pathname = usePathname();
  return (
    <div className="mb-6 flex flex-wrap gap-2">
      {TABS.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={`rounded-xl px-3 py-1.5 text-sm font-medium transition-colors ${
              active
                ? 'bg-primary-700 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}

/** Localized money display — thousands separators, no decimals. */
export function fmt(amount: number | string | null | undefined): string {
  const n = Number(amount ?? 0);
  return n.toLocaleString(undefined, { maximumFractionDigits: 0 });
}
