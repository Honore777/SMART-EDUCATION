'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  GraduationCap,
  KeyRound,
  ShieldCheck,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
} from 'lucide-react';
import { Link } from '@/i18n/routing';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { publicImage } from '@/lib/images';
import { ImageWithFallback } from '@/components/ImageWithFallback';
import { LocaleSwitcher } from '@/components/LocaleSwitcher';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Field';
import { Alert } from '@/components/ui/Feedback';
import { Avatar } from '@/components/ui/Avatar';

interface CodePreview {
  valid: boolean;
  student_name?: string | null;
  classroom_name?: string | null;
  academic_year?: string | null;
  school_name?: string | null;
  remaining_uses: number;
  message?: string | null;
}

/**
 * Parent / guardian self-registration.
 *
 * Step 1 verifies the invitation code issued by the head of class and shows
 * which child it belongs to. Step 2 collects the guardian's own details and
 * their chosen password. The code is never used as the password.
 */
export default function ParentRegisterPage() {
  const router = useRouter();
  const setUser = useAuthStore((s) => s.setUser);

  const [step, setStep] = useState<1 | 2>(1);
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<CodePreview | null>(null);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [relation, setRelation] = useState('guardian');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const verify = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError('');

    try {
      const result = await api<CodePreview>('/parents/verify-code', {
        method: 'POST',
        body: JSON.stringify({ code: code.trim().toUpperCase() }),
      });

      if (!result.valid) {
        setError(result.message || 'That code could not be used.');
        return;
      }

      setPreview(result);
      setStep(2);
    } catch (err) {
      setError((err as Error).message || 'We could not check that code. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const register = async (event: React.FormEvent) => {
    event.preventDefault();

    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const data = await api('/parents/register', {
        method: 'POST',
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          full_name: fullName.trim(),
          phone: phone.trim(),
          email: email.trim() || null,
          relation_type: relation,
          password,
        }),
      });

      setUser({
        sub: String(data.user_id),
        role: data.role,
        tenant_id: data.tenant_id,
      });
      router.push('/my-children');
    } catch (err) {
      setError((err as Error).message || 'We could not create your account.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen">
      {/* Visual panel */}
      <div className="relative hidden lg:block lg:w-1/2">
        <ImageWithFallback
          src={publicImage('illustration of how system connects parties of organization.jfif')}
          alt=""
          className="absolute inset-0 h-full w-full"
          priority
        />
        <div className="absolute inset-0 bg-gradient-to-t from-ink-950/90 via-ink-950/60 to-brand-900/50" />
        <div className="absolute inset-0 flex flex-col justify-end p-12">
          <div className="max-w-md text-white">
            <div className="mb-6 flex items-center gap-3">
              <span className="rounded-xl bg-white/10 p-3 backdrop-blur">
                <GraduationCap size={30} />
              </span>
              <span className="text-2xl font-bold">SmartEducation</span>
            </div>
            <h2 className="text-3xl font-bold leading-tight">
              Stay close to your child&rsquo;s progress
            </h2>
            <p className="mt-3 text-ink-200">
              Once registered you will receive attendance, discipline, and fee updates
              the moment the school records them.
            </p>
          </div>
        </div>
      </div>

      {/* Form panel */}
      <div className="flex w-full flex-col bg-white lg:w-1/2">
        <div className="flex items-center justify-between p-6">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-500 transition hover:text-ink-900"
          >
            <ArrowLeft size={15} />
            Back to sign in
          </Link>
          <LocaleSwitcher />
        </div>

        <div className="flex flex-1 items-center justify-center px-6 pb-10">
          <div className="w-full max-w-md">
            {/* Progress */}
            <ol className="mb-8 flex items-center gap-3" aria-label="Progress">
              {[
                { n: 1, label: 'Verify code' },
                { n: 2, label: 'Your details' },
              ].map(({ n, label }) => (
                <li key={n} className="flex flex-1 items-center gap-2">
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold transition ${
                      step >= n ? 'bg-brand-600 text-white' : 'bg-ink-200 text-ink-500'
                    }`}
                  >
                    {step > n ? <CheckCircle2 size={15} /> : n}
                  </span>
                  <span
                    className={`text-xs font-medium ${
                      step >= n ? 'text-ink-900' : 'text-ink-400'
                    }`}
                  >
                    {label}
                  </span>
                  {n === 1 && <span className="h-px flex-1 bg-ink-200" aria-hidden />}
                </li>
              ))}
            </ol>

            {error && (
              <Alert tone="danger" className="mb-5">
                {error}
              </Alert>
            )}

            {step === 1 ? (
              <form onSubmit={verify} className="space-y-5">
                <div>
                  <h1 className="text-2xl font-bold text-ink-900">Create a parent account</h1>
                  <p className="mt-1.5 text-sm text-ink-500">
                    Enter the registration code the school gave you. It confirms which
                    child you are linked to.
                  </p>
                </div>

                <Input
                  label="Registration code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="e.g. K7PM4TQ2"
                  className="font-mono text-lg tracking-[0.3em] uppercase"
                  leftIcon={<KeyRound size={16} />}
                  maxLength={12}
                  autoFocus
                  required
                />

                <Button type="submit" loading={loading} fullWidth size="lg">
                  Continue
                  <ArrowRight size={17} />
                </Button>

                <p className="text-center text-xs text-ink-500">
                  Do not have a code? Ask your child&rsquo;s class teacher to generate one.
                </p>
              </form>
            ) : (
              <form onSubmit={register} className="space-y-5">
                <div>
                  <h1 className="text-2xl font-bold text-ink-900">Your details</h1>
                  <p className="mt-1.5 text-sm text-ink-500">
                    Choose your own password. The registration code cannot be used to
                    sign in.
                  </p>
                </div>

                {/* Confirmation of the child */}
                {preview && (
                  <div className="flex items-center gap-3 rounded-xl border border-success-100 bg-success-50 p-4">
                    <Avatar name={preview.student_name || 'Student'} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-success-700">
                        You are registering as guardian of
                      </p>
                      <p className="truncate text-sm font-semibold text-ink-900">
                        {preview.student_name}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-ink-500">
                        {preview.classroom_name}
                        {preview.academic_year && ` · ${preview.academic_year}`}
                        {preview.school_name && ` · ${preview.school_name}`}
                      </p>
                    </div>
                  </div>
                )}

                <Input
                  label="Full name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Mukamana Alice"
                  autoFocus
                  required
                />

                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label="Phone number"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="07XX XXX XXX"
                    required
                  />
                  <Select
                    label="Relationship"
                    value={relation}
                    onChange={(e) => setRelation(e.target.value)}
                  >
                    <option value="mother">Mother</option>
                    <option value="father">Father</option>
                    <option value="guardian">Guardian</option>
                  </Select>
                </div>

                <Input
                  label="Email (optional)"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  hint="If left blank you will sign in with your phone number."
                />

                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label="Password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    minLength={8}
                    hint="At least 8 characters."
                    required
                  />
                  <Input
                    label="Confirm password"
                    type="password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    minLength={8}
                    error={confirm && confirm !== password ? 'Passwords do not match' : null}
                    required
                  />
                </div>

                <div className="flex items-start gap-2 rounded-lg bg-ink-50 p-3 text-xs text-ink-500">
                  <ShieldCheck size={15} className="mt-0.5 shrink-0 text-brand-600" />
                  <span>
                    You will only ever see information about your own child. A maximum of
                    two guardians can be linked to each student.
                  </span>
                </div>

                <div className="flex gap-3">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setStep(1);
                      setError('');
                    }}
                  >
                    <ArrowLeft size={16} />
                    Back
                  </Button>
                  <Button type="submit" loading={loading} fullWidth>
                    Create account
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>

        <p className="p-6 text-center text-xs text-ink-400">
          © {new Date().getFullYear()} SmartEducation
        </p>
      </div>
    </div>
  );
}
