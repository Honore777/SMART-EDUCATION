/**
 * Web push via Firebase Cloud Messaging.
 *
 * Flow: ask permission → register the service worker → get an FCM token →
 * store it on the user record via POST /notifications/push-token. The backend
 * then pushes through `send_push` whenever a notification is created.
 *
 * All values come from NEXT_PUBLIC_* env vars; if they are absent the whole
 * flow silently no-ops so local/dev builds never break.
 */
import { initializeApp, getApps } from 'firebase/app';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { api } from './api';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

export function pushConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey &&
      firebaseConfig.projectId &&
      process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY
  );
}

export type PushState =
  | 'unconfigured'  // Firebase env vars missing
  | 'unsupported'   // browser cannot do web push
  | 'denied'        // user blocked it — must re-allow in browser settings
  | 'granted'       // enabled
  | 'default';      // not asked yet

/** Current browser-side state of push for this device. */
export async function pushPermissionState(): Promise<PushState> {
  if (!pushConfigured()) return 'unconfigured';
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return 'unsupported';
  if (!(await isSupported())) return 'unsupported';
  return Notification.permission as PushState;
}

export type RegisterResult = 'enabled' | 'denied' | 'unavailable';

/**
 * Ask for permission and register this device's token with the backend.
 * Safe to call on every sign-in — FCM returns the same token for a device and
 * the backend just overwrites the stored value.
 */
export async function registerPushNotifications(): Promise<RegisterResult> {
  if (!pushConfigured()) return 'unavailable';
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return 'unavailable';
  if (!(await isSupported())) return 'unavailable';

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return 'denied';

    // The service worker cannot read env vars, so the config travels in its
    // registration URL instead — .env.local stays the single source of truth.
    const registration = await navigator.serviceWorker.register(
      `/firebase-messaging-sw.js?${new URLSearchParams(
        Object.fromEntries(
          Object.entries(firebaseConfig).filter(([, v]) => Boolean(v)) as [string, string][]
        )
      )}`
    );

    const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
    const messaging = getMessaging(app);

    const token = await getToken(messaging, {
      vapidKey: process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY,
      serviceWorkerRegistration: registration,
    });
    if (!token) return 'unavailable';

    await api('/notifications/push-token', {
      method: 'POST',
      body: JSON.stringify({ fcm_token: token }),
    });
    return 'enabled';
  } catch {
    // Push is a convenience, not a requirement — permission denied or a
    // browser without FCM support should never break the dashboard.
    return 'unavailable';
  }
}

/**
 * Surface a browser toast while the app is open in a tab. Background messages
 * are handled by the service worker.
 */
export function listenForegroundMessages(
  onReceived: (title: string, body: string) => void
): void {
  if (!pushConfigured()) return;
  const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
  const messaging = getMessaging(app);
  onMessage(messaging, (payload) => {
    onReceived(
      payload.notification?.title ?? 'SmartEducation',
      payload.notification?.body ?? ''
    );
  });
}
