'use client';

import { useEffect, useState } from 'react';
import { Bell, BellOff, BellRing } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  pushPermissionState,
  registerPushNotifications,
  type PushState,
} from '@/lib/push';
import { api } from '@/lib/api';
import { Button, Card, useToast } from '@/components/ui';

/**
 * Enable or disable push alerts for this account.
 *
 * Two things are tracked separately, because they really are separate:
 *  - the browser permission (granted / blocked / not asked), and
 *  - whether this account has a push token stored on the server.
 *
 * Turning it off clears the stored token, so the school can no longer push to
 * this device. In-app notifications continue either way, which the copy says
 * plainly so nobody fears they will stop hearing from the school.
 */
export function PushOptIn() {
  const t = useTranslations('push');
  const toast = useToast();
  const [permission, setPermission] = useState<PushState | null>(null);
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    pushPermissionState().then(setPermission);
    api<{ enabled: boolean }>('/notifications/push-status')
      .then((r) => setSubscribed(r.enabled))
      .catch(() => setSubscribed(false));
  }, []);

  if (!permission || permission === 'unconfigured' || permission === 'unsupported') {
    return null;
  }

  const enable = async () => {
    setBusy(true);
    const result = await registerPushNotifications();
    if (result === 'enabled') {
      setPermission('granted');
      setSubscribed(true);
      toast.success(t('turned_on'), t('turned_on_hint'));
    } else if (result === 'denied') {
      setPermission('denied');
    } else {
      toast.error(t('failed'));
    }
    setBusy(false);
  };

  const disable = async () => {
    setBusy(true);
    try {
      await api('/notifications/push-token', { method: 'DELETE' });
      setSubscribed(false);
      toast.success(t('turned_off'), t('turned_off_hint'));
    } catch (err) {
      toast.error(t('failed'), (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Blocked at the browser level — no button can fix this, only the user can.
  if (permission === 'denied') {
    return (
      <Card className="border-warning-200 bg-warning-50">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-warning-100 text-warning-700">
            <BellOff size={18} />
          </span>
          <div>
            <p className="text-sm font-semibold text-warning-800">{t('denied_title')}</p>
            <p className="mt-0.5 text-sm text-warning-700">{t('denied_body')}</p>
          </div>
        </div>
      </Card>
    );
  }

  const isOn = permission === 'granted' && subscribed === true;

  return (
    <Card className={isOn ? 'border-success-200 bg-success-50/60' : 'border-brand-200 bg-brand-50/60'}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <span
            className={
              isOn
                ? 'mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-success-100 text-success-700'
                : 'mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-100 text-brand-700'
            }
          >
            {isOn ? <BellRing size={18} /> : <Bell size={18} />}
          </span>
          <div>
            <p className="text-sm font-semibold text-ink-900">
              {isOn ? t('on_title') : t('enable_title')}
            </p>
            <p className="mt-0.5 max-w-xl text-sm text-ink-600">
              {isOn ? t('on_body') : t('enable_body')}
            </p>
          </div>
        </div>

        {isOn ? (
          <Button
            variant="secondary"
            onClick={disable}
            loading={busy}
            icon={<BellOff size={15} />}
          >
            {t('disable_button')}
          </Button>
        ) : (
          <Button onClick={enable} loading={busy} icon={<Bell size={15} />}>
            {t('enable_button')}
          </Button>
        )}
      </div>
    </Card>
  );
}
