import type { MetadataRoute } from 'next';
import { routing } from '@/i18n/routing';
import { SITE_URL } from '@/lib/site';

// Authenticated areas carry per-school data and must never be indexed.
const PRIVATE_PATHS = [
  '/dashboard',
  '/students',
  '/attendance',
  '/marks',
  '/finance',
  '/stock',
  '/library',
  '/reports',
  '/discipline',
  '/promotion',
  '/academic-years',
  '/classes',
  '/users',
  '/audit',
  '/settings',
  '/platform',
  '/notifications',
  '/my-children',
  '/change-password',
];

export default function robots(): MetadataRoute.Robots {
  const disallow = routing.locales.flatMap((l) => PRIVATE_PATHS.map((p) => `/${l}${p}`));
  return {
    rules: [{ userAgent: '*', allow: '/', disallow }],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
