'use client';

import { useState } from 'react';
import {
  GraduationCap,
  Building2,
  User,
  Mail,
  Phone,
  Lock,
  ArrowLeft,
  ArrowRight,
  ShieldCheck,
  CircleCheckBig,
} from 'lucide-react';
import { Link } from '@/i18n/routing';
import { api } from '@/lib/api';
import { publicImage } from '@/lib/images';
import { ImageWithFallback } from '@/components/ImageWithFallback';
import { LocaleSwitcher } from '@/components/LocaleSwitcher';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Field';
import { Alert } from '@/components/ui/Feedback';

interface RegisterResult {
  message: string;
  school_name: string;
  support_email: string;
  support_phone: string;
}

/**
 * Public school self-registration.
 *
 * The person filling this in becomes the school's administrator, but the
 * account starts *pending*: SmartEducation reviews it, contacts the school,
 * then activates it — the 30-day trial only starts on approval day.
 */
export default function RegisterSchoolPage() {
  const [schoolName, setSchoolName] = useState('');
  const [adminName, setAdminName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  const [done, setDone] = useState<RegisterResult | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const data = await api<RegisterResult>('/auth/register-school', {
        method: 'POST',
        body: JSON.stringify({
          school_name: schoolName.trim(),
          admin_name: adminName.trim(),
          admin_email: email.trim(),
          admin_phone: phone.trim() || null,
          password,
        }),
      });
      setDone(data);
    } catch (err) {
      setError((err as Error).message || 'We could not create your school account.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen">
      {/* Visual panel */}
      <div className="relative hidden lg:block lg:w-1/2">
        <ImageWithFallback
          src={publicImage('administration-staff.webp')}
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
              Bring your school online in minutes
            </h2>
            <p className="mt-3 text-ink-200">
              Attendance, marks, fees, library, and parent communication — one
              workspace for your whole team. Your first 30 days are on us.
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
          {done ? (
            <div className="w-full max-w-md text-center">
              <span className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-success-50 text-success-600">
                <CircleCheckBig size={34} />
              </span>
              <h1 className="text-2xl font-bold text-ink-900">Registration received</h1>
              <p className="mt-3 text-sm leading-relaxed text-ink-600">
                <strong>{done.school_name}</strong> is now awaiting approval.{' '}
                {done.message} Once activated, you sign in with the email and
                password you just chose.
              </p>
              <div className="mt-6 space-y-2 rounded-xl border border-ink-200 bg-ink-50 p-4 text-sm">
                <p className="font-semibold text-ink-900">
                  Need to reach us first?
                </p>
                <p className="text-ink-600">
                  <Mail size={13} className="mr-1.5 inline text-ink-400" />
                  {done.support_email}
                </p>
                <p className="text-ink-600">
                  <Phone size={13} className="mr-1.5 inline text-ink-400" />
                  {done.support_phone}
                </p>
              </div>
              <Link href="/login">
                <Button fullWidth size="lg" className="mt-6">
                  Back to sign in
                  <ArrowRight size={17} />
                </Button>
              </Link>
            </div>
          ) : (
          <form onSubmit={submit} className="w-full max-w-md space-y-5">
            <div>
              <h1 className="text-2xl font-bold text-ink-900">Register your school</h1>
              <p className="mt-1.5 text-sm text-ink-500">
                You will become the school administrator and can invite the rest
                of your team afterwards.
              </p>
            </div>

            {error && <Alert tone="danger">{error}</Alert>}

            <Input
              label="School name"
              value={schoolName}
              onChange={(e) => setSchoolName(e.target.value)}
              placeholder="e.g. Kigali Bright Academy"
              leftIcon={<Building2 size={16} />}
              autoFocus
              required
            />

            <Input
              label="Your full name"
              value={adminName}
              onChange={(e) => setAdminName(e.target.value)}
              placeholder="e.g. Uwase Claudine"
              leftIcon={<User size={16} />}
              required
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Work email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@school.rw"
                leftIcon={<Mail size={16} />}
                required
              />
              <Input
                label="Phone (optional)"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="07XX XXX XXX"
                leftIcon={<Phone size={16} />}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                hint="At least 8 characters."
                leftIcon={<Lock size={16} />}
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
                Our team reviews every school before activation — we&apos;ll
                reach out shortly after you register. Your 30-day trial starts
                on approval day, so nothing is lost while you wait.
              </span>
            </div>

            <Button type="submit" loading={loading} fullWidth size="lg">
              Create school account
              <ArrowRight size={17} />
            </Button>
          </form>
          )}
        </div>

        <p className="p-6 text-center text-xs text-ink-400">
          © {new Date().getFullYear()} SmartEducation
        </p>
      </div>
    </div>
  );
}
