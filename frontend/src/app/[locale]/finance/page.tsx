'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Receipt, FileSpreadsheet } from 'lucide-react';
import { Link } from '@/i18n/routing';
import { DashboardLayout } from '@/components/DashboardLayout';
import { StudentSearch } from '@/components/StudentSearch';
import { CashbookModal } from '@/components/CashbookModal';
import { BalanceImporter } from '@/components/finance/BalanceImporter';
import { api, downloadFile } from '@/lib/api';
import type { StudentSuggestion } from '@/lib/types';

export default function FinancePage() {
  const t = useTranslations('finance');
  const ti = useTranslations('imports.balances');
  const [classrooms, setClassrooms] = useState<any[]>([]);
  const [fees, setFees] = useState<any[]>([]);
  const [balances, setBalances] = useState<any[]>([]);

  const [feeForm, setFeeForm] = useState({
    classroom_ids: [] as number[],
    description: '',
    term: 'Term 1',
    academic_year: '',
    amount: '',
    due_date: '',
  });

  const [payment, setPayment] = useState({
    fee_structure_id: '',
    student_id: '',
    amount: '',
    method: 'cash',
    payment_date: '',
    reference: '',
    note: '',
  });
  const [payStudent, setPayStudent] = useState<StudentSuggestion | null>(null);

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [cashbookFor, setCashbookFor] = useState<number | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => {
    api('/academic/classrooms').then(setClassrooms).catch((e: Error) => setError(e.message));
    api('/finance/fees').then(setFees).catch(() => setFees([]));
    api('/academic/years/active')
      .then((y: any) => {
        setFeeForm((f) => ({ ...f, academic_year: f.academic_year || y.academic_year }));
      })
      .catch(() => undefined);
  }, []);

  const className = (id: number) => classrooms.find((c) => c.id === id)?.name ?? `Class ${id}`;
  const feeLabel = (f: any) =>
    `${f.description || 'Fee'} · ${className(f.classroom_id)} · ${f.term} · ${f.academic_year}`;

  const toggleClass = (id: number) => {
    setFeeForm((f) => ({
      ...f,
      classroom_ids: f.classroom_ids.includes(id)
        ? f.classroom_ids.filter((c) => c !== id)
        : [...f.classroom_ids, id],
    }));
  };

  const loadFees = async () => {
    try {
      setFees((await api('/finance/fees')) || []);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const loadBalances = async (feeId: string) => {
    try {
      setBalances((await api(`/finance/balances?fee_structure_id=${feeId}`)) || []);
    } catch (err: any) {
      setBalances([]);
      setError(err.message);
    }
  };

  const createFee = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (feeForm.classroom_ids.length === 0) {
      setError('Select at least one class this fee applies to.');
      return;
    }
    try {
      const created = await api('/finance/fees', {
        method: 'POST',
        body: JSON.stringify({
          classroom_ids: feeForm.classroom_ids,
          term: feeForm.term,
          academic_year: feeForm.academic_year,
          amount: parseFloat(feeForm.amount),
          description: feeForm.description.trim() || undefined,
          due_date: feeForm.due_date || undefined,
        }),
      });
      setSuccess(
        `Fee saved for ${Array.isArray(created) ? created.length : 1} class(es)`
      );
      setFeeForm((f) => ({ ...f, classroom_ids: [], description: '', amount: '', due_date: '' }));
      loadFees();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const recordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (!payStudent) {
      setError('Please select the student this payment is for.');
      return;
    }
    try {
      await api('/finance/payments', {
        method: 'POST',
        body: JSON.stringify({
          fee_structure_id: parseInt(payment.fee_structure_id, 10),
          student_id: parseInt(payment.student_id, 10),
          amount: parseFloat(payment.amount),
          method: payment.method,
          payment_date: payment.payment_date || undefined,
          reference: payment.reference.trim() || undefined,
          note: payment.note.trim() || undefined,
        }),
      });
      setSuccess('Payment recorded');
      setPayStudent(null);
      setPayment({ ...payment, student_id: '', amount: '', reference: '', note: '' });
      loadBalances(payment.fee_structure_id);
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <DashboardLayout>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{t('title')}</h1>
        <div className="flex items-center gap-2">
          <button onClick={() => setImportOpen(true)} className="btn-secondary inline-flex items-center gap-2">
            <FileSpreadsheet size={16} />
            {ti('import_button')}
          </button>
          <Link href="/finance/payments" className="btn-secondary inline-flex items-center gap-2">
            <Receipt size={16} />
            Payment register
          </Link>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6 mb-6">
        <form onSubmit={createFee} className="card space-y-4">
          <h2 className="font-semibold">{t('fee_amount')}</h2>
          {error && <p className="text-danger text-sm">{error}</p>}
          {success && <p className="text-success text-sm">{success}</p>}

          <input
            className="input"
            value={feeForm.description}
            onChange={(e) => setFeeForm({ ...feeForm, description: e.target.value })}
            placeholder="Fee type — e.g. Tuition, Transport, Lunch"
            required
          />

          <div>
            <p className="mb-1.5 text-sm font-medium text-slate-700">Applies to classes</p>
            <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">
              {classrooms.map((c) => (
                <label
                  key={c.id}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    className="checkbox"
                    checked={feeForm.classroom_ids.includes(c.id)}
                    onChange={() => toggleClass(c.id)}
                  />
                  {c.name}
                </label>
              ))}
              {classrooms.length === 0 && (
                <p className="px-2 py-1.5 text-xs text-slate-400">
                  No classes yet — create them on the Classes page first.
                </p>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              The same fee type can cover several classes; each class keeps its own balances.
            </p>
          </div>

          <input className="input" value={feeForm.term} onChange={(e) => setFeeForm({ ...feeForm, term: e.target.value })} placeholder="Term" />
          <input className="input" value={feeForm.academic_year} onChange={(e) => setFeeForm({ ...feeForm, academic_year: e.target.value })} placeholder="Year" />
          <input type="number" className="input" value={feeForm.amount} onChange={(e) => setFeeForm({ ...feeForm, amount: e.target.value })} placeholder="Amount" required />
          <input type="date" className="input" value={feeForm.due_date} onChange={(e) => setFeeForm({ ...feeForm, due_date: e.target.value })} />
          <button type="submit" className="btn-primary">Save Fee</button>
        </form>

        <form onSubmit={recordPayment} className="card space-y-4">
          <h2 className="font-semibold">{t('record_payment')}</h2>
          <select className="input" value={payment.fee_structure_id} onChange={(e) => { setPayment({ ...payment, fee_structure_id: e.target.value }); loadBalances(e.target.value); }} required>
            <option value="">Fee (type · class · term · year)</option>
            {fees.map((f) => (<option key={f.id} value={f.id}>{feeLabel(f)}</option>))}
          </select>
          <StudentSearch
            value={payStudent}
            onSelect={(s) => {
              setPayStudent(s);
              setPayment((p) => ({ ...p, student_id: s ? String(s.id) : '' }));
            }}
            label="Student"
            hint="Search the official record — photo, class, and year confirm the right child."
            required
          />
          <input type="number" className="input" value={payment.amount} onChange={(e) => setPayment({ ...payment, amount: e.target.value })} placeholder="Amount" required />
          <input
            type="date"
            className="input"
            value={payment.payment_date}
            onChange={(e) => setPayment({ ...payment, payment_date: e.target.value })}
            title="Payment date — set a past date to record a historical payment"
          />
          <p className="text-xs text-slate-500">Leave the date empty for today; pick a past date for payments already received in an earlier term/year.</p>
          <select className="input" value={payment.method} onChange={(e) => setPayment({ ...payment, method: e.target.value })}>
            <option value="cash">Cash</option>
            <option value="bank">Bank</option>
            <option value="mobile">Mobile Money</option>
          </select>
          <input
            className="input"
            value={payment.reference}
            onChange={(e) => setPayment({ ...payment, reference: e.target.value })}
            placeholder="Receipt / transaction reference (optional)"
          />
          <textarea
            className="input"
            rows={2}
            value={payment.note}
            onChange={(e) => setPayment({ ...payment, note: e.target.value })}
            placeholder="Note — e.g. paid by uncle, balance promised before end of term"
          />
          <p className="text-xs text-slate-500">Reference and note appear on the cashbook and in the Excel export.</p>
          <button type="submit" className="btn-primary">Record Payment</button>
        </form>
      </div>

      <div className="card">
        <div className="flex justify-between items-center mb-4">
          <h2 className="font-semibold">Balances</h2>
          {payment.fee_structure_id && (
            <button
              onClick={() =>
                downloadFile(`/reports/finance/excel?fee_structure_id=${payment.fee_structure_id}`, 'finance.xlsx')
                  .catch((err: Error) => setError(err.message))
              }
              className="btn-secondary"
            >
              {t('export')}
            </button>
          )}
        </div>
        <table className="w-full text-sm">
          <thead className="bg-slate-100 text-left">
            <tr><th className="p-2">Student</th><th className="p-2">{t('fee_amount')}</th><th className="p-2">{t('paid')}</th><th className="p-2">{t('balance')}</th><th className="p-2">{t('completed')}</th><th className="p-2 text-right">Cashbook</th></tr>
          </thead>
          <tbody>
            {balances.map((b) => (
              <tr key={b.student_id} className="border-b">
                <td className="p-2">{b.student_name}</td>
                <td className="p-2">{b.fee_amount}</td>
                <td className="p-2">{b.total_paid}</td>
                <td className="p-2">{b.balance}</td>
                <td className="p-2">{b.is_complete ? 'Yes' : 'No'}</td>
                <td className="p-2 text-right">
                  <button
                    type="button"
                    onClick={() => setCashbookFor(b.student_id)}
                    className="text-sm font-medium text-primary-700 hover:underline"
                  >
                    View
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <CashbookModal studentId={cashbookFor} onClose={() => setCashbookFor(null)} />
      <BalanceImporter
        open={importOpen}
        classrooms={classrooms}
        onClose={() => setImportOpen(false)}
        onDone={() => { if (payment.fee_structure_id) loadBalances(payment.fee_structure_id); }}
      />
    </DashboardLayout>
  );
}
