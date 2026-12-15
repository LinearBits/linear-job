const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const OPEN_ENDED = new Set(['present', 'current', 'now', 'ongoing']);

function yearMonth(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * A resume date as `YYYY-MM` (a bare year stays a year, an open end becomes
 * `Present`); anything unrecognised is returned as written.
 */
export function normalizeDate(value: string): string {
  const cleaned = value.trim().replace(/\.+$/, '');
  if (OPEN_ENDED.has(cleaned.toLowerCase())) return 'Present';
  if (/^(?:19|20)\d{2}$/.test(cleaned)) return cleaned;

  const named = /^([a-z]{3,9})\.?\s+((?:19|20)\d{2})$/i.exec(cleaned);
  if (named) {
    const month = MONTHS[(named[1] ?? '').slice(0, 3).toLowerCase()];
    return month ? yearMonth(Number(named[2]), month) : cleaned;
  }
  const monthFirst = /^(0?[1-9]|1[0-2])[/.-]((?:19|20)\d{2})$/.exec(cleaned);
  if (monthFirst) return yearMonth(Number(monthFirst[2]), Number(monthFirst[1]));
  const yearFirst = /^((?:19|20)\d{2})[/.-](0?[1-9]|1[0-2])$/.exec(cleaned);
  if (yearFirst) return yearMonth(Number(yearFirst[1]), Number(yearFirst[2]));
  return cleaned;
}
