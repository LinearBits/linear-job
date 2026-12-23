import { useId } from 'react';
import { cn } from '@/lib/utils/cn';
import { RangeMeter } from '@jobs/shell/market/marketUi';
import type {
  SalaryComparisonRow,
  SalaryDistributionBin,
  SalaryHistoryPoint,
  SalaryInsightsResponse,
} from '../salaryInsightsApi';
import {
  ConfidenceBadge,
  TrendValue,
  countText,
  evidenceLine,
  formatAmount,
  formatRange,
  formatSalary,
  formatSnapshotDate,
  hasAmount,
} from './salaryFormatters';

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
