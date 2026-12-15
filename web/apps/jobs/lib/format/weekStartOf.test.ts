import { describe, expect, it } from 'vitest';
import { weekStartOf } from './weekStartOf';

describe('weekStartOf', () => {
  it('returns the Sunday before a Saturday week ending', () => {
    expect(weekStartOf('2026-08-08')).toBe('2026-08-02');
  });

  it('handles month boundaries', () => {
    expect(weekStartOf('2026-03-07')).toBe('2026-03-01');
  });
});

it('rejects missing and impossible end dates, including non-leap days', () => {
  for (const raw of ['', '2025-02-29', '2024-00-31', '2025-12-30-extra'])
    expect(weekStartOf(raw)).toBe('');
  expect(weekStartOf('2024-03-01')).toBe('2024-02-24');
  expect(weekStartOf('0099-01-07')).toBe('0099-01-01');
});
