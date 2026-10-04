/**
 * Canonical public URL of the deployed frontend, used for sitemap, robots,
 * canonical links and Open Graph. Set NEXT_PUBLIC_SITE_URL in Vercel; the
 * fallback keeps local builds working.
 */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || 'https://intambweedu.com'
).replace(/\/$/, '');

export const SITE_NAME = 'SmartEducation';
