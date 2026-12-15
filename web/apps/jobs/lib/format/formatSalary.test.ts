import { describe, expect, it } from 'vitest';
import { formatSalaryAmount, resolveSalary, salaryLabel } from './formatSalary';

describe('resolveSalary', () => {
  it('formats annual ranges in the posting currency', () => {
    expect(salaryLabel({ salaryMin: 120_000, salaryMax: 150_000, salaryCurrency: 'USD' })).toBe(
      '$120K–$150K',
    );
    expect(salaryLabel({ salaryMin: 40_000, salaryMax: 60_000, salaryCurrency: 'EUR' })).toBe(
      '€40K–€60K',
    );
  });

  it('shows a stated hourly rate per hour, not as the annualized sum', () => {
    const view = resolveSalary({
      salaryMin: 37_440,
      salaryMax: 56_160,
      salaryCurrency: 'USD',
      compUnit: 'hour',
      compMin: 18,
      compMax: 27,
    });
    expect(view?.unit).toBe('hour');
    expect(view?.headline).toBe('$18–$27');
    expect(salaryLabel({ salaryMin: 18, salaryMax: 27, salaryCurrency: 'USD' })).toBe('$18–$27/hr');
  });

  it('falls back to annualized amounts when the stated ones are missing', () => {
    expect(
      resolveSalary({ salaryMin: 90_000, salaryCurrency: 'USD', compUnit: 'month' })?.unit,
    ).toBe('year');
  });

  it('returns null without a positive finite amount', () => {
    expect(resolveSalary({})).toBeNull();
    expect(resolveSalary({ salaryMin: 0, salaryMax: Number.NaN })).toBeNull();
  });
});

it('uses explicit yearly compensation and never guesses hourly from an explicit annual fallback', () => {
  expect(resolveSalary({ compUnit: 'annually', compMin: 700, compMax: 900 })?.unit).toBe('year');
  expect(resolveSalary({ compUnit: 'annual', salaryMin: 750 })?.unit).toBe('year');
  expect(resolveSalary({ compUnit: 'hour', salaryMin: 950 })?.unit).toBe('year');
});
it('preserves quoted hourly cents in the range, midpoint and ticks', () => {
  const view = resolveSalary({
    compUnit: 'per hour',
    compMin: 19.25,
    compMax: 22.75,
    salaryCurrency: 'USD',
    salaryMin: 40040,
  })!;
  expect(view.headline).toBe('$19.25–$22.75');
  expect(view.mid).toBe(21);
  expect(formatSalaryAmount(view, 20.75)).toBe('$20.75');
  expect(resolveSalary({ compUnit: '/hr', compMin: 20.25, compMax: 20.75 })?.mid).toBe(20.5);
  expect(resolveSalary({ compUnit: 'daily', compMin: 350 })?.unit).toBe('day');
});
it('does not present a nonzero range as two identical compact amounts', () => {
  expect(salaryLabel({ salaryMin: 120001, salaryMax: 120002, salaryCurrency: 'USD' })).toBe(
    '$120,001–$120,002',
  );
});

it('uses the stated two-week rate even when the API also supplies annual equivalents', () => {
  for (const compUnit of [
    'fortnight',
    'bi-weekly',
    'bi_weekly',
    'every two weeks',
    'per fortnight',
    '/fortnight',
  ]) {
    const job = {
      compUnit,
      compMin: 3000,
      compMax: 4000,
      salaryMin: 78000,
      salaryMax: 104000,
      salaryCurrency: 'USD',
    };
    const view = resolveSalary(job);
    expect(view?.unit).toBe('fortnight');
    expect(view?.ariaLabel).toContain('every two weeks');
    expect(salaryLabel(job)).toBe('$3K–$4K / 2 wks');
  }
  expect(resolveSalary({ compUnit: 'biweekly', compMin: 3400 })?.headline).toBe('3.4K+');
  expect(resolveSalary({ compUnit: 'fortnight', salaryMin: 78000 })?.unit).toBe('year');
});

it('keeps source units on rates with API separators', () => {
  expect(resolveSalary({ compUnit: 'per_day', compMin: 300 })?.unit).toBe('day');
  expect(resolveSalary({ compUnit: 'per-month', compMin: 6000 })?.unit).toBe('month');
  expect(resolveSalary({ compUnit: 'P.A.', compMin: 50000 })?.unit).toBe('year');
});
