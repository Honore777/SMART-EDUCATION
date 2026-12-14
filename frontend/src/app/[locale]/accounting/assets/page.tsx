'use client';

import { useEffect, useState } from 'react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { AccountingNav, fmt } from '@/components/accounting/AccountingNav';
import { api } from '@/lib/api';

const STATUS_BADGE: Record<string, string> = {
  active: 'bg-emerald-100 text-emerald-700',
  fully_depreciated: 'bg-slate-200 text-slate-600',
  disposed: 'bg-rose-100 text-rose-700',
};

export default function AssetsPage() {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [assets, setAssets] = useState<any[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [depDate, setDepDate] = useState('');
  const [disposeFor, setDisposeFor] = useState<number | null>(null);
  const [dispose, setDispose] = useState({ disposal_date: '', proceeds: '', proceeds_account_id: '' });
  const [form, setForm] = useState({
    name: '', asset_code: '', purchase_date: '', purchase_cost: '',
    salvage_value: '0', useful_life_months: '60',
    depreciation_method: 'straight_line', depreciation_rate: '', funding: 'cash',
    location: '', supplier: '', serial_number: '', note: '',
  });
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const assetAccounts = accounts.filter((a) => a.type === 'asset'
    && ['fixed_assets'].includes(a.system_key));
  const cashAccounts = accounts.filter((a) => a.type === 'asset'
    && ['cash', 'bank', 'mobile_money'].includes(a.system_key));
  const cashId = (key: string) => accounts.find((a) => a.system_key === key)?.id ?? null;

  const load = async () => {
    try {
      setAssets(await api('/accounting/assets'));
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    api('/accounting/accounts').then(setAccounts).catch(() => undefined);
    load();
  }, []);

  const createAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setSuccess('');
    try {
      await api('/accounting/assets', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name.trim(),
          asset_code: form.asset_code.trim() || undefined,
          purchase_date: form.purchase_date,
          purchase_cost: parseFloat(form.purchase_cost),
          salvage_value: parseFloat(form.salvage_value) || 0,
          useful_life_months: parseInt(form.useful_life_months, 10),
          depreciation_method: form.depreciation_method,
          depreciation_rate: form.depreciation_rate ? parseFloat(form.depreciation_rate) : undefined,
          funding_account_id: form.funding === 'credit' ? undefined : cashId(form.funding),
          location: form.location.trim() || undefined,
          supplier: form.supplier.trim() || undefined,
          serial_number: form.serial_number.trim() || undefined,
          note: form.note.trim() || undefined,
        }),
      });
      setSuccess('Asset registered — purchase posted to the ledger');
      setShowForm(false);
      setForm({ ...form, name: '', asset_code: '', purchase_cost: '', supplier: '', serial_number: '', note: '' });
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const runDepreciation = async () => {
    setError(''); setSuccess('');
    if (!depDate) { setError('Pick the month-end to depreciate through.'); return; }
    try {
      const r = await api('/accounting/assets/depreciate-all', {
        method: 'POST', body: JSON.stringify({ through_date: depDate }),
      });
      setSuccess(`Depreciation posted for ${r.assets_processed} asset(s) — total ${fmt(r.total_depreciation)}`);
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const doDispose = async (id: number) => {
    setError(''); setSuccess('');
    try {
      await api(`/accounting/assets/${id}/dispose`, {
        method: 'POST',
        body: JSON.stringify({
          disposal_date: dispose.disposal_date || new Date().toISOString().slice(0, 10),
          proceeds: parseFloat(dispose.proceeds) || 0,
          proceeds_account_id: dispose.proceeds_account_id
            ? parseInt(dispose.proceeds_account_id, 10) : undefined,
        }),
      });
      setSuccess('Asset disposed — gain/loss posted');
      setDisposeFor(null);
      setDispose({ disposal_date: '', proceeds: '', proceeds_account_id: '' });
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <DashboardLayout>
      <AccountingNav />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Fixed Assets</h1>
          <p className="text-sm text-slate-500">
            The asset register — depreciation posts automatically into the books.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input type="date" className="input w-auto" value={depDate}
            onChange={(e) => setDepDate(e.target.value)} title="Depreciate through month-end" />
          <button onClick={runDepreciation} className="btn-secondary">Run depreciation</button>
          <button onClick={() => setShowForm((s) => !s)} className="btn-primary">
            {showForm ? 'Close' : 'Register asset'}
          </button>
        </div>
      </div>

      {error && <p className="mb-4 text-sm text-danger">{error}</p>}
      {success && <p className="mb-4 text-sm text-success">{success}</p>}

      {showForm && (
        <form onSubmit={createAsset} className="card mb-6 space-y-4">
          <h2 className="font-semibold">Register a fixed asset</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <input className="input" placeholder="Name — e.g. School bus" value={form.name} required
              onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <input className="input" placeholder="Asset code (blank = auto)" value={form.asset_code}
              onChange={(e) => setForm({ ...form, asset_code: e.target.value })} />
            <input type="date" className="input" value={form.purchase_date} required
              onChange={(e) => setForm({ ...form, purchase_date: e.target.value })} title="Purchase date" />
            <input type="number" min="0.01" step="0.01" className="input" placeholder="Purchase cost"
              value={form.purchase_cost} required
              onChange={(e) => setForm({ ...form, purchase_cost: e.target.value })} />
            <input type="number" min="0" step="0.01" className="input" placeholder="Salvage value"
              value={form.salvage_value}
              onChange={(e) => setForm({ ...form, salvage_value: e.target.value })} />
            <input type="number" min="1" className="input" placeholder="Useful life (months)"
              value={form.useful_life_months} required
              onChange={(e) => setForm({ ...form, useful_life_months: e.target.value })} />
            <select className="input" value={form.depreciation_method}
              onChange={(e) => setForm({ ...form, depreciation_method: e.target.value })}>
              <option value="straight_line">Straight line</option>
              <option value="reducing_balance">Reducing balance</option>
            </select>
            {form.depreciation_method === 'reducing_balance' && (
              <input type="number" min="0.01" max="100" step="0.01" className="input"
                placeholder="Annual rate % — e.g. 40 (blank = auto)"
                value={form.depreciation_rate}
                onChange={(e) => setForm({ ...form, depreciation_rate: e.target.value })} />
            )}
            <select className="input" value={form.funding}
              onChange={(e) => setForm({ ...form, funding: e.target.value })}>
              <option value="cash">Paid from Cash</option>
              <option value="bank">Paid from Bank</option>
              <option value="mobile_money">Paid from Mobile Money</option>
              <option value="credit">Bought on credit (Accounts Payable)</option>
            </select>
            <input className="input" placeholder="Location (optional)" value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value })} />
            <input className="input" placeholder="Supplier (optional)" value={form.supplier}
              onChange={(e) => setForm({ ...form, supplier: e.target.value })} />
            <input className="input" placeholder="Serial number (optional)" value={form.serial_number}
              onChange={(e) => setForm({ ...form, serial_number: e.target.value })} />
            <input className="input" placeholder="Note (optional)" value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </div>
          <button type="submit" className="btn-primary">Register & post purchase</button>
        </form>
      )}

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-100 text-left">
            <tr>
              <th className="p-2">Code</th><th className="p-2">Asset</th><th className="p-2">Purchased</th>
              <th className="p-2 text-right">Cost</th><th className="p-2 text-right">Acc. Dep.</th>
              <th className="p-2 text-right">Book Value</th><th className="p-2 text-right">Monthly</th>
              <th className="p-2">Status</th><th className="p-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {assets.map((a) => (
              <tr key={a.id} className="border-b last:border-0">
                <td className="p-2 font-mono text-xs">{a.asset_code}</td>
                <td className="p-2">
                  {a.name}
                  {a.location && <span className="ml-1 text-xs text-slate-400">({a.location})</span>}
                </td>
                <td className="p-2 whitespace-nowrap">{a.purchase_date}</td>
                <td className="p-2 text-right">{fmt(a.purchase_cost)}</td>
                <td className="p-2 text-right">{fmt(a.accumulated_depreciation)}</td>
                <td className="p-2 text-right font-medium">{fmt(a.book_value)}</td>
                <td className="p-2 text-right text-xs text-slate-500">
                  {fmt(a.monthly_depreciation)}/mo
                  {a.depreciation_method === 'reducing_balance' && a.depreciation_rate && (
                    <span className="block">@{a.depreciation_rate}%/yr</span>
                  )}
                </td>
                <td className="p-2">
                  <span className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[a.status]}`}>
                    {a.status.replace(/_/g, ' ')}
                  </span>
                </td>
                <td className="p-2 text-right">
                  {a.status !== 'disposed' && (
                    <button type="button" className="text-xs font-medium text-rose-700 hover:underline"
                      onClick={() => setDisposeFor(disposeFor === a.id ? null : a.id)}>
                      Dispose
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {assets.length === 0 && (
              <tr><td colSpan={9} className="p-4 text-center text-slate-400">
                No fixed assets registered yet.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {disposeFor && (
        <div className="card mt-4 flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium">Dispose asset —</span>
          <input type="date" className="input w-auto" value={dispose.disposal_date}
            onChange={(e) => setDispose({ ...dispose, disposal_date: e.target.value })} />
          <input type="number" min="0" step="0.01" className="input w-40" placeholder="Proceeds (0 if written off)"
            value={dispose.proceeds}
            onChange={(e) => setDispose({ ...dispose, proceeds: e.target.value })} />
          <select className="input w-auto" value={dispose.proceeds_account_id}
            onChange={(e) => setDispose({ ...dispose, proceeds_account_id: e.target.value })}>
            <option value="">Proceeds account…</option>
            {cashAccounts.map((a) => (
              <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
            ))}
          </select>
          <button className="btn-primary" onClick={() => doDispose(disposeFor)}>Confirm disposal</button>
        </div>
      )}
    </DashboardLayout>
  );
}
