'use client';

import { useEffect, useState } from 'react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { AccountingNav } from '@/components/accounting/AccountingNav';
import { api } from '@/lib/api';

const STATUS_BADGE: Record<string, string> = {
  open: 'bg-emerald-100 text-emerald-700',
  closed: 'bg-slate-200 text-slate-600',
};

export default function PeriodsPage() {
  const [periods, setPeriods] = useState<any[]>([]);
  const [form, setForm] = useState({ name: '', start_date: '', end_date: '' });
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const load = async () => {
    try {
      setPeriods(await api('/accounting/periods'));
    } catch (err: any) {
      setError(err.message);
    }
  };
  useEffect(() => { load(); }, []);

  const createPeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await api('/accounting/periods', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name.trim(),
          start_date: form.start_date,
          end_date: form.end_date,
        }),
      });
      setSuccess('Fiscal period created');
      setForm({ name: '', start_date: '', end_date: '' });
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const act = async (id: number, action: 'close' | 'reopen') => {
    setError(''); setSuccess('');
    try {
      await api(`/accounting/periods/${id}/${action}`, { method: 'POST' });
      setSuccess(action === 'close' ? 'Period closed — no more postings into it' : 'Period reopened');
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <DashboardLayout>
      <AccountingNav />
      <h1 className="mb-2 text-2xl font-bold">Fiscal Periods</h1>
      <p className="mb-6 max-w-2xl text-sm text-slate-500">
        Close a period when the books for it are final — payments, expenses and
        journals dated inside a closed period are refused. Reopening is an
        owner-only action and is fully audited.
      </p>

      <div className="grid gap-6 lg:grid-cols-3">
        <form onSubmit={createPeriod} className="card h-fit space-y-4">
          <h2 className="font-semibold">New period</h2>
          {error && <p className="text-sm text-danger">{error}</p>}
          {success && <p className="text-sm text-success">{success}</p>}
          <input className="input" placeholder="Name — e.g. FY 2027" value={form.name} required
            onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input type="date" className="input" value={form.start_date} required
            onChange={(e) => setForm({ ...form, start_date: e.target.value })} title="Start" />
          <input type="date" className="input" value={form.end_date} required
            onChange={(e) => setForm({ ...form, end_date: e.target.value })} title="End" />
          <p className="text-xs text-slate-500">
            Periods may not overlap. A calendar-year period is created
            automatically the first time an entry is posted, so you only need
            this for custom years.
          </p>
          <button type="submit" className="btn-primary">Create period</button>
        </form>

        <div className="card overflow-x-auto lg:col-span-2">
          <h2 className="mb-3 font-semibold">Periods</h2>
          <table className="w-full text-sm">
            <thead className="bg-slate-100 text-left">
              <tr>
                <th className="p-2">Name</th><th className="p-2">Start</th><th className="p-2">End</th>
                <th className="p-2">Status</th><th className="p-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => (
                <tr key={p.id} className="border-b last:border-0">
                  <td className="p-2 font-medium">{p.name}</td>
                  <td className="p-2">{p.start_date}</td>
                  <td className="p-2">{p.end_date}</td>
                  <td className="p-2">
                    <span className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[p.status]}`}>
                      {p.status}
                    </span>
                  </td>
                  <td className="p-2 text-right">
                    {p.status === 'open' ? (
                      <button type="button" onClick={() => act(p.id, 'close')}
                        className="text-xs font-medium text-rose-700 hover:underline">
                        Close period
                      </button>
                    ) : (
                      <button type="button" onClick={() => act(p.id, 'reopen')}
                        className="text-xs font-medium text-primary-700 hover:underline">
                        Reopen (owner)
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {periods.length === 0 && (
                <tr><td colSpan={5} className="p-4 text-center text-slate-400">
                  No periods yet — the first journal entry creates the current
                  calendar-year period automatically.
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </DashboardLayout>
  );
}
