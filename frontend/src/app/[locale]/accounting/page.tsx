'use client';

import { useEffect, useState } from 'react';
import { Link } from '@/i18n/routing';
import { DashboardLayout } from '@/components/DashboardLayout';
import { AccountingNav, fmt } from '@/components/accounting/AccountingNav';
import { api } from '@/lib/api';

const TYPE_LABELS: Record<string, string> = {
  asset: 'Assets',
  liability: 'Liabilities',
  equity: 'Equity',
  income: 'Income',
  expense: 'Expenses',
};

export default function AccountingOverview() {
  const [balances, setBalances] = useState<any[]>([]);
  const [pl, setPl] = useState<any>(null);
  const [openingDone, setOpeningDone] = useState<boolean | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/accounting/accounts/balances').then(setBalances).catch((e: Error) => setError(e.message));
    api('/accounting/reports/profit-loss').then(setPl).catch(() => undefined);
    api('/accounting/opening-balances/status')
      .then((s: any) => setOpeningDone(Boolean(s.posted)))
      .catch(() => setOpeningDone(null));
  }, []);

  const byKey = (key: string) => balances.find((b) => b.system_key === key);
  const cards = [
    { key: 'cash', label: 'Cash on Hand' },
    { key: 'bank', label: 'Bank' },
    { key: 'mobile_money', label: 'Mobile Money' },
    { key: 'fees_receivable', label: 'Fees Receivable' },
    { key: 'accounts_payable', label: 'Accounts Payable' },
  ];
  const byType: Record<string, any[]> = {};
  for (const b of balances) {
    (byType[b.type] = byType[b.type] || []).push(b);
  }

  return (
    <DashboardLayout>
      <AccountingNav />
      <div className="mb-6">
        <h1 className="text-2xl font-bold">Accounting</h1>
        <p className="text-sm text-slate-500">
          The double-entry ledger — every fee, payment, expense and asset lands here.
        </p>
      </div>

      {error && <p className="mb-4 text-sm text-danger">{error}</p>}

      {openingDone === false && (
        <div className="card mb-6 border-l-4 border-amber-400 bg-amber-50">
          <h2 className="font-semibold">Set up the books</h2>
          <p className="mt-1 text-sm text-slate-600">
            No opening balances have been posted yet. Migrate the school's cash,
            bank and mobile-money position (plus any receivables and payables)
            so the ledger starts from the real position.
          </p>
          <Link href="/accounting/opening-balances" className="btn-primary mt-3 inline-block">
            Post opening balances
          </Link>
        </div>
      )}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {cards.map((c) => {
          const acct = byKey(c.key);
          return (
            <div key={c.key} className="card">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{c.label}</p>
              <p className="mt-1 text-xl font-bold">{fmt(acct?.balance)}</p>
            </div>
          );
        })}
      </div>

      {pl && (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <div className="card">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Total Income</p>
            <p className="mt-1 text-xl font-bold text-emerald-700">{fmt(pl.total_income)}</p>
          </div>
          <div className="card">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Total Expenses</p>
            <p className="mt-1 text-xl font-bold text-rose-700">{fmt(pl.total_expenses)}</p>
          </div>
          <div className="card">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Net Surplus / (Deficit)</p>
            <p className={`mt-1 text-xl font-bold ${Number(pl.net_surplus) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
              {fmt(pl.net_surplus)}
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {Object.keys(TYPE_LABELS).map((type) => (
          <div key={type} className="card">
            <h2 className="mb-3 font-semibold">{TYPE_LABELS[type]}</h2>
            <table className="w-full text-sm">
              <tbody>
                {(byType[type] || []).map((b) => (
                  <tr key={b.account_id} className="border-b last:border-0">
                    <td className="py-1.5">
                      <span className="mr-2 font-mono text-xs text-slate-400">{b.code}</span>
                      {b.name}
                    </td>
                    <td className="py-1.5 text-right font-medium">{fmt(b.balance)}</td>
                  </tr>
                ))}
                {(byType[type] || []).length === 0 && (
                  <tr><td className="py-1.5 text-slate-400">No accounts</td></tr>
                )}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </DashboardLayout>
  );
}
