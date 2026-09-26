'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useAuthStore } from '@/lib/store';
import { Link } from '@/i18n/routing';
import { ImageWithFallback } from '@/components/ImageWithFallback';
import { LocaleSwitcher } from '@/components/LocaleSwitcher';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Field';
import { Alert } from '@/components/ui/Feedback';
import { publicImage } from '@/lib/images';
import { GraduationCap, Mail, Lock, UserPlus, Building2 } from 'lucide-react';

export default function LoginPage() {
  const t = useTranslations('login');
  const router = useRouter();
  const setUser = useAuthStore((s) => s.setUser);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const data = await api('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      setUser({
        sub: String(data.user_id),
        role: data.role,
        tenant_id: data.tenant_id,
        must_change_password: data.must_change_password,
      });
      if (data.must_change_password) {
        router.push('/change-password');
      } else if (data.role === 'platform_owner') {
        router.push('/platform');
      } else if (data.role === 'parent') {
        router.push('/my-children');
      } else {
        router.push('/dashboard');
      }
    } catch (err: any) {
      setError(err?.message || t('error'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex">
      {/* Left visual */}
      <div className="hidden lg:block lg:w-1/2 relative">
        <ImageWithFallback
          src={publicImage('administration staff happy login.jfif')}
          alt="School administration staff"
          className="absolute inset-0 w-full h-full"
          priority
        />
        <div className="absolute inset-0 bg-slate-900/40 flex flex-col justify-end p-12">
          <div className="text-white max-w-md">
            <div className="flex items-center gap-3 mb-6">
              <div className="p-3 bg-white/10 rounded-xl backdrop-blur">
                <GraduationCap size={32} className="text-white" />
              </div>
              <span className="text-2xl font-bold">SmartEducation</span>
            </div>
            <p className="text-lg text-slate-200">
              Secure, bilingual school management for modern educators.
            </p>
          </div>
        </div>
      </div>

      {/* Right form */}
      <div className="flex w-full flex-col bg-white lg:w-1/2">
        <div className="flex justify-end p-6">
          <LocaleSwitcher />
        </div>

        <div className="flex flex-1 items-center justify-center px-6 pb-10">
          <form onSubmit={handleSubmit} className="w-full max-w-md space-y-5">
            <div>
              <h1 className="text-2xl font-bold text-ink-900">{t('title')}</h1>
              <p className="mt-1.5 text-sm text-ink-500">
                Sign in to continue to your school workspace.
              </p>
            </div>

            {error && <Alert tone="danger">{error}</Alert>}

            <Input
              label={t('email')}
              type="text"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="Email or phone number"
              leftIcon={<Mail size={16} />}
              autoComplete="username"
              required
            />

            <Input
              label={t('password')}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              leftIcon={<Lock size={16} />}
              autoComplete="current-password"
              required
            />

            <Button type="submit" loading={loading} fullWidth size="lg">
              {t('submit')}
            </Button>

            <div className="relative py-1">
              <div className="absolute inset-0 flex items-center" aria-hidden>
                <span className="w-full border-t border-ink-200" />
              </div>
              <div className="relative flex justify-center">
                <span className="bg-white px-3 text-xs text-ink-400">Parent or guardian?</span>
              </div>
            </div>

            <Link href="/parent-register" className="btn-secondary w-full">
              <UserPlus size={16} />
              Create a parent account with a school code
            </Link>

            <p className="text-center text-sm text-ink-500">
              New school?{' '}
              <Link
                href="/register"
                className="inline-flex items-center gap-1 font-semibold text-brand-600 hover:text-brand-700"
              >
                <Building2 size={14} />
                Register your school
              </Link>
            </p>
          </form>
        </div>

        <p className="p-6 text-center text-xs text-ink-400">
          © {new Date().getFullYear()} SmartEducation
        </p>
      </div>
    </div>
  );
}
