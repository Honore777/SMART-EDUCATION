'use client';

import { useEffect, useState } from 'react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { AccountingNav, fmt } from '@/components/accounting/AccountingNav';
import { api } from '@/lib/api';

/**
 * Go-live migration: enter where the money actually sits on day one — cash,
 * bank, mobile money, receivables, payables — and the balancing figure lands
 * in Opening Balance Equity, exactly as a professional cutover does.
 */
export default function OpeningBalancesPage() {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [asOf, setAsOf] = useState('');
  const [status, setStatus] = useState<any>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      setAccounts(await api('/accounting/accounts'));
      setStatus(await api('/accounting/opening-balances/status'));
    } catch (err: any) {
      setError(err.message);
    }
  };
  useEffect(() => { load(); }, []);

  const entered = accounts
    .map((a) => ({ a, amount: parseFloat(amounts[a.id] || '') || 0 }))
    .filter((r) => r.amount !== 0);
  const net = entered.reduce((s, r) => s + r.amount, 0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setSuccess('');
    if (!asOf) { setError('Pick the date these balances are as at.'); return; }
    if (entered.length === 0) { setError('Enter at least one balance.'); return; }
    setBusy(true);
    try {
      const entry = await api('/accounting/opening-balances', {
        method: 'POST',
        body: JSON.stringify({
          as_of_date: asOf,
          lines: entered.map((r) => ({ account_id: r.a.id, amount: r.amount })),
        }),
      });
      setSuccess(`Opening balances posted as ${entry.entry_number} — the books are live.`);
      setAmounts({});
      load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const groups: Record<string, any[]> = {};
  for (const a of accounts) {
    (groups[a.type] = groups[a.type] || []).push(a);
  }
  const TITLES: Record<string, string> = {
    asset: 'Assets — positive amounts (money held / owed to you)',
    liability: 'Liabilities — enter as negative (money you owe)',
    equity: 'Equity — enter as negative',
    income: 'Income', expense: 'Expenses',
  };

  return (
    <DashboardLayout>
      <AccountingNav />
      <h1 className="mb-2 text-2xl font-bold">Opening Balances</h1>
      <p className="mb-6 max-w-2xl text-sm text-slate-500">
        Enter the school's position on the day you go live. Positive numbers are
        debit balances (cash, bank, mobile money, fees owed to you); negative
        numbers are credit balances (amounts you owe). Whatever doesn't balance
        flows automatically to <em>Opening Balance Equity</em>.
      </p>

      {status?.posted && (
        <div className="card mb-6 border-l-4 border-emerald-400 bg-emerald-50">
          <p className="text-sm">
            Opening balances already posted
            {status.entries.map((en: any) => (
              <span key={en.entry_number} className="ml-2 font-mono text-xs">
                {en.entry_number} ({en.entry_date})
              </span>
            ))}
            . Posting another entry adds to them — correct mistakes with a
            manual journal or a reversal instead.
          </p>
        </div>
      )}

      {error && <p className="mb-4 text-sm text-danger">{error}</p>}
      {success && <p className="mb-4 text-sm text-success">{success}</p>}

      <form onSubmit={submit} className="space-y-6">
        <div className="card max-w-xs">
          <label className="mb-1.5 block text-sm font-medium text-slate-700">Balances as at</label>
          <input type="date" className="input" value={asOf} required
            onChange={(e) => setAsOf(e.target.value)} />
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          {['asset', 'liability', 'equity'].map((type) => (
            <div key={type} className="card">
              <h2 className="mb-3 font-semibold">{TITLES[type]}</h2>
              <div className="space-y-2">
                {(groups[type] || []).map((a) => (
                  <div key={a.id} className="flex items-center gap-3">
                    <span className="flex-1 text-sm">
                      <span className="mr-2 font-mono text-xs text-slate-400">{a.code}</span>
                      {a.name}
                    </span>
                    <input type="number" step="0.01" className="input w-40 text-right"
                      placeholder="0" value={amounts[a.id] ?? ''}
                      onChange={(e) => setAmounts({ ...amounts, [a.id]: e.target.value })} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="card flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <p>Entered net position: <strong>{fmt(net)}</strong></p>
            <p className="text-slate-500">
              {net === 0
                ? 'Fully balanced — no equity plug needed.'
                : `${fmt(Math.abs(net))} will ${net > 0 ? 'credit' : 'debit'} Opening Balance Equity.`}
            </p>
          </div>
          <button type="submit" className="btn-primary" disabled={busy || entered.length === 0}>
            {busy ? 'Posting…' : 'Post opening balances'}
          </button>
        </div>
      </form>
    </DashboardLayout>
  );
}
