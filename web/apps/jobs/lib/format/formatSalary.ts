import { formatMoney } from './formatMoney';

type SalaryUnit = 'year' | 'month' | 'fortnight' | 'week' | 'day' | 'hour';

export interface SalaryInput {
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  /** Pay period the posting stated. `salaryMin/Max` are annualized; `compMin/Max` are as stated. */
  compUnit?: string | null;
  compMin?: number | null;
  compMax?: number | null;
}

export interface SalaryView {
  headline: string;
  min: number | null;
  max: number | null;
  mid: number | null;
  hasRange: boolean;
  currency: string | undefined;
  unit: SalaryUnit;
  /** "/ yr", "/ hr" … for the headline suffix. */
  unitShort: string;
  ariaLabel: string;
}

const UNIT_SHORT: Record<SalaryUnit, string> = {
  year: '/ yr',
  month: '/ mo',
  fortnight: '/ 2 wks',
  week: '/ wk',
  day: '/ day',
  hour: '/ hr',
};
const UNIT_WORD: Record<SalaryUnit, string> = {
  year: 'per year',
  month: 'per month',
  fortnight: 'every two weeks',
  week: 'per week',
  day: 'per day',
  hour: 'per hour',
};

function amount(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function normalizeUnit(unit: string | null | undefined): SalaryUnit | null {
  const u = (unit ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^(?:per\s+|\/\s*)/, '');
  if (
    ['year', 'years', 'yearly', 'annual', 'annually', 'annum', 'yr', 'yrs', 'p.a.', 'pa'].includes(
      u,
    )
  )
    return 'year';
  if (['month', 'months', 'monthly', 'mo', 'mos'].includes(u)) return 'month';
  if (
    [
      'fortnight',
      'fortnightly',
      'biweekly',
      'bi weekly',
      'every two weeks',
      'every 2 weeks',
    ].includes(u)
  )
    return 'fortnight';
  if (['week', 'weeks', 'weekly', 'wk', 'wks'].includes(u)) return 'week';
  if (['day', 'days', 'daily'].includes(u)) return 'day';
  if (['hour', 'hours', 'hourly', 'hr', 'hrs'].includes(u)) return 'hour';
  return null;
}

/**
 * One salary reading for every surface. A stated hourly/monthly rate is shown in
 * its own unit ("$45–60 / hr"), never as an annualized sum; amounts under 1,000
 * with no unit are treated as hourly rates.
 */
export function resolveSalary(job: SalaryInput): SalaryView | null {
  const statedUnit = normalizeUnit(job.compUnit);
  const useStated =
    statedUnit !== null && (amount(job.compMin) !== null || amount(job.compMax) !== null);
  const lo = amount(useStated ? job.compMin : job.salaryMin);
  const hi = amount(useStated ? job.compMax : job.salaryMax);
  if (lo == null && hi == null) return null;
  const unit: SalaryUnit = useStated
    ? statedUnit
    : !statedUnit && Math.max(lo ?? 0, hi ?? 0) < 1_000
      ? 'hour'
      : 'year';
  const currency = job.salaryCurrency?.trim() || undefined;
  const exact = (n: number) => formatMoney(n, currency, { compact: false, maxFractionDigits: 2 });
  const fmt = (n: number) => (unit === 'hour' ? exact(n) : formatMoney(n, currency));
  const word = UNIT_WORD[unit];
  const base = { currency, unit, unitShort: UNIT_SHORT[unit] };

  if (lo != null && hi != null) {
    const min = Math.min(lo, hi);
    const max = Math.max(lo, hi);
    const hasRange = min !== max;
    const mid = Number((min + (max - min) / 2).toFixed(2));
    const label = hasRange && fmt(min) === fmt(max) ? exact : fmt;
    const headline = hasRange ? `${label(min)}–${label(max)}` : fmt(min);
    return {
      ...base,
      headline,
      min,
      max,
      mid,
      hasRange,
      ariaLabel: hasRange
        ? `Compensation ${headline} ${word}, midpoint ${label(mid)}`
        : `Compensation ${headline} ${word}`,
    };
  }
  if (lo != null) {
    return {
      ...base,
      headline: `${fmt(lo)}+`,
      min: lo,
      max: null,
      mid: null,
      hasRange: false,
      ariaLabel: `Compensation from ${fmt(lo)} ${word}`,
    };
  }
  return {
    ...base,
    headline: `Up to ${fmt(hi!)}`,
    min: null,
    max: hi,
    mid: null,
    hasRange: false,
    ariaLabel: `Compensation up to ${fmt(hi!)} ${word}`,
  };
}

/** Compact one-line label: "$120K–150K", "$45–60/hr". */
export function salaryLabel(job: SalaryInput): string | null {
  const view = resolveSalary(job);
  if (!view) return null;
  if (view.unit === 'year') return view.headline;
  if (view.unit === 'fortnight') return `${view.headline} / 2 wks`;
  return `${view.headline}${view.unitShort.replace(' ', '')}`;
}

/** Format one amount in the salary's unit (for range-bar ticks). */
export function formatSalaryAmount(view: SalaryView, value: number): string {
  return formatMoney(
    value,
    view.currency,
    view.unit === 'hour' ? { compact: false, maxFractionDigits: 2 } : {},
  );
}
