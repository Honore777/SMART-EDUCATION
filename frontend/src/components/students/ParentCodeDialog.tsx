'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  KeyRound,
  Copy,
  Check,
  Printer,
  RefreshCw,
  Users,
  ShieldAlert,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Field';
import { Alert, Spinner } from '@/components/ui/Feedback';
import { Badge } from '@/components/ui/Badge';
import { useToast } from '@/components/ui/Toast';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import type { Guardian, ParentCode, Student } from '@/lib/types';

/**
 * Issue and manage the invitation code a guardian uses to self-register.
 *
 * The code authorises registration only; the parent chooses their own password.
 * A maximum of two guardians can ever be linked to one student.
 */
export function ParentCodeDialog({
  student,
  onClose,
}: {
  student: Student;
  onClose: () => void;
}) {
  const toast = useToast();
  const tenantId = useAuthStore((s) => s.user?.tenant_id);

  const [guardians, setGuardians] = useState<Guardian[]>([]);
  const [codes, setCodes] = useState<ParentCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [maxUses, setMaxUses] = useState('2');
  const [validDays, setValidDays] = useState('30');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const fullName = `${student.first_name} ${student.last_name}`;
  const activeCode = codes.find((code) => !code.revoked) ?? null;
  const slotsLeft = Math.max(0, 2 - guardians.length);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [guardianList, codeList] = await Promise.all([
        api<Guardian[]>(`/parents/students/${student.id}/guardians`),
        api<ParentCode[]>(`/parents/codes?student_id=${student.id}`),
      ]);
      setGuardians(guardianList);
      setCodes(codeList);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [student.id]);

  useEffect(() => {
    load();
  }, [load]);

  const generate = async () => {
    setGenerating(true);
    setError('');
    try {
      await api<ParentCode>('/parents/codes', {
        method: 'POST',
        body: JSON.stringify({
          student_id: student.id,
          max_uses: parseInt(maxUses, 10),
          valid_days: parseInt(validDays, 10),
        }),
      });
      toast.success('Code generated', 'Give the slip to the parent or guardian.');
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setGenerating(false);
    }
  };

  const revoke = async (codeId: number) => {
    try {
      await api(`/parents/codes/${codeId}`, { method: 'DELETE' });
      toast.success('Code cancelled');
      await load();
    } catch (err) {
      toast.error('Could not cancel the code', (err as Error).message);
    }
  };

  const copy = async () => {
    if (!activeCode) return;
    const text =
      `SmartEducation parent registration\n` +
      `Student: ${fullName} (${student.unique_key})\n` +
      `School ID: ${tenantId}\n` +
      `Code: ${activeCode.code}\n` +
      `Register at: ${window.location.origin}/en/parent-register`;

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Copy failed', 'Please write the code down manually.');
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Parent access code"
      description={`${fullName} · ${student.unique_key}`}
      size="lg"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      {loading ? (
        <div className="flex justify-center py-10">
          <Spinner size={26} />
        </div>
      ) : (
        <div className="space-y-6">
          {error && <Alert tone="danger">{error}</Alert>}

          {/* Registered guardians */}
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-ink-900">
                <Users size={16} className="text-ink-400" />
                Registered guardians
              </h3>
              <Badge tone={slotsLeft > 0 ? 'brand' : 'neutral'}>
                {guardians.length} of 2
              </Badge>
            </div>

            {guardians.length === 0 ? (
              <p className="rounded-xl bg-ink-50 p-3 text-sm text-ink-500">
                No guardian has registered for this student yet.
              </p>
            ) : (
              <ul className="space-y-2">
                {guardians.map((guardian) => (
                  <li
                    key={guardian.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-ink-200 p-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink-900">
                        {guardian.full_name}
                      </p>
                      <p className="truncate text-xs text-ink-500">
                        {guardian.phone || guardian.email || 'No contact recorded'}
                      </p>
                    </div>
                    <Badge tone="neutral" className="capitalize">
                      {guardian.relation_type}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Active code */}
          {activeCode ? (
            <section className="rounded-2xl border border-brand-200 bg-brand-50/60 p-5 text-center">
              <p className="text-xs font-medium uppercase tracking-wider text-brand-700">
                Registration code
              </p>
              <p className="my-3 font-mono text-4xl font-bold tracking-[0.35em] text-ink-900">
                {activeCode.code}
              </p>
              <p className="text-xs text-ink-500">
                School ID <strong className="text-ink-800">{tenantId}</strong> ·{' '}
                {activeCode.max_uses - activeCode.used_count} use(s) left · expires{' '}
                {new Date(activeCode.expires_at).toLocaleDateString()}
              </p>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={copy}
                  icon={copied ? <Check size={15} /> : <Copy size={15} />}
                >
                  {copied ? 'Copied' : 'Copy details'}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => window.print()}
                  icon={<Printer size={15} />}
                >
                  Print slip
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => revoke(activeCode.id)}
                  className="text-danger-600 hover:bg-danger-50"
                >
                  Cancel code
                </Button>
              </div>
            </section>
          ) : slotsLeft === 0 ? (
            <Alert tone="success" title="All guardian places are filled">
              This student already has two registered guardians, so no further codes are
              needed.
            </Alert>
          ) : (
            <section className="space-y-4 rounded-2xl border border-ink-200 p-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-ink-900">
                <KeyRound size={16} className="text-ink-400" />
                Generate a new code
              </h3>

              <div className="grid gap-4 sm:grid-cols-2">
                <Select
                  label="Guardians allowed"
                  value={maxUses}
                  onChange={(e) => setMaxUses(e.target.value)}
                >
                  <option value="1">1 guardian</option>
                  <option value="2" disabled={slotsLeft < 2}>
                    2 guardians (mother and father)
                  </option>
                </Select>
                <Select
                  label="Valid for"
                  value={validDays}
                  onChange={(e) => setValidDays(e.target.value)}
                >
                  <option value="7">7 days</option>
                  <option value="14">14 days</option>
                  <option value="30">30 days</option>
                  <option value="90">1 term (90 days)</option>
                </Select>
              </div>

              <Button
                onClick={generate}
                loading={generating}
                icon={<RefreshCw size={16} />}
                fullWidth
              >
                Generate code
              </Button>
            </section>
          )}

          <Alert tone="warning" title="Treat the slip like a key">
            <span className="flex items-start gap-1.5">
              <ShieldAlert size={14} className="mt-0.5 shrink-0" />
              Anyone holding this code can register as this child&rsquo;s guardian. Hand
              it to the family directly, and cancel it if the slip is lost.
            </span>
          </Alert>
        </div>
      )}
    </Modal>
  );
}
