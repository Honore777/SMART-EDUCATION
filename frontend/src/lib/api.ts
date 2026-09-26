// Lightweight fetch wrapper for the FastAPI backend.
// The JWT is sent automatically as an HttpOnly cookie; no token is read here.

import { useAuthStore } from '@/lib/store';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1';
const API_ORIGIN = API_URL.replace(/\/api\/v1\/?$/, '');

/**
 * The JWT cookie can expire while the persisted user record is still in
 * localStorage, leaving the UI looking signed-in while every call 401s.
 * On any 401 outside the auth endpoints themselves, drop the stale session
 * and bounce to the login page (keeping the current locale).
 */
function handleUnauthorized(path: string): void {
  if (typeof window === 'undefined' || path.startsWith('/auth/')) return;
  useAuthStore.getState().logout();
  const segment = window.location.pathname.split('/')[1];
  const locale = /^[a-z]{2}$/.test(segment) ? `/${segment}` : '';
  window.location.assign(`${locale}/login`);
}

/**
 * Resolve a stored file URL for display.
 *
 * Remote storage returns absolute CDN URLs; the local fallback returns
 * `/uploads/...`, which must be pointed at the API origin rather than the
 * Next.js dev server.
 */
export function fileUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^(https?|blob|data):/.test(url)) return url;
  return `${API_ORIGIN}${url}`;
}

export async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const url = `${API_URL}${path}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };

  let res: Response;
  try {
    res = await fetch(url, { ...options, headers, credentials: 'include' });
  } catch {
    // Network-level failure: backend down, CORS preflight rejected, or a
    // dropped connection — none of which produce an HTTP status.
    throw new Error('Cannot reach the server — check that the backend is running and try again.');
  }

  if (!res.ok) {
    let detail = `Request failed: ${res.status}`;
    try {
      const body = await res.json();
      detail = body.detail || body.message || detail;
    } catch {}
    if (res.status === 401) handleUnauthorized(path);
    throw new Error(detail);
  }

  if (res.status === 204 || res.headers.get('content-length') === '0') {
    return undefined as T;
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return res.json();
  }
  return res.text() as T;
}

/**
 * Multipart upload (student photos).
 *
 * The browser must set its own `multipart/form-data` boundary, so this helper
 * deliberately omits the JSON Content-Type header that `api()` applies.
 */
export async function uploadFile<T = any>(path: string, body: FormData): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      body,
      credentials: 'include',
    });
  } catch {
    throw new Error('Cannot reach the server — check that the backend is running and try again.');
  }

  if (!res.ok) {
    let detail = `Upload failed: ${res.status}`;
    try {
      const payload = await res.json();
      detail = payload.detail || payload.message || detail;
    } catch {}
    if (res.status === 401) handleUnauthorized(path);
    throw new Error(detail);
  }

  return res.json();
}

export async function downloadFile(path: string, filename: string) {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { credentials: 'include' });
  } catch {
    throw new Error('Cannot reach the server — check that the backend is running and try again.');
  }
  if (!res.ok) {
    let detail = `Download failed: ${res.status}`;
    try {
      const body = await res.json();
      detail = body.detail || body.message || detail;
    } catch {}
    if (res.status === 401) handleUnauthorized(path);
    throw new Error(detail);
  }
  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.URL.revokeObjectURL(url);
}
