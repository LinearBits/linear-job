import { describe, expect, it } from 'vitest';
import { formatMoney } from './formatMoney';

describe('formatMoney', () => {
  it('formats compact USD with auto fraction digits', () => {
    expect(formatMoney(120_000, 'USD')).toBe('$120K');
    expect(formatMoney(125_500, 'USD')).toBe('$125.5K');
  });

  it('omits currency style when code is missing', () => {
    expect(formatMoney(1_500)).toBe('1.5K');
  });

  it('supports fixed zero fraction digits for salary surfaces', () => {
    expect(formatMoney(125_500, 'USD', { maxFractionDigits: 0 })).toBe('$126K');
  });

  it('reads a non-finite amount as unknown', () => {
    expect(formatMoney(Number.NaN, 'USD')).toBe('—');
    expect(formatMoney(Number.POSITIVE_INFINITY, 'USD')).toBe('—');
  });

  it('falls back when currency code is invalid', () => {
    expect(formatMoney(42_000, 'NOTREAL')).toMatch(/NOTREAL|42,000/);
  });
});

it('retains pay and fractions even with invalid locale or currency metadata', () => {
  expect(formatMoney(42000, 'USD', { locale: 'bad_locale' })).toBe('$42K');
  expect(formatMoney(12.75, 'INVALID', { locale: 'bad_locale' })).toBe('INVALID 12.75');
});
