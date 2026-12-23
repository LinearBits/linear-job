import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils/cn';
import { formatMoney } from '@jobs/lib/format';
import type { JobsPage } from '@jobs/shell/jobs/data/jobsApi';
import { DropdownHeader, DropdownList, DropdownOption, FilterDropdown } from './FilterDropdown';
import { normalizeSalaryBound, type JobsFilterState } from './jobsFilterConstants';

type Facets = NonNullable<JobsPage['facets']>;

/** Annual floors a seeker scans for; custom min/max sits under them. */
const PAY_FLOORS = [80_000, 100_000, 120_000, 150_000, 200_000, 250_000];
/** Hourly floors for contract, part-time, and gig searches ($/hr). */
const HOURLY_FLOORS = [40, 60, 75, 100, 125, 150];

export function payValueLabel(filter: JobsFilterState): string | null {
  const { salaryMin: min, salaryMax: max, salaryCurrency: currency, payPeriod, payUnit } = filter;
  if (payPeriod === 'hour') {
    const sym = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
    if (min != null && max != null) return `${sym}${min}–${sym}${max}/hr`;
    if (min != null) return `${sym}${min}+/hr`;
    if (max != null) return `Up to ${sym}${max}/hr`;
    if (payUnit === 'hour') return 'Hourly';
    return currency ? `Hourly · ${currency}` : null;
  }
  const money = (n: number) => formatMoney(n, currency || 'USD');
  if (min != null && max != null) return `${money(min)}–${money(max)}`;
  if (min != null) return `${money(min)}+`;
  if (max != null) return `Up to ${money(max)}`;
  if (payUnit === 'hour') return 'Hourly';
  return currency ? `Pay in ${currency}` : null;
}

/** A typed range kept low-to-high, so a reversed min/max never filters to nothing. */
function orderedPay(
  min: number | null,
  max: number | null,
): Pick<JobsFilterState, 'salaryMin' | 'salaryMax'> {
  return min != null && max != null && min > max
    ? { salaryMin: max, salaryMax: min }
    : { salaryMin: min, salaryMax: max };
}

function MoneyInput({
  value,
  onCommit,
  ariaLabel,
  placeholder,
  step = '5000',
}: {
  value: number | null;
  onCommit: (value: number | null) => void;
  ariaLabel: string;
  placeholder: string;
  step?: string;
}) {
  const [draft, setDraft] = useState(value == null ? '' : String(value));
  useEffect(() => setDraft(value == null ? '' : String(value)), [value]);
  const commit = () => {
    const trimmed = draft.trim();
    const parsed = trimmed === '' ? null : Number(trimmed);
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0)) {
      setDraft(value == null ? '' : String(value));
      return;
    }
    const next = normalizeSalaryBound(parsed);
    setDraft(next == null ? '' : String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <input
      type="number"
      min="0"
      step={step}
      inputMode="numeric"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        }
      }}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className="h-8 w-full min-w-0 rounded-lg border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] tabular-nums text-ink outline-none transition placeholder:text-ink3 focus:border-[var(--jh-line)] focus:ring-2 focus:ring-[var(--jh-glow)]"
    />
  );
}

export function JobsFilterPayDropdown({
  filter,
  facets,
  payValue,
  set,
}: {
  filter: JobsFilterState;
  facets: Facets;
  payValue: string | null;
  set: (patch: Partial<JobsFilterState>) => void;
}) {
  const payPeriod = filter.payPeriod === 'hour' ? 'hour' : 'year';
  const currencies = Array.from(
    new Set([
      'USD',
      ...facets.salaryCurrencies,
      ...(filter.salaryCurrency ? [filter.salaryCurrency] : []),
    ]),
  ).sort();

  return (
    <FilterDropdown
      label="Pay"
      value={payValue}
      active={payValue != null}
      width={296}
      onClear={() =>
        set({
          salaryMin: null,
          salaryMax: null,
          salaryCurrency: '',
          payPeriod: undefined,
          payUnit: undefined,
        })
      }
    >
      {(close) => (
        <>
          <DropdownHeader
            title={payPeriod === 'hour' ? 'Hourly rate ($/hr)' : 'Annual pay'}
            onClear={
              payValue != null
                ? () =>
                    set({
                      salaryMin: null,
                      salaryMax: null,
                      salaryCurrency: '',
                      payPeriod: undefined,
                      payUnit: undefined,
                    })
                : undefined
            }
          />
          <div
            role="group"
            aria-label="Pay period"
            className="mx-3 mb-1.5 grid grid-cols-2 gap-1 rounded-lg bg-panel2 p-0.5"
          >
            {(
              [
                { value: 'year', label: 'Yearly' },
                { value: 'hour', label: 'Hourly ($/hr)' },
              ] as const
            ).map((opt) => (
              <button
                tabIndex={0}
                key={opt.value}
                type="button"
                aria-pressed={payPeriod === opt.value}
                onClick={() =>
                  set({
                    payPeriod: opt.value === 'hour' ? 'hour' : undefined,
                    salaryMin: null,
                    salaryMax: null,
                  })
                }
                className={cn(
                  'h-7 rounded-md text-[length:var(--fs-xs)] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                  payPeriod === opt.value
                    ? 'bg-panel text-ink shadow-xs'
                    : 'text-ink3 hover:text-ink',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <DropdownList ariaLabel="Minimum pay" className="grid grid-cols-2 gap-1">
            {(payPeriod === 'hour' ? HOURLY_FLOORS : PAY_FLOORS).map((floor) => (
              <DropdownOption
                key={floor}
                selected={filter.salaryMin === floor && filter.salaryMax == null}
                label={
                  payPeriod === 'hour'
                    ? `${filter.salaryCurrency === 'EUR' ? '€' : filter.salaryCurrency === 'GBP' ? '£' : '$'}${floor}+/hr`
                    : `${formatMoney(floor, filter.salaryCurrency || 'USD')}+`
                }
                onSelect={() => {
                  set({
                    salaryMin: floor,
                    salaryMax: null,
                    ...(payPeriod === 'hour' ? { payPeriod: 'hour' } : {}),
                  });
                  close();
                }}
              />
            ))}
          </DropdownList>
          <div className="border-t border-edge/70 px-3 pt-2">
            <label className="flex cursor-pointer items-center gap-2 text-[length:var(--fs-xs)] text-ink2">
              <input
                type="checkbox"
                checked={filter.payUnit === 'hour'}
                onChange={(event) =>
                  set({
                    payUnit: event.target.checked ? 'hour' : undefined,
                    ...(event.target.checked && payPeriod !== 'hour'
                      ? { payPeriod: 'hour', salaryMin: null, salaryMax: null }
                      : {}),
                  })
                }
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              Hourly-posted roles only
            </label>
          </div>
          <div className="grid grid-cols-[1fr_1fr_4.75rem] items-center gap-1.5 px-3 py-2.5">
            <MoneyInput
              value={filter.salaryMin}
              onCommit={(salaryMin) => set(orderedPay(salaryMin, filter.salaryMax))}
              ariaLabel="Pay from"
              placeholder={payPeriod === 'hour' ? 'Min /hr' : 'Min'}
              step={payPeriod === 'hour' ? '5' : '5000'}
            />
            <MoneyInput
              value={filter.salaryMax}
              onCommit={(salaryMax) => set(orderedPay(filter.salaryMin, salaryMax))}
              ariaLabel="Pay up to"
              placeholder={payPeriod === 'hour' ? 'Max /hr' : 'Max'}
              step={payPeriod === 'hour' ? '5' : '5000'}
            />
            <select
              value={filter.salaryCurrency}
              onChange={(event) => set({ salaryCurrency: event.target.value })}
              aria-label="Pay currency"
              className="h-8 rounded-lg border border-edge bg-panel px-1.5 text-[length:var(--fs-xs)] text-ink outline-none focus:border-[var(--jh-line)] focus:ring-2 focus:ring-[var(--jh-glow)]"
            >
              <option value="">Any</option>
              {currencies.map((currency) => (
                <option key={currency} value={currency}>
                  {currency}
                </option>
              ))}
            </select>
          </div>
          <p className="px-3.5 pb-2.5 text-[length:var(--fs-xs)] leading-5 text-ink3">
            {payPeriod === 'hour'
              ? 'Hourly filters compare against both hourly rates and annualized salaries (2,080 hrs/yr).'
              : 'Hourly and monthly pay is compared as a yearly figure.'}
          </p>
        </>
      )}
    </FilterDropdown>
  );
}
