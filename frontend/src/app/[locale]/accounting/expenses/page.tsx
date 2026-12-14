'use client';

import { useEffect, useState } from 'react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { AccountingNav, fmt } from '@/components/accounting/AccountingNav';
import { api } from '@/lib/api';

const STATUS_BADGE: Record<string, string> = {
  paid: 'bg-emerald-100 text-emerald-700',
  payable: 'bg-amber-100 text-amber-700',
  cancelled: 'bg-rose-100 text-rose-700',
};

export default function ExpensesPage() {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [page, setPage] = useState<any>({ items: [], total: 0, page: 1, total_pages: 1 });
  const [pageNum, setPageNum] = useState(1);
  const [settleFor, setSettleFor] = useState<number | null>(null);
  const [settleAccount, setSettleAccount] = useState('');
  const [form, setForm] = useState({
    expense_account_id: '', paid_from_account_id: 'cash', supplier: '',
    description: '', amount: '', expense_date: '', reference: '',
  });
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const expenseAccounts = accounts.filter((a) => a.type === 'expense');
  const cashAccounts = accounts.filter((a) => a.type === 'asset'
    && ['cash', 'bank', 'mobile_money'].includes(a.system_key));

  const cashId = (sel: string) =>
    accounts.find((a) => a.system_key === sel)?.id ?? null;

  const load = async () => {
    try {
      setPage(await api(`/accounting/expenses?page=${pageNum}&page_size=25`));
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    api('/accounting/accounts').then(setAccounts).catch(() => undefined);
  }, []);
  useEffect(() => { load(); }, [pageNum]);

  const createExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await api('/accounting/expenses', {
        method: 'POST',
        body: JSON.stringify({
          expense_account_id: parseInt(form.expense_account_id, 10),
          paid_from_account_id: form.paid_from_account_id === 'credit'
            ? undefined : cashId(form.paid_from_account_id),
          supplier: form.supplier.trim() || undefined,
          description: form.description.trim(),
          amount: parseFloat(form.amount),
          expense_date: form.expense_date || undefined,
          reference: form.reference.trim() || undefined,
        }),
      });
      setSuccess('Expense recorded and posted to the ledger');
      setForm({ ...form, supplier: '', description: '', amount: '', reference: '' });
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const settle = async (id: number) => {
    setError(''); setSuccess('');
    try {
      await api(`/accounting/expenses/${id}/settle`, {
        method: 'POST',
        body: JSON.stringify({ paid_from_account_id: parseInt(settleAccount, 10) }),
      });
      setSuccess('Supplier paid — payable cleared');
      setSettleFor(null); setSettleAccount('');
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const cancel = async (id: number) => {
    setError(''); setSuccess('');
    try {
      await api(`/accounting/expenses/${id}/cancel`, { method: 'POST' });
      setSuccess('Expense cancelled — posting reversed');
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <DashboardLayout>
      <AccountingNav />
      <h1 className="mb-6 text-2xl font-bold">Expenses</h1>

      <div className="grid gap-6 lg:grid-cols-3">
        <form onSubmit={createExpense} className="card h-fit space-y-4">
          <h2 className="font-semibold">Record expense</h2>
          {error && <p className="text-sm text-danger">{error}</p>}
          {success && <p className="text-sm text-success">{success}</p>}
          <select className="input" value={form.expense_account_id} required
            onChange={(e) => setForm({ ...form, expense_account_id: e.target.value })}>
            <option value="">Expense account…</option>
            {expenseAccounts.map((a) => (
              <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
            ))}
          </select>
          <input className="input" placeholder="Description — e.g. January salaries"
            value={form.description} required
            onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <input className="input" placeholder="Supplier (optional)" value={form.supplier}
            onChange={(e) => setForm({ ...form, supplier: e.target.value })} />
          <input type="number" min="0.01" step="0.01" className="input" placeholder="Amount"
            value={form.amount} required
            onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          <input type="date" className="input" value={form.expense_date}
            onChange={(e) => setForm({ ...form, expense_date: e.target.value })} title="Expense date" />
          <input className="input" placeholder="Invoice / receipt no. (optional)"
            value={form.reference}
            onChange={(e) => setForm({ ...form, reference: e.target.value })} />
          <div>
            <p className="mb-1.5 text-sm font-medium text-slate-700">Paid from</p>
            <select className="input" value={form.paid_from_account_id}
              onChange={(e) => setForm({ ...form, paid_from_account_id: e.target.value })}>
              <option value="cash">Cash on Hand</option>
              <option value="bank">Bank Account</option>
              <option value="mobile_money">Mobile Money</option>
              <option value="credit">On credit — pay later (Accounts Payable)</option>
            </select>
          </div>
          <button type="submit" className="btn-primary">Record & post</button>
        </form>

        <div className="card overflow-x-auto lg:col-span-2">
          <h2 className="mb-3 font-semibold">Expense register</h2>
          <table className="w-full text-sm">
            <thead className="bg-slate-100 text-left">
              <tr>
                <th className="p-2">Date</th><th className="p-2">Description</th>
                <th className="p-2">Account</th><th className="p-2">Supplier</th>
                <th className="p-2 text-right">Amount</th><th className="p-2">Status</th>
                <th className="p-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((x: any) => (
                <tr key={x.id} className="border-b last:border-0">
                  <td className="p-2 whitespace-nowrap">{x.expense_date}</td>
                  <td className="p-2">{x.description}{x.reference ? ` (${x.reference})` : ''}</td>
                  <td className="p-2 text-xs text-slate-500">{x.expense_account_name}</td>
                  <td className="p-2">{x.supplier}</td>
                  <td className="p-2 text-right font-medium">{fmt(x.amount)}</td>
                  <td className="p-2">
                    <span className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[x.status]}`}>
                      {x.status}
                    </span>
                  </td>
                  <td className="p-2 text-right">
                    {x.status === 'payable' && (
                      <button type="button" className="mr-3 text-xs font-medium text-emerald-700 hover:underline"
                        onClick={() => { setSettleFor(settleFor === x.id ? null : x.id); setSettleAccount(''); }}>
                        Pay
                      </button>
                    )}
                    {x.status !== 'cancelled' && (
                      <button type="button" className="text-xs font-medium text-rose-700 hover:underline"
                        onClick={() => cancel(x.id)}>Cancel</button>
                    )}
                  </td>
                </tr>
              ))}
              {page.items.length === 0 && (
                <tr><td colSpan={7} className="p-4 text-center text-slate-400">No expenses recorded yet.</td></tr>
              )}
            </tbody>
          </table>

          {settleFor && (
            <div className="mt-3 flex items-center gap-2 rounded-xl bg-amber-50 p-3">
              <span className="text-sm">Pay from:</span>
              <select className="input w-auto" value={settleAccount}
                onChange={(e) => setSettleAccount(e.target.value)}>
                <option value="">Choose account…</option>
                {cashAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
                ))}
              </select>
              <button type="button" className="btn-primary" disabled={!settleAccount}
                onClick={() => settle(settleFor)}>Confirm payment</button>
            </div>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}
