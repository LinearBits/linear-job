import { publicAppUrl } from '@linearbits/shared/api/config';

export const CALENDLY_COPY_FEEDBACK_MS = 1_800;

export function durationLabel(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '30 min';
  if (minutes < 60) return `${minutes} min`;
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins === 0 ? `${hrs} hr` : `${hrs} hr ${mins} min`;
}

export function publicBookingUrl(token: string): string {
  const base = publicAppUrl().replace(/\/+$/, '');
  return `${base}/book/${encodeURIComponent(token)}`;
}
