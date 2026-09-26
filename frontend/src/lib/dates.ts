/**
 * Date/time formatting for the whole app.
 *
 * The schools run on Rwanda time (CAT, UTC+2 — no daylight saving), so every
 * timestamp is rendered in Africa/Kigali regardless of where the browser or
 * server clock happens to sit.
 */
const KIGALI = 'Africa/Kigali';

const dateFmt = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: KIGALI,
});

const dateTimeFmt = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: KIGALI,
});

const timeFmt = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: KIGALI,
});

const fullDateFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: KIGALI,
});

function toDate(value: string | Date): Date {
  if (value instanceof Date) return value;
  // Bare "YYYY-MM-DD" parses as UTC midnight; treating it as local keeps the
  // printed date identical to what the school wrote.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T00:00:00`);
  return new Date(value);
}

/** "19 Sep 2026" */
export function formatDate(value: string | Date): string {
  return dateFmt.format(toDate(value));
}

/** "19 Sep 2026, 2:30 PM" — timestamps (notifications, receipts) */
export function formatDateTime(value: string | Date): string {
  return dateTimeFmt.format(toDate(value));
}

/** "2:30 PM" */
export function formatTime(value: string | Date): string {
  return timeFmt.format(toDate(value));
}

/** "Saturday, 19 September 2026" */
export function formatDateLong(value: string | Date): string {
  return fullDateFmt.format(toDate(value));
}
