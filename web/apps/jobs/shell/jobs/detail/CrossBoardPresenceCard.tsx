/**
 * The job dialog rail's market sections: how the role's pay sits against
 * comparable roles, and which boards carry the same posting. Both read data the
 * dialog already loaded and render nothing when there is nothing to compare.
 */

import { useState } from 'react';
import { ArrowRightIcon, ExternalLinkIcon, ShieldCheckIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils/cn';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import { formatMoney } from '@jobs/lib/format';
import type { JobDetail } from '@jobs/lib/types/jobTypes';
import type { CompBenchmarkResult, JobSourceSighting } from '@jobs/shell/jobs/data/featuresApi';
import { sourceLabel } from '@jobs/shell/hub/shared/hubUi';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { DetailPopover } from './DetailPopover';

type PayPeriodUnit = 'annual' | 'monthly' | 'hourly';

const PAY_UNITS: readonly { id: PayPeriodUnit; label: string; divisor: number; suffix: string }[] =
  [
    { id: 'annual', label: 'Yearly', divisor: 1, suffix: '/yr' },
    { id: 'monthly', label: 'Monthly', divisor: 12, suffix: '/mo' },
    { id: 'hourly', label: 'Hourly', divisor: 2080, suffix: '/hr' },
  ];

const SECTION_TITLE = 'text-sm font-semibold tracking-[-0.01em] text-ink';

/** The role's comparable pay: its stated midpoint, else whichever end it stated. */
function rolePay(job: Pick<JobDetail, 'salaryMin' | 'salaryMax'>): number | null {
  if (job.salaryMin != null && job.salaryMax != null) {
    return Math.round((job.salaryMin + job.salaryMax) / 2);
  }
  return job.salaryMax ?? job.salaryMin ?? null;
}

type Verdict = 'top' | 'above' | 'at' | 'below';

const VERDICT_COPY: Record<Verdict, { label: string; className: string }> = {
  top: { label: 'Top 25% pay', className: 'bg-good/15 text-good' },
  above: { label: 'Above median', className: 'bg-sky/15 text-sky' },
  at: { label: 'At market rate', className: 'bg-panel2 text-ink2' },
  below: { label: 'Below median', className: 'bg-warn/15 text-warn' },
};

function serverVerdict(verdict: string | undefined): Verdict | null {
  if (verdict === 'top_percentile') return 'top';
  if (verdict === 'above_median') return 'above';
  if (verdict === 'below_median') return 'below';
  if (verdict === 'at_market') return 'at';
  return null;
}

/**
 * Where the role's pay sits in the market: the P25–P75 band with the median
 * and a pin for this role, its gap to the median, and (from the country-level
 * percentiles) the share of comparable listings it beats. The full percentile
 * table and the period switch stay one tap away.
 */
export function PayVsMarket({
  job,
  compBenchmark = null,
  className,
}: {
  job: JobDetail;
  /** Country/level percentiles for the role's category, when loaded. */
  compBenchmark?: CompBenchmarkResult | null;
  className?: string;
}) {
  const [unit, setUnit] = useState<PayPeriodUnit>('annual');
  const stated = job.salaryBenchmark?.median ? job.salaryBenchmark : null;
  const percentiles = compBenchmark && compBenchmark.sampleSize >= 3 ? compBenchmark : null;
  if (!stated && !percentiles) return null;

  const band = stated
    ? {
        p25: stated.p25 ?? null,
        median: stated.median!,
        p75: stated.p75 ?? null,
        samples: stated.sampleCount,
      }
    : {
        p25: percentiles!.p25,
        median: percentiles!.p50,
        p75: percentiles!.p75,
        samples: percentiles!.sampleSize,
      };
  const currency = stated?.currency || percentiles?.currency || job.salaryCurrency || 'USD';
  const unitSpec = PAY_UNITS.find((u) => u.id === unit) ?? PAY_UNITS[0]!;
  const formatSalary = (val: number) =>
    formatMoney(Math.round(val / unitSpec.divisor), currency) +
    (unit === 'annual' ? '' : unitSpec.suffix);

  const pay = rolePay(job);
  const median = band.median;
  const deltaPct = pay != null && median > 0 ? Math.round(((pay - median) / median) * 100) : null;
  // A band with no spread (every comparable role pays the same) has no
  // quartiles to place a pin between, and no "top 25%" either.
  const spread = band.p25 != null && band.p75 != null && band.p75 > band.p25;
  const verdict: Verdict | null =
    deltaPct != null
      ? Math.abs(deltaPct) <= 3
        ? 'at'
        : deltaPct < 0
          ? 'below'
          : spread && pay != null && band.p75 != null && pay >= band.p75
            ? 'top'
            : 'above'
      : serverVerdict(stated?.verdict);

  const pinLeftPct = (() => {
    if (pay == null || median <= 0 || !spread) return null;
    const p25 = band.p25 ?? median * 0.85;
    const p75 = band.p75 ?? median * 1.15;
    if (pay <= median) {
      const span = Math.max(1, median - p25);
      return Math.max(4, Math.min(50, Math.round(50 - ((median - pay) / span) * 25)));
    }
    const span = Math.max(1, p75 - median);
    return Math.max(50, Math.min(96, Math.round(50 + ((pay - median) / span) * 25)));
  })();

  const basis = (job.salaryMax ?? 0) > 0 ? 'maximum' : 'minimum';

  return (
    <div className={className}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1">
          <h3 className={SECTION_TITLE}>Pay vs market</h3>
          <DetailPopover label="Pay percentiles" width={280}>
            {percentiles ? (
              <>
                <p className="text-ink3">
                  {percentiles.sampleSize.toLocaleString()} comparable roles
                  {percentiles.country ? ` in ${percentiles.country}` : ''} · {percentiles.currency}
                </p>
                <dl className="grid grid-cols-4 gap-2">
                  {(
                    [
                      ['P25', percentiles.p25],
                      ['P50', percentiles.p50],
                      ['P75', percentiles.p75],
                      ['P90', percentiles.p90],
                    ] as const
                  ).map(([label, value]) => (
                    <div key={label} className="flex min-w-0 flex-col">
                      <dt className="text-ink3">{label}</dt>
                      <dd className="truncate text-[length:var(--fs-sm)] font-semibold tabular-nums text-ink">
                        {formatMoney(Number(value), percentiles.currency)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </>
            ) : (
              <p className="text-ink3">
                Middle 50% of {band.samples.toLocaleString()} similar roles that state pay.
              </p>
            )}
            <Link to={JOBS_PATHS.salaries} className="jobs-card__link w-fit">
              Salary insights
              <ArrowRightIcon className="size-3" aria-hidden />
            </Link>
          </DetailPopover>
        </div>
        {verdict ? (
          <span
            className={cn(
              'shrink-0 rounded px-1.5 py-0.5 text-[length:var(--fs-2xs)] font-medium',
              VERDICT_COPY[verdict].className,
            )}
          >
            {VERDICT_COPY[verdict].label}
          </span>
        ) : null}
      </div>

      <div className="mt-1 flex items-center justify-between gap-2">
        <p className="min-w-0 text-[length:var(--fs-xs)] text-ink3">
          {band.samples.toLocaleString()} similar {band.samples === 1 ? 'role' : 'roles'}
        </p>
        <div
          className="inline-flex shrink-0 rounded-md border border-[var(--jobs-hairline)] bg-panel p-0.5 text-[11px]"
          role="group"
          aria-label="Salary display period"
        >
          {PAY_UNITS.map((u) => (
            <button
              tabIndex={0}
              key={u.id}
              type="button"
              aria-pressed={unit === u.id}
              onClick={() => setUnit(u.id)}
              className={cn(
                'rounded px-1.5 py-0.5 font-medium transition-colors',
                unit === u.id ? 'bg-panel2 text-ink' : 'text-ink3 hover:text-ink',
              )}
            >
              {u.label}
            </button>
          ))}
        </div>
      </div>

      {spread ? (
        <div className="mt-2.5 space-y-1.5">
          <div className="relative h-2 w-full rounded-full bg-panel2">
            <div
              className="absolute bottom-0 top-0 rounded-full bg-sky/25"
              style={{ left: '25%', right: '25%' }}
            />
            <div
              className="absolute bottom-0 top-0 w-0.5 bg-sky"
              style={{ left: '50%' }}
              title={`Market median: ${formatSalary(median)}`}
            />
            {pinLeftPct != null && pay != null ? (
              <div
                data-testid="salary-benchmark-pin"
                className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-panel bg-good shadow"
                style={{ left: `${pinLeftPct}%` }}
                title={`This role: ${formatSalary(pay)}`}
              />
            ) : null}
          </div>
          <div className="flex items-center justify-between text-[length:var(--fs-2xs)] tabular-nums text-ink3">
            <span>P25 {formatSalary(band.p25!)}</span>
            <span className="font-semibold text-ink2">Median {formatSalary(median)}</span>
            <span>P75 {formatSalary(band.p75!)}</span>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-[length:var(--fs-xs)] tabular-nums text-ink2">
          Median <span className="font-semibold text-ink">{formatSalary(median)}</span>
        </p>
      )}

      {pay != null ? (
        <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[length:var(--fs-xs)] font-medium text-ink2">
          <span>
            This role offers {formatSalary(pay)}
            {unit === 'annual' ? ' a year' : ''}
          </span>
          {deltaPct != null ? (
            <span
              className={cn(
                'rounded px-1.5 py-0.5 text-[11px] font-semibold tabular-nums',
                deltaPct >= 0 ? 'bg-good/15 text-good' : 'bg-warn/15 text-warn',
              )}
            >
              {deltaPct >= 0 ? `+${deltaPct}%` : `${deltaPct}%`} vs. median
            </span>
          ) : null}
        </p>
      ) : null}
      {percentiles?.offeredPercentile !== undefined ? (
        <p className="mt-1 text-[length:var(--fs-xs)] text-ink3">
          This role’s {basis} pay is at or above {percentiles.offeredPercentile}% of comparable
          listings.
        </p>
      ) : null}
    </div>
  );
}

interface Board {
  key: string;
  name: string;
  url: string | null;
  direct: boolean;
  closed: boolean;
}

/**
 * Every board carrying this posting, once each. The same board can list a
 * role several times (reposts under new ids); those count as one board.
 */
function postingBoards(
  job: Pick<JobDetail, 'sources'>,
  sightings: readonly JobSourceSighting[] = [],
): Board[] {
  const byKey = new Map<string, Board>();
  const add = (board: Board) => {
    const existing = byKey.get(board.key);
    if (!existing) {
      byKey.set(board.key, board);
      return;
    }
    // Keep the most useful listing: a live, linkable, direct one.
    if (
      (existing.closed && !board.closed) ||
      (!existing.url && board.url) ||
      (!existing.direct && board.direct)
    ) {
      byKey.set(board.key, { ...board, direct: existing.direct || board.direct });
    }
  };
  for (const src of job.sources ?? []) {
    const name = src.sourceName || sourceLabel(src.source);
    add({
      key: name.trim().toLowerCase(),
      name,
      url: isSafeHttpUrl(src.applyUrl) ? src.applyUrl : null,
      direct: Boolean(src.isDirectAts ?? (src as unknown as { isDirectATS?: boolean }).isDirectATS),
      closed: false,
    });
  }
  for (const s of sightings) {
    const name = sourceLabel(s.source);
    add({
      key: name.trim().toLowerCase(),
      name,
      url: isSafeHttpUrl(s.applyUrl) ? s.applyUrl : null,
      direct: false,
      closed: s.jobStatus !== 'active',
    });
  }
  return Array.from(byKey.values()).sort((a, b) => Number(b.direct) - Number(a.direct));
}

/** "Found on 3 boards": each board once, the employer's own ATS first. */
export function PostingBoards({
  job,
  sightings = [],
  className,
}: {
  job: JobDetail;
  /** Merged source sightings, when loaded; folded into the same list. */
  sightings?: readonly JobSourceSighting[];
  className?: string;
}) {
  const boards = postingBoards(job, sightings);
  // One board is just where the posting already says it came from.
  if (boards.length < 2) return null;
  return (
    <div className={className}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className={SECTION_TITLE}>Boards</h3>
        <span className="text-[length:var(--fs-2xs)] font-medium text-ink3">
          Found on {boards.length} boards
        </span>
      </div>
      <ul className="mt-1.5 grid">
        {boards.map((board) => (
          <li
            key={board.key}
            className="flex min-w-0 items-center gap-2 py-1 text-[length:var(--fs-xs)]"
          >
            <span className="min-w-0 flex-1 truncate font-medium text-ink">{board.name}</span>
            {board.direct ? (
              <span
                className="inline-flex shrink-0 items-center gap-0.5 rounded bg-good/15 px-1.5 py-0.5 text-[length:var(--fs-2xs)] font-medium text-good"
                title="The employer's own applicant tracking system"
              >
                <ShieldCheckIcon className="size-3" aria-hidden />
                Direct ATS
              </span>
            ) : board.closed ? (
              <span className="shrink-0 text-[length:var(--fs-2xs)] text-ink3">Closed</span>
            ) : null}
            {board.url ? (
              <a
                href={board.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`View on ${board.name}`}
                className="grid size-6 shrink-0 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
              >
                <ExternalLinkIcon className="size-3" aria-hidden />
              </a>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
