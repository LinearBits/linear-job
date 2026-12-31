import { JOBS_SCHEDULER_SUBPATH, pagePath } from './appRoute';

export type CalendlyTab = 'events' | 'availability' | 'calendars' | 'bookings' | 'insights';

export interface CalendlyHashTarget {
  tab: CalendlyTab;
  bookingId?: string | undefined;
}

export function calendlyHashBody(target: CalendlyHashTarget): string {
  if (target.tab === 'bookings' && target.bookingId?.trim()) {
    return `bookings/${encodeURIComponent(target.bookingId.trim())}`;
  }
  return target.tab;
}

export function jobsSchedulerUrl(target: CalendlyHashTarget | null, search = ''): string {
  const base = `${pagePath('jobs')}${JOBS_SCHEDULER_SUBPATH}`;
  const body =
    !target || (target.tab === 'events' && !target.bookingId) ? '' : calendlyHashBody(target);
  return `${base}${search}${body ? `#${body}` : ''}`;
}
