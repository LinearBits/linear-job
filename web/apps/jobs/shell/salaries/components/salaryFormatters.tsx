import { TrendingDownIcon, TrendingUpIcon } from 'lucide-react';
import { Chip, Tooltip } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { formatMoney } from '@jobs/lib/format';
import { plural } from '@/lib/utils/plural';
import type {
  SalaryComparisonRow,
  SalaryConfidence,
  SalaryInsightsResponse,
} from '../salaryInsightsApi';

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

export const countText = (count: number, one: string, many: string) =>
  `${count.toLocaleString()} ${plural(count, one, many)}`;

/** "12 ranges · 4 companies", singular where it should be. */
export function evidenceLine(row: SalaryComparisonRow): string {
  return `${countText(row.sampleSize, 'range', 'ranges')}${row.companyCount ? ` · ${countText(row.companyCount, 'company', 'companies')}` : ''}`;
}

export function formatSnapshotDate(value: string): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return value;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(timestamp);
}

/** Mirrors `salaryConfidence` in jobhub/jobs/salary_insights_models.go. */
export const CONFIDENCE_RULES: Readonly<Record<SalaryConfidence, string>> = {
  high: '30+ complete ranges from 10+ companies',
  medium: '10+ complete ranges from 4+ companies',
  low: '5+ complete ranges from 2+ companies',
  insufficient: 'Fewer than 5 ranges or 2 companies — no figures published',
};

/** Table order: the best-supported titles first. */
export const CONFIDENCE_RANK: Readonly<Record<SalaryConfidence, number>> = {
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

export function ConfidenceBadge({ confidence }: { confidence: SalaryConfidence }) {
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
  const Icon = positive ? TrendingUpIcon : TrendingDownIcon;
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
