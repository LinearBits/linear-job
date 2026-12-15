import { useId, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, TrendingDown, TrendingUp } from 'lucide-react';
import { Chip, Tooltip } from '@linearbits/design/components';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { Button } from '@/components/shared/formControls';
import { cn } from '@/lib/utils/cn';
import { formatMoney } from '@jobs/lib/format';
import { jobSearchPath } from '@jobs/shell/market/marketPaths';
import { trackMarket } from '@jobs/shell/market/marketAnalytics';
import { RangeMeter } from '@jobs/shell/market/marketUi';
import type { RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import type {
  SalaryComparisonRow,
  SalaryConfidence,
  SalaryDistributionBin,
  SalaryHistoryPoint,
  SalaryInsightsResponse,
} from '../salaryInsightsApi';
import { plural } from '@/lib/utils/plural';

export function formatSalary(value: number, currency: string): string {
  return formatMoney(value, currency, { maxFractionDigits: 0 });
}

export function hasAmount(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function formatAmount(value: number | null | undefined, currency: string): string {
  return hasAmount(value) ? formatSalary(value, currency) : '—';
}

export function formatRange(
  low: number | null | undefined,
  high: number | null | undefined,
  currency: string,
): string {
  if (!hasAmount(low) && !hasAmount(high)) return '—';
  // A one-sided band must not read like a point value.
  if (!hasAmount(low)) return `up to ${formatAmount(high, currency)}`;
  if (!hasAmount(high)) return `${formatAmount(low, currency)}+`;
  return `${formatSalary(low, currency)} – ${formatSalary(high, currency)}`;
}

/** "+2.4%", "-1.1%", and "0.0%" for anything that rounds flat (never "-0.0%"). */
export function formatChange(value: number): string {
  const rounded = Number.isFinite(value) ? Math.round(value * 10) / 10 : 0;
  if (rounded === 0) return '0.0%';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}%`;
}

const countText = (count: number, one: string, many: string) =>
  `${count.toLocaleString()} ${plural(count, one, many)}`;

/** "12 ranges · 4 companies", singular where it should be. */
function evidenceLine(row: SalaryComparisonRow): string {
  return `${countText(row.sampleSize, 'range', 'ranges')}${row.companyCount ? ` · ${countText(row.companyCount, 'company', 'companies')}` : ''}`;
}

function formatSnapshotDate(value: string): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return value;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(timestamp);
}

/**
 * Search drill-down for a salary row: the title, its role when known, and the
 * row's middle-50% band as the pay filter. An in-router path, never a reload.
 */
function salaryJobsPath(
  row: SalaryComparisonRow,
  currency: string,
  role: RoleCategory | null,
): string {
  return jobSearchPath({
    q: row.label,
    role: row.roleCategory ?? role,
    salaryCurrency: currency,
    salaryMin: hasAmount(row.p25) ? Math.round(row.p25) : null,
    salaryMax: hasAmount(row.p75) ? Math.round(row.p75) : null,
    sort: 'salary',
  });
}

/** Mirrors `salaryConfidence` in jobhub/jobs/salary_insights_models.go. */
export const CONFIDENCE_RULES: Readonly<Record<SalaryConfidence, string>> = {
  high: '30+ complete ranges from 10+ companies',
  medium: '10+ complete ranges from 4+ companies',
  low: '5+ complete ranges from 2+ companies',
  insufficient: 'Fewer than 5 ranges or 2 companies — no figures published',
};

/** Table order: the best-supported titles first. */
const CONFIDENCE_RANK: Readonly<Record<SalaryConfidence, number>> = {
  high: 0,
  medium: 1,
  low: 2,
  insufficient: 3,
};

const CONFIDENCE_TONE = {
  high: 'good',
  medium: 'warn',
  low: 'accent',
  insufficient: 'muted',
} as const;

function ConfidenceBadge({ confidence }: { confidence: SalaryConfidence }) {
  return (
    <Tooltip label={CONFIDENCE_RULES[confidence]}>
      <Chip tone={CONFIDENCE_TONE[confidence]} icon={null}>
        {confidence.charAt(0).toUpperCase()}
        {confidence.slice(1)} confidence
      </Chip>
    </Tooltip>
  );
}

export function TrendValue({ value }: { value: number }) {
  const flat = Math.round(value * 10) === 0;
  const positive = value > 0;
  const Icon = positive ? TrendingUp : TrendingDown;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 font-semibold tabular-nums',
        flat ? 'text-ink3' : positive ? 'text-good' : 'text-bad',
      )}
    >
      {flat ? null : <Icon className="size-3.5" aria-hidden />}
      {formatChange(value)}
    </span>
  );
}

/** P10–P90 strip: neutral track and middle 50%, the median marked in the accent. */
export function MarketBand({ data }: { data: SalaryInsightsResponse }) {
  if (
    !hasAmount(data.p10) ||
    !hasAmount(data.p25) ||
    !hasAmount(data.median) ||
    !hasAmount(data.p75) ||
    !hasAmount(data.p90)
  ) {
    const rules = data.methodology;
    return (
      <p className="mt-1 text-[length:var(--fs-xs,0.75rem)] leading-snug text-ink3">
        The percentile range is still forming: it needs {rules?.minimumSampleSize ?? 5} complete
        ranges from {rules?.minimumCompanyCount ?? 2} companies.
      </p>
    );
  }

  const span = Math.max(1, data.p90 - data.p10);
  const middleLeft = ((data.p25 - data.p10) / span) * 100;
  const middleWidth = ((data.p75 - data.p25) / span) * 100;
  const medianLeft = ((data.median - data.p10) / span) * 100;

  return (
    <svg
      role="img"
      aria-label={`Salary range from ${formatSalary(data.p10, data.currency)} at the 10th percentile to ${formatSalary(data.p90, data.currency)} at the 90th; middle 50% ${formatSalary(data.p25, data.currency)} to ${formatSalary(data.p75, data.currency)}; median ${formatSalary(data.median, data.currency)}`}
      viewBox="0 0 100 12"
      preserveAspectRatio="none"
      className="mt-1 h-3 w-full text-ink3"
    >
      <rect x="0" y="4.5" width="100" height="3" rx="1.5" fill="currentColor" opacity="0.15" />
      <rect
        x={middleLeft}
        y="4"
        width={Math.max(1, middleWidth)}
        height="4"
        rx="2"
        fill="currentColor"
        opacity="0.5"
      />
      <rect
        x={Math.min(98.8, Math.max(0, medianLeft - 0.6))}
        y="1"
        width="1.2"
        height="10"
        rx="0.6"
        className="fill-accent"
      />
    </svg>
  );
}

/**
 * The axis label under one bar: the bracket's lower bound, with the open-ended
 * tails as "<$119K" and "$261K+", so eight labels fit a card without being
 * cut to "$119K-…". The full range stays in `binLabel` for screen readers.
 */
function binTick(
  bin: SalaryDistributionBin,
  index: number,
  count: number,
  currency: string,
): string {
  const lowerBound = bin.min ?? bin.lower;
  const upperBound = bin.max ?? bin.upper;
  if (index === 0 && hasAmount(upperBound) && count > 1)
    return `<${formatSalary(upperBound, currency)}`;
  if (index === count - 1 && hasAmount(lowerBound) && count > 1) {
    return `${formatSalary(lowerBound, currency)}+`;
  }
  if (hasAmount(lowerBound)) return formatSalary(lowerBound, currency);
  return binLabel(bin, currency);
}

function binLabel(bin: SalaryDistributionBin, currency: string): string {
  const lowerBound = bin.min ?? bin.lower;
  const upperBound = bin.max ?? bin.upper;
  // The server's own label is raw digits ("52000–114375"); format the numeric
  // bounds whenever they exist and fall back to a label only without them.
  if (!hasAmount(lowerBound) && !hasAmount(upperBound)) return bin.label ?? '';
  const lower = lowerBound ?? 0;
  const upper = upperBound ?? lower;
  // A first bin that starts at zero reads "below the upper bound".
  if (lower === 0) return `<${formatSalary(upper, currency)}`;
  return `${formatSalary(lower, currency)}–${formatSalary(upper, currency)}`;
}

/**
 * Whole-number shares that add up to exactly 100 (largest remainder; ties go
 * to the bigger bin), so the printed percentages never sum to 99 or 101.
 */
function shares(counts: readonly number[]): number[] {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total <= 0) return counts.map(() => 0);
  const raw = counts.map((count) => (count * 100) / total);
  const floors = raw.map(Math.floor);
  let left = 100 - floors.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, rest: value - Math.floor(value), count: counts[index] ?? 0 }))
    .sort((a, b) => b.rest - a.rest || b.count - a.count || a.index - b.index);
  for (const { index } of order) {
    if (left <= 0) break;
    floors[index] = (floors[index] ?? 0) + 1;
    left -= 1;
  }
  return floors;
}

export function DistributionChart({
  bins,
  currency,
}: {
  bins: SalaryDistributionBin[];
  currency: string;
}) {
  const titleId = useId();
  if (bins.length === 0) {
    return (
      <p className="py-5 text-center text-[length:var(--fs-sm,0.8125rem)] text-ink3" role="status">
        Not enough distribution data for this market yet.
      </p>
    );
  }

  const max = Math.max(1, ...bins.map((bin) => bin.count));
  const binShares = shares(bins.map((bin) => bin.count));

  return (
    <figure aria-labelledby={titleId}>
      <figcaption id={titleId} className="sr-only">
        Distribution of disclosed annual salaries
      </figcaption>
      <ol
        className="grid h-40 items-end gap-1"
        style={{ gridTemplateColumns: `repeat(${bins.length}, minmax(0, 1fr))` }}
      >
        {bins.map((bin, index) => {
          const label = binLabel(bin, currency);
          const share = binShares[index] ?? 0;
          return (
            <li
              key={bin.key ?? `${bin.min ?? bin.lower}-${bin.max ?? bin.upper}`}
              className="flex h-full min-w-0 flex-col justify-end"
              title={`${label}: ${share}% of ranges`}
            >
              <span className="sr-only">
                {`${label}: ${countText(bin.count, 'posting', 'postings')}, ${share}%`}
              </span>
              <span
                aria-hidden
                className={cn(
                  'mb-1 text-center text-[length:var(--fs-2xs,0.6875rem)] tabular-nums',
                  bin.count === max ? 'font-semibold text-ink' : 'text-ink3',
                )}
              >
                {share}%
              </span>
              <span
                aria-hidden
                className={cn(
                  'min-h-1.5 rounded-t-[3px] transition-colors',
                  bin.count === max ? 'bg-accent' : 'bg-ink3/30',
                )}
                style={{ height: `${Math.max(6, (bin.count / max) * 104)}px` }}
              />
              <span
                aria-hidden
                className="mt-1 truncate border-t border-[var(--jobs-hairline)] pt-1 text-center text-[length:var(--fs-2xs,0.6875rem)] tabular-nums text-ink3"
              >
                {binTick(bin, index, bins.length, currency)}
              </span>
            </li>
          );
        })}
      </ol>
      <p aria-hidden className="mt-1.5 text-center text-[length:var(--fs-2xs,0.6875rem)] text-ink3">
        Yearly pay (each posting’s range midpoint) · bar height = share of ranges
      </p>
    </figure>
  );
}

const GRID_RATIOS = [0.2, 0.5, 0.8] as const;

export function HistoryChart({
  points,
  currency,
}: {
  points: SalaryHistoryPoint[];
  currency: string;
}) {
  const titleId = useId();
  const chartPoints = points.filter(
    (point): point is SalaryHistoryPoint & { p25: number; median: number; p75: number } =>
      hasAmount(point.p25) && hasAmount(point.median) && hasAmount(point.p75),
  );
  if (chartPoints.length < 2) {
    return (
      <p className="py-5 text-center text-[length:var(--fs-sm,0.8125rem)] text-ink3" role="status">
        A trend will appear after two historical snapshots.
      </p>
    );
  }

  const width = 720;
  const height = 150;
  const padX = 12;
  const padLeft = 12;
  const padY = 18;
  const values = chartPoints.flatMap((point) => [point.p25, point.p75]);
  const min = Math.min(...values) * 0.94;
  const max = Math.max(...values) * 1.04;
  // Snapshots are placed by date, so a gap in the history reads as a gap.
  const times = chartPoints.map((point, index) => {
    const time = Date.parse(point.date);
    return Number.isFinite(time) ? time : index;
  });
  const firstTime = times[0] ?? 0;
  const timeSpan = Math.max(1, (times[times.length - 1] ?? 0) - firstTime);
  const x = (index: number) =>
    padLeft + (((times[index] ?? firstTime) - firstTime) / timeSpan) * (width - padLeft - padX);
  const y = (value: number) =>
    height - padY - ((value - min) / Math.max(1, max - min)) * (height - padY * 2);
  const medianPoints = chartPoints
    .map((point, index) => `${x(index)},${y(point.median)}`)
    .join(' ');
  const bandPoints = [
    ...chartPoints.map((point, index) => `${x(index)},${y(point.p75)}`),
    ...chartPoints.map((point, index) => `${x(index)},${y(point.p25)}`).reverse(),
  ].join(' ');
  const first = chartPoints[0];
  const last = chartPoints[chartPoints.length - 1];

  return (
    <figure aria-labelledby={titleId}>
      <figcaption id={titleId} className="sr-only">
        Median salary and middle fifty percent over time
      </figcaption>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
        {/* The y axis as text beside the plot, so its labels keep their size
            however narrow the chart gets (an SVG label would scale with it). */}
        <div
          aria-hidden
          className="relative text-right text-[length:var(--fs-2xs,0.6875rem)] tabular-nums text-ink3"
        >
          <span className="invisible block whitespace-nowrap">
            {formatSalary(Math.round(max), currency)}
          </span>
          {GRID_RATIOS.map((ratio) => {
            const gridY = padY + ratio * (height - padY * 2);
            const value = min + (1 - (gridY - padY) / (height - padY * 2)) * (max - min);
            return (
              <span
                key={ratio}
                className="absolute right-0 -translate-y-1/2 whitespace-nowrap"
                style={{ top: `${(gridY / height) * 100}%` }}
              >
                {formatSalary(Math.round(value), currency)}
              </span>
            );
          })}
        </div>
        {/* A fixed-height plot that stretches to the card: lines keep their
            weight (non-scaling strokes) and the snapshot dots are HTML, so
            nothing turns into an ellipse on a wide card or a sliver on a phone. */}
        <div className="relative h-32 sm:h-40">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full overflow-visible"
            role="img"
            aria-label={`Median salary moved from ${first ? formatSalary(first.median, currency) : 'unknown'} on ${first ? formatSnapshotDate(first.date) : ''} to ${last ? formatSalary(last.median, currency) : 'unknown'} on ${last ? formatSnapshotDate(last.date) : ''}`}
          >
            {GRID_RATIOS.map((ratio) => {
              const gridY = padY + ratio * (height - padY * 2);
              return (
                <line
                  key={ratio}
                  x1={padLeft}
                  x2={width - padX}
                  y1={gridY}
                  y2={gridY}
                  stroke="currentColor"
                  className="text-edge"
                  strokeDasharray="4 6"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
            <polygon points={bandPoints} className="fill-ink3/15" />
            <polyline
              points={medianPoints}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className="text-accent"
            />
          </svg>
          {chartPoints.map((point, index) => {
            const latest = index === chartPoints.length - 1;
            return (
              <span
                key={point.date}
                aria-hidden
                className={cn(
                  'absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent',
                  latest ? 'size-2.5 ring-2 ring-[var(--surface)]' : 'size-1.5',
                )}
                style={{
                  left: `${(x(index) / width) * 100}%`,
                  top: `${(y(point.median) / height) * 100}%`,
                }}
              />
            );
          })}
        </div>
      </div>
      <div className="mt-1 flex items-center justify-between gap-3 text-[length:var(--fs-xs,0.75rem)] text-ink3">
        <span>{first ? formatSnapshotDate(first.date) : ''}</span>
        <span className="inline-flex items-center gap-2">
          <span aria-hidden className="h-2 w-3 rounded-sm bg-ink3/15" />
          Middle 50%
          <span aria-hidden className="h-0.5 w-3 rounded-full bg-accent" />
          Median
        </span>
        <span>{last ? formatSnapshotDate(last.date) : ''}</span>
      </div>
      <table className="sr-only">
        <caption>Salary snapshots</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Median</th>
            <th scope="col">Middle 50%</th>
            <th scope="col">Ranges</th>
          </tr>
        </thead>
        <tbody>
          {chartPoints.map((point) => (
            <tr key={point.date}>
              <th scope="row">{formatSnapshotDate(point.date)}</th>
              <td>{formatSalary(point.median, currency)}</td>
              <td>{formatRange(point.p25, point.p75, currency)}</td>
              <td>{point.sampleSize.toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/**
 * One work-mode or seniority group on a single compact row: name and evidence,
 * its middle 50% on the card's shared scale, and the median. "High confidence"
 * is the norm here, so only a weaker group carries a badge.
 */
function ComparisonBand({
  row,
  domainMin,
  domainMax,
  currency,
}: {
  row: SalaryComparisonRow;
  domainMin: number;
  domainMax: number;
  currency: string;
}) {
  const span = Math.max(1, domainMax - domainMin);
  const hasRange = hasAmount(row.p25) && hasAmount(row.median) && hasAmount(row.p75);
  const p25 = hasAmount(row.p25) ? row.p25 : domainMin;
  const p75 = hasAmount(row.p75) ? row.p75 : domainMin;
  const rowMedian = hasAmount(row.median) ? row.median : domainMin;
  const left = hasRange ? Math.max(0, Math.min(100, ((p25 - domainMin) / span) * 100)) : 0;
  const right = hasRange ? Math.max(left, Math.min(100, ((p75 - domainMin) / span) * 100)) : 0;
  const median = hasRange
    ? Math.max(left, Math.min(right, ((rowMedian - domainMin) / span) * 100))
    : 0;

  return (
    <div className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_auto] items-center gap-x-3 py-2 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <p
          className="truncate text-[length:var(--fs-sm,0.8125rem)] font-medium text-ink"
          title={row.label}
        >
          {row.label}
        </p>
        <p
          className="truncate text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink3"
          title={evidenceLine(row)}
        >
          {countText(row.sampleSize, 'range', 'ranges')}
          {row.companyCount ? (
            <span className="sr-only">
              {` from ${countText(row.companyCount, 'company', 'companies')}`}
            </span>
          ) : null}
        </p>
        {row.confidence !== 'high' ? (
          <div className="mt-0.5">
            <ConfidenceBadge confidence={row.confidence} />
          </div>
        ) : null}
      </div>
      {hasRange ? (
        <div className="min-w-0">
          <div
            role="img"
            aria-label={`${row.label}: ${formatSalary(p25, currency)} to ${formatSalary(p75, currency)}, median ${formatSalary(rowMedian, currency)}`}
          >
            <RangeMeter from={left} to={right} mark={median} />
          </div>
          <div
            aria-hidden
            className="mt-0.5 flex justify-between gap-1 text-[length:var(--fs-2xs,0.6875rem)] tabular-nums text-ink3"
          >
            <span>{formatSalary(p25, currency)}</span>
            <span>{formatSalary(p75, currency)}</span>
          </div>
        </div>
      ) : (
        <p className="text-[length:var(--fs-xs,0.75rem)] text-ink3">Not enough complete ranges</p>
      )}
      <div className="text-right">
        <p className="text-[length:var(--fs-sm,0.8125rem)] font-semibold tabular-nums text-ink">
          {formatAmount(row.median, currency)}
          <span className="sr-only"> median a year</span>
        </p>
        {row.changePercent90d != null ? (
          <span className="text-[length:var(--fs-xs,0.75rem)]">
            <TrendValue value={row.changePercent90d} />
          </span>
        ) : null}
      </div>
    </div>
  );
}

const DIMENSION_LABELS: Readonly<Record<string, string>> = {
  remote: 'Remote',
  hybrid: 'Hybrid',
  'on-site': 'On-site',
  onsite: 'On-site',
  intern: 'Intern',
  internship: 'Intern',
  entry: 'Entry level',
  junior: 'Junior',
  mid: 'Mid level',
  senior: 'Senior',
  staff: 'Staff',
  lead: 'Lead',
  principal: 'Principal',
  manager: 'Manager',
  director: 'Director',
  executive: 'Executive',
  unspecified: 'Not stated',
};

/**
 * Work-mode and seniority rows in reading order with clean labels: known keys
 * keep `order`, the unknown "unspecified" bucket goes last as "Not stated".
 */
export function dimensionRows(
  rows: readonly SalaryComparisonRow[],
  order: readonly string[],
): SalaryComparisonRow[] {
  const rank = (key: string) => {
    if (key === 'unspecified') return Number.MAX_SAFE_INTEGER;
    const index = order.indexOf(key);
    return index === -1 ? order.length : index;
  };
  return rows
    .map((row) => ({ ...row, label: DIMENSION_LABELS[row.key] ?? row.label }))
    .sort((a, b) => rank(a.key) - rank(b.key) || b.sampleSize - a.sampleSize);
}

export function ComparisonRows({
  rows,
  data,
  columns = false,
}: {
  rows: SalaryComparisonRow[];
  data: SalaryInsightsResponse;
  /** Flow the rows into two or three columns, for a long list on a wide card. */
  columns?: boolean;
}) {
  const domainValues = [data.p10, data.p90, ...rows.flatMap((row) => [row.p25, row.p75])].filter(
    hasAmount,
  );
  const domainMin = domainValues.length > 0 ? Math.min(...domainValues) : 0;
  const domainMax = domainValues.length > 0 ? Math.max(...domainValues) : 1;

  if (rows.length === 0) {
    return (
      <p className="py-4 text-center text-[length:var(--fs-sm,0.8125rem)] text-ink3">
        Not enough evidence for this comparison yet.
      </p>
    );
  }
  return (
    <div
      className={
        columns
          ? 'grid gap-x-8 md:grid-cols-2 xl:grid-cols-3 [&>*]:border-b [&>*]:border-[var(--jobs-hairline)] [&>*]:!py-2'
          : 'divide-y divide-[var(--jobs-hairline)]'
      }
    >
      {rows.map((row) => (
        <ComparisonBand
          key={row.key}
          row={row}
          domainMin={domainMin}
          domainMax={domainMax}
          currency={data.currency}
        />
      ))}
    </div>
  );
}

function ViewJobsLink({
  row,
  currency,
  role,
  children,
  className,
}: {
  row: SalaryComparisonRow;
  currency: string;
  role: RoleCategory | null;
  children: ReactNode;
  className: string;
}) {
  return (
    <Link
      to={salaryJobsPath(row, currency, role)}
      onClick={() => trackMarket('salary_jobs')}
      aria-label={`View ${row.label} jobs paying ${formatRange(row.p25, row.p75, currency)}`}
      className={className}
    >
      {children}
      <ArrowUpRight className="size-3.5" aria-hidden />
    </Link>
  );
}

/** One line under a search: how many titles matched, and how many show. */
function SearchSummary({
  data,
  shown,
  searching,
}: {
  data: SalaryInsightsResponse;
  shown: number;
  searching: boolean;
}) {
  let text = '';
  if (searching) {
    text = 'Searching every title in this market…';
  } else if (data.titleQuery && typeof data.titleMatches === 'number' && data.titleMatches > 0) {
    text =
      data.titleMatches > shown
        ? `${countText(data.titleMatches, 'title matches', 'titles match')}; showing the ${shown.toLocaleString()} with the most ranges. Add a word to narrow it.`
        : `${countText(data.titleMatches, 'title matches', 'titles match')}.`;
  }
  return (
    <p
      className="mb-2 min-h-[1.25rem] text-[length:var(--fs-xs,0.75rem)] text-ink3"
      role="status"
      aria-live="polite"
    >
      {text}
    </p>
  );
}

export function TitleExplorer({
  data,
  titles,
  search,
  searching = false,
  role,
  onClear,
  onClearSearch,
}: {
  data: SalaryInsightsResponse;
  /** The title rows to list: the server's answer to `search`. */
  titles: readonly SalaryComparisonRow[];
  search: string;
  /** A newer search is on its way to the server. */
  searching?: boolean;
  role: RoleCategory | null;
  onClear: () => void;
  onClearSearch: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const searched = search.trim();
  const rows = useMemo(
    () =>
      [...titles].sort((left, right) => {
        // A five-range title must not lead the table on its median alone:
        // better-supported titles come first, then the highest median.
        const tier = CONFIDENCE_RANK[left.confidence] - CONFIDENCE_RANK[right.confidence];
        if (tier !== 0) return tier;
        const leftMedian = hasAmount(left.median) ? left.median : Number.NEGATIVE_INFINITY;
        const rightMedian = hasAmount(right.median) ? right.median : Number.NEGATIVE_INFINITY;
        return rightMedian - leftMedian;
      }),
    [titles],
  );
  const canCollapse = rows.length > 6 && searched === '';
  // A column of dashes says nothing: the 90-day change shows once any title has one.
  const showChange = rows.some((row) => typeof row.changePercent90d === 'number');
  const visibleRows = canCollapse && !expanded ? rows.slice(0, 6) : rows;
  const summary = searched ? (
    <SearchSummary data={data} shown={rows.length} searching={searching} />
  ) : null;

  if (rows.length === 0 && data.titles.length === 0 && !searched && !role) {
    // Nothing filtered away: no title has enough comparable ranges yet.
    const samples = data.methodology?.minimumSampleSize ?? 5;
    const companies = data.methodology?.minimumCompanyCount ?? 2;
    return (
      <JobsEmptyState
        compact
        art="search"
        title="Not enough ranges per title yet"
        hint={`A title gets a row once ${samples} postings from ${companies} or more companies disclose pay. The market band and distribution already use every disclosed range.`}
      />
    );
  }

  if (rows.length === 0 && searched && searching) {
    return summary;
  }

  if (rows.length === 0 && searched) {
    return (
      <>
        {summary}
        <JobsEmptyState
          compact
          art="search"
          title={`No titles match “${searched}”`}
          hint="A title appears once a posting in this market lists a full pay range. Try fewer or different words."
          actions={
            <Button variant="ghost" size="sm" onClick={onClearSearch}>
              Clear search
            </Button>
          }
        />
      </>
    );
  }

  if (rows.length === 0) {
    return (
      <JobsEmptyState
        compact
        art="search"
        title="No matching job titles"
        hint="Try a broader title, or clear the filters to see every tech title."
        actions={
          <Button variant="ghost" size="sm" onClick={onClear}>
            Clear filters
          </Button>
        }
      />
    );
  }

  return (
    <>
      {summary}
      <div
        className={cn(
          '-mx-1 hidden overflow-x-auto lg:block',
          searching && 'opacity-60 transition-opacity motion-reduce:transition-none',
        )}
        aria-busy={searching || undefined}
      >
        <table className="w-full border-separate border-spacing-0 text-left">
          <caption className="sr-only">Pay by job title, highest median first</caption>
          <thead>
            <tr className="text-[length:var(--fs-xs,0.75rem)] font-medium text-ink3 [&>th]:border-b [&>th]:border-[var(--jobs-hairline)] [&>th]:pb-2">
              <th scope="col" className="pl-2 pr-3">
                Job title
              </th>
              <th scope="col" className="px-2 text-right">
                Middle 50%
              </th>
              <th scope="col" className="px-2 text-right">
                Median <span className="font-normal">/yr</span>
              </th>
              {showChange ? (
                <th scope="col" className="px-2 text-right">
                  90 days
                </th>
              ) : null}
              <th scope="col" className="px-3">
                Evidence
              </th>
              <th scope="col" className="pl-2 pr-2 text-right">
                <span className="sr-only">Open roles</span>
              </th>
            </tr>
          </thead>
          <tbody className="[&>tr:not(:last-child)>*]:border-b [&>tr>*]:border-[var(--jobs-hairline)]">
            {visibleRows.map((row) => (
              <tr key={row.key} className="jobs-row">
                <th
                  scope="row"
                  className="py-2 pl-2 pr-3 text-[length:var(--fs-sm,0.8125rem)] font-medium text-ink"
                >
                  {row.label}
                </th>
                <td className="whitespace-nowrap px-2 py-2 text-right text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink2">
                  {formatRange(row.p25, row.p75, data.currency)}
                </td>
                <td className="whitespace-nowrap px-2 py-2 text-right text-[length:var(--fs-sm,0.8125rem)] font-semibold tabular-nums text-ink">
                  {formatAmount(row.median, data.currency)}
                </td>
                {showChange ? (
                  <td className="whitespace-nowrap px-2 py-2 text-right text-[length:var(--fs-xs,0.75rem)]">
                    {row.changePercent90d == null ? (
                      <span className="text-ink3">
                        <span aria-hidden>—</span>
                        <span className="sr-only">No comparable posts 90 days ago</span>
                      </span>
                    ) : (
                      <TrendValue value={row.changePercent90d} />
                    )}
                  </td>
                ) : null}
                <td className="px-3 py-2">
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    <ConfidenceBadge confidence={row.confidence} />
                    <span className="text-[length:var(--fs-xs,0.75rem)] text-ink3">
                      {evidenceLine(row)}
                      {row.excludedCount
                        ? ` · ${countText(row.excludedCount, 'outlier', 'outliers')} out`
                        : ''}
                    </span>
                  </div>
                </td>
                <td className="py-2 pl-2 pr-2 text-right">
                  <ViewJobsLink
                    row={row}
                    currency={data.currency}
                    role={role}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[length:var(--fs-xs,0.75rem)] font-medium text-ink2 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                  >
                    View jobs
                  </ViewJobsLink>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul
        className={cn(
          'divide-y divide-[var(--jobs-hairline)] lg:hidden',
          searching && 'opacity-60 transition-opacity motion-reduce:transition-none',
        )}
        aria-busy={searching || undefined}
      >
        {visibleRows.map((row) => (
          <li key={row.key} className="py-2.5 first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-2.5">
              <div className="min-w-0">
                <h3 className="text-[length:var(--fs-sm,0.8125rem)] font-medium text-ink">
                  {row.label}
                </h3>
                <p className="mt-0.5 text-[length:var(--fs-xs,0.75rem)] text-ink3">
                  {evidenceLine(row)}
                </p>
              </div>
              <span className="shrink-0 text-right">
                <span className="block text-[length:var(--fs-sm,0.8125rem)] font-semibold tabular-nums text-ink">
                  {formatAmount(row.median, data.currency)}
                  <span className="text-[length:var(--fs-xs,0.75rem)] font-normal text-ink3">
                    /yr
                  </span>
                  <span className="sr-only"> median</span>
                </span>
                {row.changePercent90d != null && (
                  <span className="text-[length:var(--fs-xs,0.75rem)]">
                    <TrendValue value={row.changePercent90d} />
                  </span>
                )}
              </span>
            </div>
            <p className="mt-1 text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink3">
              Middle 50%{' '}
              <span className="text-ink2">{formatRange(row.p25, row.p75, data.currency)}</span>
            </p>
            <div className="mt-1.5 flex items-center justify-between gap-2.5">
              <ConfidenceBadge confidence={row.confidence} />
              <ViewJobsLink
                row={row}
                currency={data.currency}
                role={role}
                className="jobs-card__link"
              >
                View matching jobs
              </ViewJobsLink>
            </div>
          </li>
        ))}
      </ul>
      {canCollapse ? (
        <div className="mt-2 flex justify-center">
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded ? 'Show top 6 titles' : `Show all ${rows.length} titles`}
          </Button>
        </div>
      ) : null}
    </>
  );
}
