'use client';

import { Fragment, useEffect, useState } from 'react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { AccountingNav, fmt } from '@/components/accounting/AccountingNav';
import { api } from '@/lib/api';

const STATUS_BADGE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-600',
  posted: 'bg-emerald-100 text-emerald-700',
  void: 'bg-rose-100 text-rose-700',
};

interface LineRow {
  account_id: string;
  debit: string;
  credit: string;
  description: string;
}

const emptyLine = (): LineRow => ({ account_id: '', debit: '', credit: '', description: '' });

export default function JournalsPage() {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [page, setPage] = useState<any>({ items: [], total: 0, page: 1, total_pages: 1 });
  const [pageNum, setPageNum] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [expanded, setExpanded] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [entryDate, setEntryDate] = useState('');
  const [memo, setMemo] = useState('');
  const [lines, setLines] = useState<LineRow[]>([emptyLine(), emptyLine()]);
  const [saveAsDraft, setSaveAsDraft] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const load = async () => {
    try {
      const qs = new URLSearchParams({ page: String(pageNum), page_size: '25' });
      if (statusFilter) qs.set('status', statusFilter);
      setPage(await api(`/accounting/journals?${qs}`));
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    api('/accounting/accounts').then(setAccounts).catch(() => undefined);
  }, []);
  useEffect(() => { load(); }, [pageNum, statusFilter]);

  const setLine = (i: number, patch: Partial<LineRow>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const totalDr = lines.reduce((s, l) => s + (parseFloat(l.debit) || 0), 0);
  const totalCr = lines.reduce((s, l) => s + (parseFloat(l.credit) || 0), 0);
  const balanced = totalDr === totalCr && totalDr > 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setSuccess('');
    if (!balanced) {
      setError(`Entry must balance — debits ${fmt(totalDr)} vs credits ${fmt(totalCr)}`);
      return;
    }
    try {
      await api('/accounting/journals', {
        method: 'POST',
        body: JSON.stringify({
          entry_date: entryDate || undefined,
          memo: memo.trim() || undefined,
          post: !saveAsDraft,
          lines: lines
            .filter((l) => l.account_id && (parseFloat(l.debit) || parseFloat(l.credit)))
            .map((l) => ({
              account_id: parseInt(l.account_id, 10),
              debit: parseFloat(l.debit) || 0,
              credit: parseFloat(l.credit) || 0,
              description: l.description.trim() || undefined,
            })),
        }),
      });
      setSuccess(saveAsDraft ? 'Draft saved' : 'Entry posted');
      setLines([emptyLine(), emptyLine()]);
      setMemo(''); setEntryDate(''); setShowForm(false);
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const act = async (id: number, action: string) => {
    setError(''); setSuccess('');
    try {
      await api(`/accounting/journals/${id}/${action}`, { method: 'POST' });
      setSuccess(`Entry ${action === 'post' ? 'posted' : action === 'reverse' ? 'reversed' : 'voided'}`);
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <DashboardLayout>
      <AccountingNav />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Journal Entries</h1>
        <div className="flex items-center gap-2">
          <select className="input w-auto" value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPageNum(1); }}>
            <option value="">All statuses</option>
            <option value="posted">Posted</option>
            <option value="draft">Draft</option>
            <option value="void">Void</option>
          </select>
          <button onClick={() => setShowForm((s) => !s)} className="btn-primary">
            {showForm ? 'Close' : 'New entry'}
          </button>
        </div>
      </div>

      {error && <p className="mb-4 text-sm text-danger">{error}</p>}
      {success && <p className="mb-4 text-sm text-success">{success}</p>}

      {showForm && (
        <form onSubmit={submit} className="card mb-6 space-y-4">
          <h2 className="font-semibold">Manual journal entry</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <input type="date" className="input" value={entryDate}
              onChange={(e) => setEntryDate(e.target.value)} title="Entry date" />
            <input className="input" placeholder="Memo — e.g. Accrue December salaries"
              value={memo} onChange={(e) => setMemo(e.target.value)} />
          </div>

          <div className="space-y-2">
            <div className="grid grid-cols-[1fr_120px_120px_1fr_32px] gap-2 text-xs font-medium text-slate-500">
              <span>Account</span><span>Debit</span><span>Credit</span><span>Description</span><span />
            </div>
            {lines.map((l, i) => (
              <div key={i} className="grid grid-cols-[1fr_120px_120px_1fr_32px] gap-2">
                <select className="input" value={l.account_id}
                  onChange={(e) => setLine(i, { account_id: e.target.value })} required>
                  <option value="">Account…</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
                  ))}
                </select>
                <input type="number" min="0" step="0.01" className="input" placeholder="0"
                  value={l.debit} onChange={(e) => setLine(i, { debit: e.target.value, credit: '' })} />
                <input type="number" min="0" step="0.01" className="input" placeholder="0"
                  value={l.credit} onChange={(e) => setLine(i, { credit: e.target.value, debit: '' })} />
                <input className="input" placeholder="Optional" value={l.description}
                  onChange={(e) => setLine(i, { description: e.target.value })} />
                <button type="button" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                  className="text-slate-400 hover:text-rose-600" disabled={lines.length <= 2}>×</button>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button type="button" onClick={() => setLines((ls) => [...ls, emptyLine()])}
              className="btn-secondary">+ Add line</button>
            <p className={`text-sm font-medium ${balanced ? 'text-emerald-700' : 'text-rose-700'}`}>
              Dr {fmt(totalDr)} — Cr {fmt(totalCr)} {balanced ? '✓' : '(must balance)'}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="checkbox" checked={saveAsDraft}
                onChange={(e) => setSaveAsDraft(e.target.checked)} />
              Save as draft for review
            </label>
            <button type="submit" className="btn-primary" disabled={!balanced}>
              {saveAsDraft ? 'Save draft' : 'Post entry'}
            </button>
          </div>
        </form>
      )}

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-100 text-left">
            <tr>
              <th className="p-2">No.</th><th className="p-2">Date</th><th className="p-2">Memo</th>
              <th className="p-2">Source</th><th className="p-2 text-right">Amount</th>
              <th className="p-2">Status</th><th className="p-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {page.items.map((e: any) => (
              <Fragment key={e.id}>
                <tr className="border-b">
                  <td className="p-2 font-mono text-xs">{e.entry_number}</td>
                  <td className="p-2">{e.entry_date}</td>
                  <td className="p-2 max-w-xs truncate" title={e.memo}>{e.memo}</td>
                  <td className="p-2 text-xs text-slate-500">
                    {e.source_type}{e.reversal_of_id ? ' (reversal)' : ''}
                  </td>
                  <td className="p-2 text-right font-medium">{fmt(e.total_debit)}</td>
                  <td className="p-2">
                    <span className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[e.status]}`}>
                      {e.status}
                    </span>
                  </td>
                  <td className="p-2 text-right">
                    <button type="button" onClick={() => setExpanded(expanded === e.id ? null : e.id)}
                      className="mr-3 text-xs font-medium text-primary-700 hover:underline">
                      {expanded === e.id ? 'Hide' : 'Lines'}
                    </button>
                    {e.status === 'draft' && (
                      <>
                        <button type="button" onClick={() => act(e.id, 'post')}
                          className="mr-3 text-xs font-medium text-emerald-700 hover:underline">Post</button>
                        <button type="button" onClick={() => act(e.id, 'void')}
                          className="text-xs font-medium text-rose-700 hover:underline">Void</button>
                      </>
                    )}
                    {e.status === 'posted' && e.source_type === 'manual' && (
                      <button type="button" onClick={() => act(e.id, 'reverse')}
                        className="text-xs font-medium text-rose-700 hover:underline">Reverse</button>
                    )}
                  </td>
                </tr>
                {expanded === e.id && (
                  <tr className="border-b bg-slate-50">
                    <td colSpan={7} className="p-3">
                      <table className="w-full text-xs">
                        <tbody>
                          {e.lines.map((l: any) => (
                            <tr key={l.id}>
                              <td className="py-1 pr-2 font-mono">{l.account_code}</td>
                              <td className="py-1">{l.account_name}{l.description ? ` — ${l.description}` : ''}</td>
                              <td className="py-1 text-right w-24">{Number(l.debit) ? fmt(l.debit) : ''}</td>
                              <td className="py-1 text-right w-24">{Number(l.credit) ? fmt(l.credit) : ''}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {page.items.length === 0 && (
              <tr><td colSpan={7} className="p-4 text-center text-slate-400">
                No journal entries yet — fee assessments, payments and expenses post here automatically.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {page.total_pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm">
          <button className="btn-secondary" disabled={!page.has_prev}
            onClick={() => setPageNum((p) => p - 1)}>Previous</button>
          <span className="text-slate-500">Page {page.page} of {page.total_pages}</span>
          <button className="btn-secondary" disabled={!page.has_next}
            onClick={() => setPageNum((p) => p + 1)}>Next</button>
        </div>
      )}
    </DashboardLayout>
  );
}
