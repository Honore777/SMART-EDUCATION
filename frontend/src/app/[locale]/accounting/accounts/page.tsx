'use client';

import { useEffect, useState } from 'react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { AccountingNav, fmt } from '@/components/accounting/AccountingNav';
import { api } from '@/lib/api';

const TYPES = ['asset', 'liability', 'equity', 'income', 'expense'];
const TYPE_LABELS: Record<string, string> = {
  asset: 'Assets', liability: 'Liabilities', equity: 'Equity',
  income: 'Income', expense: 'Expenses',
};

export default function AccountsPage() {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [balances, setBalances] = useState<Record<number, string>>({});
  const [form, setForm] = useState({ code: '', name: '', type: 'expense', parent_id: '' });
  const [editing, setEditing] = useState<any | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const load = async () => {
    try {
      setAccounts(await api('/accounting/accounts?include_inactive=true'));
      const bals: any[] = await api('/accounting/accounts/balances');
      setBalances(Object.fromEntries(bals.map((b) => [b.account_id, b.balance])));
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => { load(); }, []);

  const startEdit = (a: any) => {
    setEditing(a);
    setForm({ code: a.code, name: a.name, type: a.type, parent_id: a.parent_id ? String(a.parent_id) : '' });
    setError(''); setSuccess('');
  };

  const cancelEdit = () => {
    setEditing(null);
    setForm({ code: '', name: '', type: 'expense', parent_id: '' });
  };

  const submitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      if (editing) {
        await api(`/accounting/accounts/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            code: form.code.trim(), name: form.name.trim(), type: form.type,
            parent_id: form.parent_id ? parseInt(form.parent_id, 10) : null,
          }),
        });
        setSuccess('Account updated');
        cancelEdit();
      } else {
        await api('/accounting/accounts', {
          method: 'POST',
          body: JSON.stringify({
            code: form.code.trim(), name: form.name.trim(), type: form.type,
            parent_id: form.parent_id ? parseInt(form.parent_id, 10) : undefined,
          }),
        });
        setSuccess('Account created');
        setForm({ code: '', name: '', type: 'expense', parent_id: '' });
      }
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const toggleActive = async (a: any) => {
    setError('');
    try {
      await api(`/accounting/accounts/${a.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !a.active }),
      });
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <DashboardLayout>
      <AccountingNav />
      <h1 className="mb-6 text-2xl font-bold">Chart of Accounts</h1>

      <div className="grid gap-6 lg:grid-cols-3">
        <form onSubmit={submitForm} className="card h-fit space-y-4">
          <h2 className="font-semibold">{editing ? `Edit ${editing.code} — ${editing.name}` : 'New account'}</h2>
          {error && <p className="text-sm text-danger">{error}</p>}
          {success && <p className="text-sm text-success">{success}</p>}
          <input className="input" placeholder="Code — e.g. 1510" value={form.code}
            onChange={(e) => setForm({ ...form, code: e.target.value })} required
            disabled={Boolean(editing?.system_key)} />
          <input className="input" placeholder="Name — e.g. Computers" value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          <select className="input" value={form.type}
            onChange={(e) => setForm({ ...form, type: e.target.value })}
            disabled={Boolean(editing?.system_key)}>
            {TYPES.map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
          </select>
          <select className="input" value={form.parent_id}
            onChange={(e) => setForm({ ...form, parent_id: e.target.value })}>
            <option value="">No parent (top level)</option>
            {accounts.filter((a) => !editing || a.id !== editing.id).map((a) => (
              <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
            ))}
          </select>
          <div className="flex items-center gap-2">
            <button type="submit" className="btn-primary">
              {editing ? 'Save changes' : 'Add account'}
            </button>
            {editing && (
              <button type="button" className="btn-secondary" onClick={cancelEdit}>Cancel</button>
            )}
          </div>
          {editing?.system_key && (
            <p className="text-xs text-slate-500">
              System account — only the name can be changed; automatic postings rely on the rest.
            </p>
          )}
        </form>

        <div className="space-y-6 lg:col-span-2">
          {TYPES.map((type) => {
            const rows = accounts.filter((a) => a.type === type);
            return (
              <div key={type} className="card">
                <h2 className="mb-3 font-semibold">{TYPE_LABELS[type]}</h2>
                <table className="w-full text-sm">
                  <thead className="bg-slate-100 text-left">
                    <tr>
                      <th className="p-2">Code</th><th className="p-2">Account</th>
                      <th className="p-2 text-right">Balance</th><th className="p-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((a) => (
                      <tr key={a.id} className={`border-b last:border-0 ${!a.active ? 'opacity-50' : ''}`}>
                        <td className="p-2 font-mono text-xs">{a.code}</td>
                        <td className="p-2">
                          {a.name}
                          {a.system_key && (
                            <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase text-slate-500">
                              system
                            </span>
                          )}
                        </td>
                        <td className="p-2 text-right font-medium">{fmt(balances[a.id])}</td>
                        <td className="p-2 text-right">
                          <button type="button" onClick={() => startEdit(a)}
                            className="mr-3 text-xs font-medium text-primary-700 hover:underline">
                            Edit
                          </button>
                          {!a.system_key && (
                            <button type="button" onClick={() => toggleActive(a)}
                              className="text-xs font-medium text-primary-700 hover:underline">
                              {a.active ? 'Deactivate' : 'Activate'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {rows.length === 0 && (
                      <tr><td colSpan={4} className="p-2 text-slate-400">No accounts</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
      </div>
    </DashboardLayout>
  );
}
