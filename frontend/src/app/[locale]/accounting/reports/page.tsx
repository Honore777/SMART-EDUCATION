'use client';

import { useEffect, useState } from 'react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { AccountingNav, fmt } from '@/components/accounting/AccountingNav';
import { api } from '@/lib/api';

type Tab = 'trial' | 'pl' | 'bs' | 'gl';
const TABS: { id: Tab; label: string }[] = [
  { id: 'trial', label: 'Trial Balance' },
  { id: 'pl', label: 'Profit & Loss' },
  { id: 'bs', label: 'Balance Sheet' },
  { id: 'gl', label: 'General Ledger' },
];

export default function ReportsPage() {
  const [tab, setTab] = useState<Tab>('trial');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [accounts, setAccounts] = useState<any[]>([]);
  const [glAccount, setGlAccount] = useState('');
  const [trial, setTrial] = useState<any>(null);
  const [pl, setPl] = useState<any>(null);
  const [bs, setBs] = useState<any>(null);
  const [gl, setGl] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const qs = () => {
    const p = new URLSearchParams();
    if (start) p.set('start_date', start);
    if (end) p.set('end_date', end);
    return p.toString();
  };

  const load = async () => {
    setError(''); setLoading(true);
    try {
      if (tab === 'trial') setTrial(await api(`/accounting/reports/trial-balance?${qs()}`));
      else if (tab === 'pl') setPl(await api(`/accounting/reports/profit-loss?${qs()}`));
      else if (tab === 'bs') setBs(await api(`/accounting/reports/balance-sheet?${end ? `as_of=${end}` : ''}`));
      else if (tab === 'gl' && glAccount) {
        setGl(await api(`/accounting/reports/general-ledger?account_id=${glAccount}&${qs()}`));
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    api('/accounting/accounts').then(setAccounts).catch(() => undefined);
  }, []);
  useEffect(() => { load(); }, [tab, glAccount]);

  const Section = ({ title, rows, total, amountKey = 'amount' }: any) => (
    <div className="card">
      <h2 className="mb-3 font-semibold">{title}</h2>
      <table className="w-full text-sm">
        <tbody>
          {rows.map((r: any) => (
            <tr key={r.account_id} className="border-b last:border-0">
              <td className="py-1.5">
                <span className="mr-2 font-mono text-xs text-slate-400">{r.code}</span>
                {r.name}
              </td>
              <td className="py-1.5 text-right font-medium">{fmt(r[amountKey])}</td>
            </tr>
          ))}
          <tr className="font-bold">
            <td className="py-1.5">Total</td>
            <td className="py-1.5 text-right">{fmt(total)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );

  return (
    <DashboardLayout>
      <AccountingNav />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Financial Statements</h1>
        <div className="flex items-center gap-2">
          <input type="date" className="input w-auto" value={start}
            onChange={(e) => setStart(e.target.value)} title="From" />
          <input type="date" className="input w-auto" value={end}
            onChange={(e) => setEnd(e.target.value)} title="To" />
          <button onClick={load} className="btn-secondary" disabled={loading}>
            {loading ? 'Loading…' : 'Apply'}
          </button>
        </div>
      </div>

      <div className="mb-6 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={`rounded-xl px-3 py-1.5 text-sm font-medium ${
              tab === t.id ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}>
            {t.label}
          </button>
        ))}
      </div>

      {error && <p className="mb-4 text-sm text-danger">{error}</p>}

      {tab === 'trial' && trial && (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-100 text-left">
              <tr>
                <th className="p-2">Code</th><th className="p-2">Account</th><th className="p-2">Type</th>
                <th className="p-2 text-right">Debit</th><th className="p-2 text-right">Credit</th>
              </tr>
            </thead>
            <tbody>
              {trial.rows.map((r: any) => (
                <tr key={r.account_id} className="border-b last:border-0">
                  <td className="p-2 font-mono text-xs">{r.code}</td>
                  <td className="p-2">{r.name}</td>
                  <td className="p-2 text-xs capitalize text-slate-500">{r.type}</td>
                  <td className="p-2 text-right">{Number(r.debit) ? fmt(r.debit) : ''}</td>
                  <td className="p-2 text-right">{Number(r.credit) ? fmt(r.credit) : ''}</td>
                </tr>
              ))}
              <tr className="font-bold">
                <td className="p-2" colSpan={3}>Totals</td>
                <td className="p-2 text-right">{fmt(trial.total_debit)}</td>
                <td className="p-2 text-right">{fmt(trial.total_credit)}</td>
              </tr>
            </tbody>
          </table>
          {trial.rows.length === 0 && (
            <p className="p-4 text-center text-sm text-slate-400">
              Nothing posted yet — post opening balances to begin.
            </p>
          )}
        </div>
      )}

      {tab === 'pl' && pl && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Section title="Income" rows={pl.income} total={pl.total_income} />
            <Section title="Expenses" rows={pl.expenses} total={pl.total_expenses} />
          </div>
          <div className={`card text-center ${Number(pl.net_surplus) >= 0 ? 'bg-emerald-50' : 'bg-rose-50'}`}>
            <p className="text-sm font-medium text-slate-600">Net Surplus / (Deficit) for the period</p>
            <p className={`mt-1 text-3xl font-bold ${Number(pl.net_surplus) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
              {fmt(pl.net_surplus)}
            </p>
          </div>
        </div>
      )}

      {tab === 'bs' && bs && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Section title="Assets" rows={bs.assets} total={bs.total_assets} amountKey="balance" />
            <div className="space-y-6">
              <Section title="Liabilities" rows={bs.liabilities} total={bs.total_liabilities} amountKey="balance" />
              <div className="card">
                <h2 className="mb-3 font-semibold">Equity</h2>
                <table className="w-full text-sm">
                  <tbody>
                    {bs.equity.map((r: any) => (
                      <tr key={r.account_id} className="border-b last:border-0">
                        <td className="py-1.5">
                          <span className="mr-2 font-mono text-xs text-slate-400">{r.code}</span>
                          {r.name}
                        </td>
                        <td className="py-1.5 text-right font-medium">{fmt(r.balance)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td className="py-1.5 text-slate-600">Current surplus / (deficit)</td>
                      <td className="py-1.5 text-right font-medium">{fmt(bs.net_surplus)}</td>
                    </tr>
                    <tr className="font-bold">
                      <td className="py-1.5">Total equity</td>
                      <td className="py-1.5 text-right">{fmt(bs.equity_plus_surplus)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          <div className={`card text-center ${
            Math.abs(Number(bs.total_assets) - (Number(bs.total_liabilities) + Number(bs.equity_plus_surplus))) < 0.01
              ? 'bg-emerald-50' : 'bg-rose-50'
          }`}>
            <p className="text-sm">
              Assets {fmt(bs.total_assets)} = Liabilities {fmt(bs.total_liabilities)} + Equity {fmt(bs.equity_plus_surplus)}
            </p>
          </div>
        </div>
      )}

      {tab === 'gl' && (
        <div className="card overflow-x-auto">
          <div className="mb-4">
            <select className="input max-w-sm" value={glAccount}
              onChange={(e) => setGlAccount(e.target.value)}>
              <option value="">Choose an account…</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
              ))}
            </select>
          </div>
          {glAccount && (
            <table className="w-full text-sm">
              <thead className="bg-slate-100 text-left">
                <tr>
                  <th className="p-2">Entry</th><th className="p-2">Date</th><th className="p-2">Memo</th>
                  <th className="p-2 text-right">Debit</th><th className="p-2 text-right">Credit</th>
                  <th className="p-2 text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                {gl.map((l: any, i: number) => (
                  <tr key={i} className="border-b last:border-0">
                    <td className="p-2 font-mono text-xs">{l.entry_number}</td>
                    <td className="p-2 whitespace-nowrap">{l.entry_date}</td>
                    <td className="p-2">{l.description || l.memo}</td>
                    <td className="p-2 text-right">{Number(l.debit) ? fmt(l.debit) : ''}</td>
                    <td className="p-2 text-right">{Number(l.credit) ? fmt(l.credit) : ''}</td>
                    <td className="p-2 text-right font-medium">{fmt(l.running_balance)}</td>
                  </tr>
                ))}
                {gl.length === 0 && (
                  <tr><td colSpan={6} className="p-4 text-center text-slate-400">
                    No posted lines in this account for the selected range.
                  </td></tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      )}
    </DashboardLayout>
  );
}
