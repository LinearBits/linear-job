import { isCalendarDate, toIsoDate, type IsoDate } from './isoDate';

/** Benefit-week start: the week-ending date minus six days (Sunday when ending is Saturday). */
export function weekStartOf(weekEnding: IsoDate | string): IsoDate {
  if (!isCalendarDate(weekEnding)) return '';
  const [y = Number.NaN, m = Number.NaN, d = Number.NaN] = weekEnding.split('-').map(Number);
  return toIsoDate(y, m - 1, d - 6);
}
