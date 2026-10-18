'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Building2,
  CalendarRange,
  CreditCard,
  Users,
  GraduationCap,
  ArrowRight,
  Image as ImageIcon,
  Trash2,
  Upload,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { Link } from '@/i18n/routing';
import { api, uploadFile } from '@/lib/api';
import {
  Avatar,
  Button,
  Card,
  CardBody,
  CardHeader,
  Input,
  Badge,
  Alert,
  useToast,
} from '@/components/ui';
import type { SchoolSettings } from '@/lib/types';

const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const LOGO_ACCEPTED = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  active: 'success',
  pending: 'warning',
  scheduled: 'neutral',
  expired: 'warning',
  suspended: 'danger',
  deleted: 'danger',
};

/**
 * Owner-only school settings: profile details, subscription status, and a
 * shortcut into academic-year management.
 */
export default function SettingsPage() {
  const toast = useToast();

  const [school, setSchool] = useState<SchoolSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [phoneAlt, setPhoneAlt] = useState('');
  const [email, setEmail] = useState('');
  const [district, setDistrict] = useState('');
  const [motto, setMotto] = useState('');
  const [headteacher, setHeadteacher] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const logoInput = useRef<HTMLInputElement>(null);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoError, setLogoError] = useState('');

  const fillForm = (s: SchoolSettings) => {
    setName(s.name ?? '');
    setAddress(s.address ?? '');
    setPhone(s.phone ?? '');
    setPhoneAlt(s.phone_alt ?? '');
    setEmail(s.email ?? '');
    setDistrict(s.district ?? '');
    setMotto(s.motto ?? '');
    setHeadteacher(s.headteacher_name ?? '');
  };

  const load = useCallback(() => {
    setLoading(true);
    setLoadError('');
    api<SchoolSettings>('/schools/me')
      .then((data) => {
        setSchool(data);
        fillForm(data);
      })
      .catch((err: Error) => setLoadError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const pickLogo = (selected: File | undefined) => {
    if (!selected) return;
    setLogoError('');
    if (!LOGO_ACCEPTED.includes(selected.type)) {
      setLogoError('Please choose a JPEG, PNG, or WebP image.');
      return;
    }
    if (selected.size > LOGO_MAX_BYTES) {
      setLogoError('That logo is larger than 2 MB. Please choose a smaller one.');
      return;
    }
    setLogoFile(selected);
    setLogoPreview(URL.createObjectURL(selected));
  };

  const saveLogo = async () => {
    if (!logoFile) return;
    setLogoBusy(true);
    setLogoError('');
    try {
      const body = new FormData();
      body.append('file', logoFile);
      const updated = await uploadFile<SchoolSettings>('/schools/me/logo', body);
      setSchool(updated);
      setLogoFile(null);
      setLogoPreview(null);
      toast.success('Logo updated', 'It now appears on your school dashboard.');
    } catch (err) {
      setLogoError((err as Error).message);
    } finally {
      setLogoBusy(false);
    }
  };

  const removeLogo = async () => {
    setLogoBusy(true);
    setLogoError('');
    try {
      const updated = await api<SchoolSettings>('/schools/me/logo', { method: 'DELETE' });
      setSchool(updated);
      setLogoFile(null);
      setLogoPreview(null);
      toast.success('Logo removed');
    } catch (err) {
      setLogoError((err as Error).message);
    } finally {
      setLogoBusy(false);
    }
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      const updated = await api<SchoolSettings>('/schools/me', {
        method: 'PATCH',
        body: JSON.stringify({
          name: name.trim(),
          address: address.trim() || null,
          phone: phone.trim() || null,
          phone_alt: phoneAlt.trim() || null,
          email: email.trim() || null,
          district: district.trim() || null,
          motto: motto.trim() || null,
          headteacher_name: headteacher.trim() || null,
        }),
      });
      setSchool(updated);
      fillForm(updated);
      toast.success('School profile updated');
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">School settings</h1>
          <p className="page-subtitle">
            Your school's profile and subscription. Only the owner can edit these.
          </p>
        </div>
      </div>

      {loadError && <Alert tone="danger">{loadError}</Alert>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* Logo */}
          <Card>
            <CardHeader
              title="School logo"
              description="Shown at the top of your school's dashboard."
              icon={<ImageIcon size={18} />}
            />
            <CardBody>
              {logoError && <Alert tone="danger" className="mb-4">{logoError}</Alert>}
              <div className="flex flex-wrap items-center gap-5">
                <Avatar
                  name={school?.name ?? 'School'}
                  src={logoPreview ?? school?.logo_url}
                  size="xl"
                />
                <div className="space-y-2">
                  <input
                    ref={logoInput}
                    type="file"
                    accept={LOGO_ACCEPTED.join(',')}
                    className="hidden"
                    onChange={(e) => pickLogo(e.target.files?.[0])}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<ImageIcon size={15} />}
                      onClick={() => logoInput.current?.click()}
                      disabled={logoBusy}
                    >
                      {school?.logo_url || logoPreview ? 'Choose a different logo' : 'Choose a logo'}
                    </Button>
                    {logoFile && (
                      <Button size="sm" icon={<Upload size={15} />} onClick={saveLogo} loading={logoBusy}>
                        Save logo
                      </Button>
                    )}
                    {school?.logo_url && !logoFile && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<Trash2 size={15} />}
                        onClick={removeLogo}
                        loading={logoBusy}
                        className="text-danger-600"
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-ink-400">
                    Square images look best. JPEG, PNG, or WebP under 2 MB.
                  </p>
                </div>
              </div>
            </CardBody>
          </Card>

          {/* Profile form */}
          <Card>
          <CardHeader
            title="School profile"
            description="Shown on reports and communication sent to parents."
            icon={<Building2 size={18} />}
          />
          <CardBody>
            {loading ? (
              <div className="space-y-4">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-14 animate-pulse rounded-xl bg-ink-100" />
                ))}
              </div>
            ) : (
              <form onSubmit={save} className="space-y-5">
                {formError && <Alert tone="danger">{formError}</Alert>}

                <Input
                  label="School name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  minLength={3}
                  required
                />

                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label="Address"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Sector, street, P.O. Box…"
                  />
                  <Input
                    label="District"
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    placeholder="e.g. Gasabo District"
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label="Phone"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="07…"
                  />
                  <Input
                    label="Second contact"
                    value={phoneAlt}
                    onChange={(e) => setPhoneAlt(e.target.value)}
                    placeholder="Another phone or P.O. Box"
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label="Email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                  <Input
                    label="School motto"
                    value={motto}
                    onChange={(e) => setMotto(e.target.value)}
                    placeholder="e.g. Knowledge is light"
                  />
                </div>

                <Input
                  label="Head teacher's name"
                  value={headteacher}
                  onChange={(e) => setHeadteacher(e.target.value)}
                  placeholder="Printed on report card signature line"
                />

                <div className="flex items-center justify-between border-t border-ink-100 pt-4">
                  <p className="text-xs text-ink-400">
                    School ID <span className="font-mono">{school?.slug}</span> ·
                    created{' '}
                    {school ? new Date(school.created_at).toLocaleDateString() : '—'}
                  </p>
                  <Button type="submit" loading={saving}>
                    Save changes
                  </Button>
                </div>
              </form>
            )}
          </CardBody>
          </Card>
        </div>

        {/* Subscription + quick links */}
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Subscription"
              description="Managed by SmartEducation."
              icon={<CreditCard size={18} />}
            />
            <CardBody className="space-y-4">
              {loading || !school ? (
                <div className="h-20 animate-pulse rounded-xl bg-ink-100" />
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-ink-500">Status</span>
                    <Badge tone={STATUS_TONE[school.status] ?? 'neutral'} dot className="capitalize">
                      {school.status}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-ink-500">Renews / expires</span>
                    <span className="text-sm font-semibold text-ink-900">
                      {school.subscription_expires_at
                        ? new Date(school.subscription_expires_at).toLocaleDateString()
                        : '—'}
                    </span>
                  </div>
                  {school.days_left != null && (
                    <div
                      className={`rounded-xl px-3 py-2.5 text-sm ${
                        school.days_left <= 7
                          ? 'bg-danger-50 text-danger-700'
                          : 'bg-brand-50 text-brand-700'
                      }`}
                    >
                      {school.days_left > 0
                        ? `${school.days_left} day${school.days_left === 1 ? '' : 's'} remaining`
                        : 'Subscription has ended — contact SmartEducation to renew.'}
                    </div>
                  )}
                </>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Usage" icon={<Users size={18} />} />
            <CardBody className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-sm text-ink-500">
                  <Users size={14} /> Staff accounts
                </span>
                <span className="text-sm font-semibold text-ink-900">
                  {loading ? '…' : school?.user_count ?? '—'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-sm text-ink-500">
                  <GraduationCap size={14} /> Students
                </span>
                <span className="text-sm font-semibold text-ink-900">
                  {loading ? '…' : school?.student_count ?? '—'}
                </span>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardBody>
              <Link
                href="/academic-years"
                className="group flex items-center justify-between text-sm font-medium text-ink-700 hover:text-brand-700"
              >
                <span className="flex items-center gap-2.5">
                  <CalendarRange size={16} className="text-ink-400 group-hover:text-brand-600" />
                  Manage academic years
                </span>
                <ArrowRight size={16} className="text-ink-300 group-hover:text-brand-600" />
              </Link>
            </CardBody>
          </Card>
        </div>
      </div>
    </DashboardLayout>
  );
}
