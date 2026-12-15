/** Calendar date with no time or zone: 'YYYY-MM-DD'. Compares lexicographically. */
export type IsoDate = string;

/**
 * Overflow-tolerant calendar date formatter anchored at local noon so DST
 * transitions can never shift a date across midnight.
 */
export function toIsoDate(year: number, monthIndex: number, day: number): IsoDate {
  const d = new Date(2000, 0, 1, 12);
  d.setFullYear(year, monthIndex, day);
  if (!Number.isFinite(d.getTime())) return '';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${String(d.getFullYear()).padStart(4, '0')}-${mm}-${dd}`;
}

/** The local calendar date of a moment (not its UTC date): for file names. */
export function localIsoDate(date: Date = new Date()): IsoDate {
  return toIsoDate(date.getFullYear(), date.getMonth(), date.getDate());
}

export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function parseJobDate(value: string): Date {
  if (/^\d{4}-\d{2}-\d{2}(?:[Tt ]|$)/.test(value) && !isCalendarDate(value.slice(0, 10))) {
    return new Date(NaN);
  }
  return new Date(value);
}
