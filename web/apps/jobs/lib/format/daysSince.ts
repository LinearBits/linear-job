import { parseJobDate } from './isoDate';

const DAY_MS = 86_400_000;

/** Whole days since `iso`; 0 for today, the future, or a missing or bad date. */
export function daysSince(iso: string | null | undefined, now = Date.now()): number {
  const at = iso ? parseJobDate(iso).getTime() : Number.NaN;
  if (!Number.isFinite(at) || !Number.isFinite(now)) return 0;
  return Math.max(0, Math.floor((now - at) / DAY_MS));
}
