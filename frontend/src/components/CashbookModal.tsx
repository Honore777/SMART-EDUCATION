'use client';

import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, BookText } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/dates';
import { Modal, Avatar, Badge, Alert, Spinner, EmptyState } from '@/components/ui';

interface CashbookEntry {
  id: number;
  payment_date: string;
  amount: string;
  method: string;
  note?: string | null;
  reference?: string | null;
  received_by?: string | null;
}

interface LedgerLine {
  entry_date: string;
  kind: string;
  description: string;
  academic_year: string;
  term: string;
  fee_type?: string | null;
  debit: string;
  credit: string;
  running_balance: string;
  note?: string | null;
  reference?: string | null;
  received_by?: string | null;
  payment_id?: number | null;
}

interface CashbookFeeType {
  fee_structure_id: number;
  fee_type: string;
  classroom_name?: string | null;
  billed: string;
  paid: string;
  balance: string;
  is_complete: boolean;
  due_date?: string | null;
  payments: CashbookEntry[];
}

interface CashbookTerm {
  term: string;
  billed: string;
  paid: string;
  balance: string;
  fee_types: CashbookFeeType[];
}

interface CashbookYear {
  academic_year: string;
  billed: string;
  paid: string;
  balance: string;
  terms: CashbookTerm[];
}

interface Cashbook {
  student_id: number;
  student_name: string;
  photo_url?: string | null;
  admission_number?: string | null;
  classroom_name?: string | null;
  total_billed: string;
  total_paid: string;
  total_balance: string;
  position: string;
  years: CashbookYear[];
  ledger: LedgerLine[];
}

const money = (value: string | number) =>
  Number(value).toLocaleString(undefined, { maximumFractionDigits: 0 });

const fmtDate = formatDate;

/**
 * A student's full payment history: academic year → term → fee type → the
 * individual receipts. Collapsed by default so a long history stays readable.
 */
export function CashbookModal({
  studentId,
  onClose,
}: {
  studentId: number | null;
  onClose: () => void;
}) {
  const [data, setData] = useState<Cashbook | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'ledger' | 'breakdown'>('ledger');
  const [openYears, setOpenYears] = useState<Set<string>>(new Set());
  const [openFees, setOpenFees] = useState<Set<number>>(new Set());

  useEffect(() => {
    if (!studentId) {
      setData(null);
      return;
    }
    setLoading(true);
    setError('');
    api<Cashbook>(`/finance/cashbook/${studentId}`)
      .then((d) => {
        setData(d);
        // Open the most recent year so the useful part is visible at once.
        setOpenYears(new Set(d.years.slice(0, 1).map((y) => y.academic_year)));
        setOpenFees(new Set());
        setTab('ledger');
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [studentId]);

  const toggleYear = (year: string) =>
    setOpenYears((prev) => {
      const next = new Set(prev);
      next.has(year) ? next.delete(year) : next.add(year);
      return next;
    });

  const toggleFee = (id: number) =>
    setOpenFees((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  return (
    <Modal
      open={studentId !== null}
      onClose={onClose}
      title="Student cashbook"
      description="Payment history by academic year, term, and fee type."
      size="lg"
    >
      {loading && (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      )}

      {error && <Alert tone="danger">{error}</Alert>}

      {data && !loading && (
        <div className="space-y-5">
          {/* Who + the bottom line */}
          <div className="flex flex-wrap items-center gap-4 rounded-xl bg-ink-50 p-4">
            <Avatar name={data.student_name} src={data.photo_url} size="lg" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-ink-900">{data.student_name}</p>
              <p className="text-sm text-ink-500">
                {data.admission_number}
                {data.classroom_name ? ` · ${data.classroom_name}` : ''}
              </p>
            </div>
            <div className="flex gap-5 text-right">
              <div>
                <p className="text-2xs uppercase tracking-wide text-ink-500">Charged</p>
                <p className="font-semibold text-ink-900">{money(data.total_billed)}</p>
              </div>
              <div>
                <p className="text-2xs uppercase tracking-wide text-ink-500">Paid</p>
                <p className="font-semibold text-success-600">{money(data.total_paid)}</p>
              </div>
              <div>
                <p className="text-2xs uppercase tracking-wide text-ink-500">
                  {data.position === 'credit' ? 'Credit' : 'Balance'}
                </p>
                <p
                  className={
                    data.position === 'owing'
                      ? 'font-semibold text-danger-600'
                      : data.position === 'credit'
                        ? 'font-semibold text-info-600'
                        : 'font-semibold text-success-600'
                  }
                >
                  {money(Math.abs(Number(data.total_balance)))}
                </p>
              </div>
            </div>
          </div>

          {/* Bottom line in words, so nobody misreads the sign. */}
          {data.position === 'owing' && (
            <Alert tone="warning">
              <strong>{data.student_name.split(' ')[0]} owes {money(data.total_balance)}</strong>{' '}
              across all years, terms, and fee types.
            </Alert>
          )}
          {data.position === 'credit' && (
            <Alert tone="info">
              Overpaid — the school holds{' '}
              <strong>{money(Math.abs(Number(data.total_balance)))}</strong> in credit for this
              student. Apply it to the next fee or refund it.
            </Alert>
          )}
          {data.position === 'settled' && data.years.length > 0 && (
            <Alert tone="success">All fees are fully settled.</Alert>
          )}

          {/* Views */}
          <div className="flex gap-1 rounded-xl bg-ink-100 p-1">
            {([
              ['ledger', 'Running account'],
              ['breakdown', 'By term & fee type'],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setTab(value)}
                className={
                  tab === value
                    ? 'flex-1 rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-ink-900 shadow-sm'
                    : 'flex-1 rounded-lg px-3 py-1.5 text-sm font-medium text-ink-600 hover:text-ink-900'
                }
              >
                {label}
              </button>
            ))}
          </div>

          {tab === 'ledger' && data.ledger.length > 0 && (
            <div className="table-wrap">
              <table className="w-full text-sm">
                <thead className="bg-ink-50 text-left">
                  <tr className="text-2xs uppercase tracking-wide text-ink-500">
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Detail</th>
                    <th className="px-3 py-2 text-right">Charged</th>
                    <th className="px-3 py-2 text-right">Paid</th>
                    <th className="px-3 py-2 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {data.ledger.map((line, i) => (
                    <tr key={i} className="border-t border-ink-100">
                      <td className="whitespace-nowrap px-3 py-2 text-ink-600">
                        {fmtDate(line.entry_date)}
                      </td>
                      <td className="px-3 py-2">
                        <span className="block text-ink-800">{line.description}</span>
                        <span className="block text-2xs text-ink-500">
                          {line.term} · {line.academic_year}
                          {line.reference ? ` · ref ${line.reference}` : ''}
                          {line.received_by ? ` · by ${line.received_by}` : ''}
                        </span>
                        {line.note && (
                          <span className="block text-2xs italic text-ink-500">{line.note}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right text-ink-700">
                        {Number(line.debit) > 0 ? money(line.debit) : ''}
                      </td>
                      <td className="px-3 py-2 text-right text-success-600">
                        {Number(line.credit) > 0 ? money(line.credit) : ''}
                      </td>
                      <td
                        className={
                          Number(line.running_balance) > 0
                            ? 'px-3 py-2 text-right font-semibold text-danger-600'
                            : 'px-3 py-2 text-right font-semibold text-success-600'
                        }
                      >
                        {money(line.running_balance)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-ink-200 bg-ink-50">
                    <td className="px-3 py-2 font-semibold text-ink-900" colSpan={2}>
                      {data.position === 'credit' ? 'Credit held' : 'Closing balance'}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold text-ink-900">
                      {money(data.total_billed)}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold text-success-600">
                      {money(data.total_paid)}
                    </td>
                    <td
                      className={
                        data.position === 'owing'
                          ? 'px-3 py-2 text-right font-bold text-danger-600'
                          : 'px-3 py-2 text-right font-bold text-success-600'
                      }
                    >
                      {money(Math.abs(Number(data.total_balance)))}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {data.years.length === 0 && (
            <EmptyState
              icon={<BookText size={26} />}
              title="Nothing billed or paid yet"
              description="Once a fee is set for this student's class, it will appear here."
            />
          )}

          {tab === 'breakdown' && data.years.map((year) => {
            const open = openYears.has(year.academic_year);
            return (
              <div key={year.academic_year} className="rounded-xl border border-ink-200">
                <button
                  type="button"
                  onClick={() => toggleYear(year.academic_year)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ink-50"
                >
                  {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  <span className="flex-1 font-semibold text-ink-900">{year.academic_year}</span>
                  <span className="text-sm text-ink-500">
                    Paid <strong className="text-success-600">{money(year.paid)}</strong> of{' '}
                    {money(year.billed)}
                  </span>
                  {Number(year.balance) > 0 ? (
                    <Badge tone="danger">{money(year.balance)} due</Badge>
                  ) : (
                    <Badge tone="success">Cleared</Badge>
                  )}
                </button>

                {open && (
                  <div className="space-y-3 border-t border-ink-100 p-4">
                    {year.terms.map((term) => (
                      <div key={term.term}>
                        <div className="mb-2 flex items-center justify-between">
                          <p className="text-sm font-semibold text-ink-700">{term.term}</p>
                          <p className="text-2xs text-ink-500">
                            {money(term.paid)} / {money(term.billed)}
                          </p>
                        </div>

                        <div className="space-y-2">
                          {term.fee_types.map((fee) => {
                            const feeOpen = openFees.has(fee.fee_structure_id);
                            return (
                              <div
                                key={fee.fee_structure_id}
                                className="rounded-lg border border-ink-100 bg-white"
                              >
                                <button
                                  type="button"
                                  onClick={() => toggleFee(fee.fee_structure_id)}
                                  className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left hover:bg-ink-50"
                                >
                                  {feeOpen ? (
                                    <ChevronDown size={14} className="text-ink-400" />
                                  ) : (
                                    <ChevronRight size={14} className="text-ink-400" />
                                  )}
                                  <span className="flex-1 text-sm font-medium text-ink-800">
                                    {fee.fee_type}
                                    {fee.classroom_name && (
                                      <span className="ml-1.5 text-2xs font-normal text-ink-500">
                                        {fee.classroom_name}
                                      </span>
                                    )}
                                  </span>
                                  <span className="text-2xs text-ink-500">
                                    {fee.payments.length} receipt
                                    {fee.payments.length === 1 ? '' : 's'}
                                  </span>
                                  <span className="text-sm text-ink-600">
                                    {money(fee.paid)} / {money(fee.billed)}
                                  </span>
                                  {fee.is_complete ? (
                                    <Badge tone="success">Paid</Badge>
                                  ) : (
                                    <Badge tone="warning">{money(fee.balance)} due</Badge>
                                  )}
                                </button>

                                {feeOpen && (
                                  <div className="border-t border-ink-100 px-3 py-2">
                                    {fee.due_date && (
                                      <p className="mb-2 text-2xs text-ink-500">
                                        Due {fmtDate(fee.due_date)}
                                      </p>
                                    )}
                                    {fee.payments.length === 0 ? (
                                      <p className="py-1 text-sm text-ink-500">
                                        No payment recorded against this fee yet.
                                      </p>
                                    ) : (
                                      <table className="w-full text-sm">
                                        <thead>
                                          <tr className="text-left text-2xs uppercase tracking-wide text-ink-500">
                                            <th className="py-1">Date</th>
                                            <th className="py-1">Method</th>
                                            <th className="py-1">Reference</th>
                                            <th className="py-1">Received by</th>
                                            <th className="py-1 text-right">Amount</th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {fee.payments.map((p) => (
                                            <tr key={p.id} className="border-t border-ink-50">
                                              <td className="py-1.5 text-ink-700">
                                                {fmtDate(p.payment_date)}
                                              </td>
                                              <td className="py-1.5 capitalize text-ink-600">
                                                {p.method}
                                              </td>
                                              <td className="py-1.5 text-ink-600">
                                                {p.reference ?? '—'}
                                              </td>
                                              <td className="py-1.5 text-ink-600">
                                                {p.received_by ?? '—'}
                                                {p.note && (
                                                  <span className="block text-2xs italic text-ink-500">
                                                    {p.note}
                                                  </span>
                                                )}
                                              </td>
                                              <td className="py-1.5 text-right font-medium text-ink-900">
                                                {money(p.amount)}
                                              </td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
