import { daysSince } from './daysSince';
import { describe, expect, it } from 'vitest';
import { formatHubDate, formatMediumDateTime, formatShortDate } from './formatDate';

describe('date formatting', () => {
  it('never echoes a raw or broken timestamp to the reader', () => {
    expect(formatMediumDateTime('not-a-date')).toBe('—');
    expect(formatMediumDateTime(undefined, 'Not set')).toBe('Not set');
    expect(formatMediumDateTime('2026-11-18T09:30:00Z')).not.toContain('T09');
    expect(formatShortDate('garbage')).toBe('Unknown');
    expect(formatHubDate('garbage')).toBe('—');
  });
});

it('keeps a calendar day in its own zone without inventing a local time', () => {
  expect(formatHubDate('2026-01-01')).toBe('Jan 1, 2026');
  expect(formatShortDate('2026-01-01')).toBe(
    new Date('2026-01-01Z').toLocaleDateString(undefined, {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }),
  );
  expect(formatMediumDateTime('2026-01-01')).toBe(
    new Date('2026-01-01Z').toLocaleDateString(undefined, { timeZone: 'UTC', dateStyle: 'medium' }),
  );
});
it('does not roll invalid application dates forward or report a non-finite age', () => {
  expect(formatShortDate('2026-02-29')).toBe('Unknown');
  expect(formatHubDate('2026-02-30T00:00:00Z')).toBe('—');
  expect(daysSince('2026-02-29', Date.UTC(2026, 5, 1))).toBe(0);
  expect(daysSince('2026-01-01', Infinity)).toBe(0);
  expect(daysSince('2024-02-29', Date.UTC(2024, 2, 1))).toBe(1);
});
