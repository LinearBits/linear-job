import { useState } from 'react';
import {
  ArrowLeftRightIcon,
  Building2Icon,
  EyeIcon,
  TrendingUpIcon,
  WalletIcon,
} from 'lucide-react';
import { Skeleton } from '@linearbits/design/components';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { MarketCard, NoteLine } from '@jobs/shell/market/marketUi';
import type { JobsStat } from '@jobs/design/components/JobsCommandRow';
import type { RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import {
  SALARY_CURRENCIES,
  titleMatchesSearch,
  titleSearchKey,
  type SalaryComparisonRow,
  type SalaryInsightsResponse,
} from './salaryInsightsApi';
import { SalaryHighlights } from './SalaryHighlights';
import { parsePayTarget, SalaryBandCard } from './SalaryBandCard';
import {
  ComparisonRows,
  dimensionRows,
  DistributionChart,
  formatAmount,
  formatChange,
  formatRange,
  formatSalary,
  hasAmount,
  HistoryChart,
  TitleExplorer,
} from './components/SalaryInsightsCharts';

export const SALARY_WINDOWS = [
  { value: '30', label: '30 days' },
  { value: '180', label: '6 months' },
  { value: '365', label: '1 year' },
] as const;

export type SalaryWindowValue = (typeof SALARY_WINDOWS)[number]['value'];
export const DEFAULT_SALARY_WINDOW: SalaryWindowValue = '180';

export function readWindow(raw: string | null): SalaryWindowValue {
  return SALARY_WINDOWS.find((option) => option.value === raw)?.value ?? DEFAULT_SALARY_WINDOW;
}

/**
 * The currencies this market actually has pay in (with range counts), plus
 * the selected one; the full list only before the server says what exists.
 */
export function currencyOptions(
  data: SalaryInsightsResponse | null,
  selected: string,
): { code: string; count: number | null }[] {
  const present = data?.currencies?.filter((entry) => entry.code && entry.count > 0) ?? [];
  if (present.length === 0) {
    return SALARY_CURRENCIES.map((code) => ({ code, count: null }));
  }
  const options = present.map((entry) => ({
    code: entry.code,
    count: entry.count as number | null,
  }));
  if (!options.some((option) => option.code === selected)) {
    options.unshift({ code: selected, count: 0 });
  }
  return options;
}

export function SalaryLoadingState({ preparing }: { preparing: boolean }) {
  return (
    <div className="space-y-2">
      <div
        className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]"
        role="status"
        aria-label={preparing ? 'Preparing salary figures' : 'Loading salary insights'}
      >
        <Skeleton className="h-80 rounded-xl" />
        <Skeleton className="h-80 rounded-xl" />
      </div>
      {preparing ? (
        <p
          className="text-center text-[length:var(--fs-sm,0.8125rem)] text-ink3"
          aria-live="polite"
        >
          Preparing pay figures for this market. The first look can take a few seconds.
        </p>
      ) : null}
    </div>
  );
}

export function sampleSizeOf(data: SalaryInsightsResponse): number {
  return data.sampleSize ?? data.distribution.reduce((sum, bin) => sum + bin.count, 0);
}

/** The KPI strip as quiet command-row stat pills. */
export function salaryStats(data: SalaryInsightsResponse): JobsStat[] {
  const windowLabel =
    SALARY_WINDOWS.find((option) => Number(option.value) === data.windowDays)?.label ??
    `${data.windowDays} days`;
  const stats: JobsStat[] = [
    {
      id: 'median',
      label: 'median',
      value: formatAmount(data.median, data.currency),
      hue: 'emerald',
      icon: WalletIcon,
      title: `${sampleSizeOf(data).toLocaleString()} complete ${sampleSizeOf(data) === 1 ? 'range' : 'ranges'}`,
    },
    {
      id: 'middle',
      label: 'middle 50%',
      value: formatRange(data.p25, data.p75, data.currency),
      hue: 'teal',
      icon: ArrowLeftRightIcon,
      title:
        hasAmount(data.p10) && hasAmount(data.p90)
          ? `P10 ${formatSalary(data.p10, data.currency)} · P90 ${formatSalary(data.p90, data.currency)}`
          : 'The realistic band: P25 to P75',
    },
  ];
  if (typeof data.changePercent90d === 'number') {
    stats.push({
      id: 'change',
      label: '90-day change',
      value: formatChange(data.changePercent90d),
      hue: data.changePercent90d >= 0 ? 'violet' : 'rose',
      icon: TrendingUpIcon,
      title: 'Median now vs. 90 days ago, comparable posts',
    });
  } else {
    stats.push({
      id: 'employers',
      label: 'employers',
      value: (data.companyCount ?? 0).toLocaleString(),
      hue: 'violet',
      icon: Building2Icon,
      title: `Companies behind these ranges, last ${windowLabel}`,
    });
  }
  stats.push({
    id: 'disclosed',
    label: 'disclose pay',
    value: `${data.coverage.toFixed(0)}%`,
    hue: 'sky',
    icon: EyeIcon,
    title: `${data.disclosed.toLocaleString()} of ${data.total.toLocaleString()} tracked postings list a ${data.currency} range`,
  });
  return stats;
}

const WORK_MODE_ORDER = ['remote', 'hybrid', 'on-site'] as const;
const SENIORITY_ORDER = [
  'intern',
  'entry',
  'junior',
  'mid',
  'senior',
  'staff',
  'lead',
  'principal',
  'manager',
  'director',
  'executive',
] as const;

export function SalaryInsightsBody({
  data,
  search,
  searching,
  role,
  onClear,
  onClearSearch,
}: {
  data: SalaryInsightsResponse;
  search: string;
  /** A new title search is on its way; `data.titles` still answer the last one. */
  searching: boolean;
  role: RoleCategory | null;
  onClear: () => void;
  onClearSearch: () => void;
}) {
  const { prefs, update } = useJobsUiPrefs();
  const saved = prefs.payTarget;
  const savedFor = (code: string) => (saved && saved.currency === code ? String(saved.amount) : '');
  const [targetComp, setTargetComp] = useState(() => savedFor(data.currency));
  // A new currency starts from the target saved in it (or an empty field).
  const [targetCurrency, setTargetCurrency] = useState(data.currency);
  if (targetCurrency !== data.currency) {
    setTargetCurrency(data.currency);
    setTargetComp(savedFor(data.currency));
  }
  const changeTarget = (value: string) => {
    setTargetComp(value);
    const amount = parsePayTarget(value);
    update((prev) => ({
      ...prev,
      payTarget: amount !== null ? { amount, currency: data.currency } : null,
    }));
  };
  const savedElsewhere =
    saved && saved.currency !== data.currency
      ? `${formatSalary(saved.amount, saved.currency)} ${saved.currency}`
      : null;
  const query = titleSearchKey(search);
  // The server searched every title; while a newer search is on its way the
  // last answer narrows at once to rows that still match.
  const visibleTitles: SalaryComparisonRow[] = data.titles.filter((row) =>
    titleMatchesSearch(row, query),
  );
  const windowLabel =
    SALARY_WINDOWS.find((option) => Number(option.value) === data.windowDays)?.label ??
    `${data.windowDays} days`;
  const sampleSize = sampleSizeOf(data);
  const historyPoints = data.history.filter(
    (point) => hasAmount(point.p25) && hasAmount(point.median) && hasAmount(point.p75),
  );
  const hasHistory = historyPoints.length >= 2;
  // Titles stay on screen whenever a search or role filter could change them;
  // with no title over the bar and nothing filtered, they join the one note.
  const showTitles = data.titles.length > 0 || Boolean(search.trim()) || Boolean(role);
  const workModes = dimensionRows(data.workModes, WORK_MODE_ORDER);
  const seniority = dimensionRows(data.seniority, SENIORITY_ORDER);
  const thin = [
    showTitles ? null : 'pay per job title',
    hasHistory ? null : 'the trend over time',
  ].filter((item): item is string => item !== null);
  const rules = data.methodology;

  return (
    <div className="min-w-0 space-y-3">
      {/* Wide screens: the title table beside your pay, then three short
          cards in a row, then seniority flowed into columns across the width,
          so no card stands next to a much taller one. */}
      {showTitles ? (
        <div className="grid min-w-0 items-stretch gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,21rem)]">
          <MarketCard
            title="What each job title pays"
            caption="Yearly middle 50% by posted title: best-supported first, then highest median."
          >
            <TitleExplorer
              data={data}
              titles={visibleTitles}
              search={search}
              searching={searching}
              role={role}
              onClear={onClear}
              onClearSearch={onClearSearch}
            />
          </MarketCard>
          <SalaryBandCard
            data={data}
            role={role}
            sampleSize={sampleSize}
            targetComp={targetComp}
            onTargetComp={changeTarget}
            savedElsewhere={savedElsewhere}
          />
        </div>
      ) : null}

      <div className="grid min-w-0 items-stretch gap-3 md:grid-cols-2 xl:grid-cols-3">
        {showTitles ? null : (
          <SalaryBandCard
            data={data}
            role={role}
            sampleSize={sampleSize}
            targetComp={targetComp}
            onTargetComp={changeTarget}
            savedElsewhere={savedElsewhere}
          />
        )}
        <MarketCard
          title="How pay is distributed"
          caption={`Share of ${sampleSize.toLocaleString()} complete ranges per pay bracket${data.excludedCount ? `; ${data.excludedCount.toLocaleString()} outliers left out` : ''}.`}
        >
          <DistributionChart bins={data.distribution} currency={data.currency} />
        </MarketCard>
        <MarketCard title="By work mode" caption="Yearly median and middle 50%.">
          <ComparisonRows rows={workModes} data={data} />
        </MarketCard>
        <SalaryHighlights data={data} titles={visibleTitles} />
        <MarketCard
          title="By seniority"
          caption="How yearly pay grows with scope."
          className="md:col-span-2 xl:col-span-3"
        >
          <ComparisonRows rows={seniority} data={data} columns />
        </MarketCard>
        {hasHistory ? (
          <MarketCard
            title="How the range is moving"
            caption={`Median and middle 50% over ${windowLabel}.`}
            className="md:col-span-2 xl:col-span-3"
          >
            <HistoryChart points={data.history} currency={data.currency} />
          </MarketCard>
        ) : null}
      </div>

      {thin.length > 0 ? (
        <NoteLine
          tone="neutral"
          title={`Not enough data yet for ${thin.join(' or ')}`}
          details={`A title needs ${rules?.minimumSampleSize ?? 5} ranges from ${rules?.minimumCompanyCount ?? 2}+ companies; a trend needs two snapshots. Everything above already uses every complete range.`}
        />
      ) : null}
    </div>
  );
}
