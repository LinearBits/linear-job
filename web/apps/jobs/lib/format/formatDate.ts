import { isCalendarDate, parseJobDate } from './isoDate';

/**
 * Medium date + short time ("Nov 18, 2026, 9:30 AM"). A value that is not a
 * date reads as `empty`: never echo the raw string (an ISO stamp or garbage).
 */
export function formatMediumDateTime(iso?: string, empty = '—'): string {
  if (!iso) return empty;
  const d = parseJobDate(iso);
  if (isCalendarDate(iso) && Number.isFinite(d.getTime()))
    return d.toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
  return Number.isNaN(d.getTime())
    ? empty
    : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Short month/day/year with explicit fallbacks for device expiry rows. */
export function formatShortDate(
  value: string | null | undefined,
  fallbacks: { empty?: string; invalid?: string } = {},
): string {
  const { empty = 'Never', invalid = 'Unknown' } = fallbacks;
  if (!value) return empty;
  const date = parseJobDate(value);
  if (!Number.isFinite(date.getTime())) return invalid;
  return date.toLocaleDateString(undefined, {
    ...(isCalendarDate(value) ? { timeZone: 'UTC' } : {}),
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** Hub job timestamps (`Jan 5, 2026`). */
export function formatHubDate(iso: string, empty = '—'): string {
  if (!iso) return empty;
  const date = parseJobDate(iso);
  if (!Number.isFinite(date.getTime())) return empty;
  return date.toLocaleDateString('en-US', {
    ...(isCalendarDate(iso) ? { timeZone: 'UTC' } : {}),
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
