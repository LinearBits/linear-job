import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRightIcon } from 'lucide-react';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import { jobSearchPath } from '@jobs/shell/market/marketPaths';
import { trackMarket } from '@jobs/shell/market/marketAnalytics';
import type { RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import type { SalaryComparisonRow, SalaryInsightsResponse } from '../salaryInsightsApi';
import {
  CONFIDENCE_RANK,
  ConfidenceBadge,
  TrendValue,
  countText,
  evidenceLine,
  formatAmount,
  formatRange,
  hasAmount,
} from './salaryFormatters';

export {
  CONFIDENCE_RULES,
  MarketBand,
  TrendValue,
  formatAmount,
  formatChange,
  formatRange,
  formatSalary,
  hasAmount,
} from './salaryFormatters';
export {
  ComparisonRows,
  DistributionChart,
  HistoryChart,
  dimensionRows,
} from './SalaryTrendCharts';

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
      <ArrowUpRightIcon className="size-3.5" aria-hidden />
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
