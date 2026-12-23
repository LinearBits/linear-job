import { useId } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRightIcon, SearchIcon, XIcon } from 'lucide-react';
import { MarketCard } from '@jobs/shell/market/marketUi';
import { jobSearchPath } from '@jobs/shell/market/marketPaths';
import type { RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import type { SalaryInsightsResponse } from './salaryInsightsApi';
import {
  formatAmount,
  formatSalary,
  hasAmount,
  MarketBand,
} from './components/SalaryInsightsCharts';

/**
 * A typed target as a yearly amount: "175000", "175,000", "$175k" and "1.2m"
 * all read; anything else (or zero) is no target.
 */
export function parsePayTarget(raw: string): number | null {
  const text = raw.trim().toLowerCase();
  const suffix = /([km])$/.exec(text)?.[1];
  const value = suffix
    ? Number(text.slice(0, -1).replace(/[^0-9.]/g, '')) * (suffix === 'k' ? 1_000 : 1_000_000)
    : Number(text.replace(/[^0-9]/g, ''));
  return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

type PlacementTone = 'good' | 'warn' | 'bad' | 'neutral';

function placementFor(
  data: SalaryInsightsResponse,
  target: number,
): {
  tone: PlacementTone;
  text: string;
} {
  if (hasAmount(data.p90) && target >= data.p90) {
    return {
      tone: 'warn',
      text: `At or above P90 (${formatSalary(data.p90, data.currency)}) — stretch top decile`,
    };
  }
  if (hasAmount(data.p75) && target >= data.p75) {
    return {
      tone: 'good',
      text: `Top quartile (≥ P75 ${formatSalary(data.p75, data.currency)})`,
    };
  }
  if (hasAmount(data.median) && target >= data.median) {
    return {
      tone: 'good',
      text: `Above median (${formatSalary(data.median, data.currency)} – ${hasAmount(data.p75) ? formatSalary(data.p75, data.currency) : 'P75'})`,
    };
  }
  if (hasAmount(data.p25) && target >= data.p25) {
    return {
      tone: 'neutral',
      text: `Within P25–Median band (${formatSalary(data.p25, data.currency)} – ${hasAmount(data.median) ? formatSalary(data.median, data.currency) : 'Median'})`,
    };
  }
  return { tone: 'bad', text: 'Below P25 — room to anchor higher' };
}

function estimateSalaryPercentile(data: SalaryInsightsResponse, target: number): number | null {
  const points: [number, number][] = [];
  if (hasAmount(data.p10)) points.push([data.p10, 10]);
  if (hasAmount(data.p25)) points.push([data.p25, 25]);
  if (hasAmount(data.median)) points.push([data.median, 50]);
  if (hasAmount(data.p75)) points.push([data.p75, 75]);
  if (hasAmount(data.p90)) points.push([data.p90, 90]);
  if (points.length < 2) return null;
  if (target <= points[0]![0])
    return Math.max(1, Math.round((target / points[0]![0]) * points[0]![1]));
  for (let i = 0; i < points.length - 1; i += 1) {
    const [v1, p1] = points[i]!;
    const [v2, p2] = points[i + 1]!;
    if (target >= v1 && target <= v2) {
      if (v2 === v1) return p2;
      return Math.round(p1 + ((target - v1) / (v2 - v1)) * (p2 - p1));
    }
  }
  const [lastV, lastP] = points.at(-1)!;
  return Math.min(99, Math.round(lastP + ((target - lastV) / Math.max(1, lastV)) * 20));
}

const TONE_DOT: Readonly<Record<PlacementTone, string>> = {
  good: 'jobs-dot--good',
  warn: 'jobs-dot--warn',
  bad: 'jobs-dot--bad',
  neutral: 'jobs-dot--neutral',
};

/**
 * The market in one card: the median as the big number, the P10–P90 band
 * under it, and a target field that says where your number lands.
 */
export function SalaryBandCard({
  data,
  role,
  sampleSize,
  targetComp,
  onTargetComp,
  savedElsewhere = null,
}: {
  data: SalaryInsightsResponse;
  role: RoleCategory | null;
  sampleSize: number;
  /** Owned by the page body: the card moves (and remounts) when the title list comes and goes. */
  targetComp: string;
  onTargetComp: (value: string) => void;
  /** A saved target in another currency ("$175,000 USD"), named instead of the prompt. */
  savedElsewhere?: string | null;
}) {
  const targetId = useId();
  const targetNum = parsePayTarget(targetComp);
  const placement = targetNum !== null ? placementFor(data, targetNum) : null;

  return (
    <MarketCard
      title="Your pay vs. the market"
      caption={`${sampleSize.toLocaleString()} complete ${sampleSize === 1 ? 'range' : 'ranges'}${data.companyCount ? ` · ${data.companyCount.toLocaleString()} ${data.companyCount === 1 ? 'company' : 'companies'}` : ''}`}
    >
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[length:var(--fs-xs,0.75rem)] font-medium text-ink3">Median</p>
            <p className="mt-0.5 text-2xl font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink">
              {formatAmount(data.median, data.currency)}
              <span className="ml-0.5 text-[length:var(--fs-sm,0.8125rem)] font-medium tracking-normal text-ink3">
                /yr
              </span>
            </p>
          </div>
          {hasAmount(data.p25) && hasAmount(data.p75) ? (
            <p className="text-right text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink3">
              Middle 50%
              <span className="block font-medium text-ink2">
                {formatSalary(data.p25, data.currency)} – {formatSalary(data.p75, data.currency)}
              </span>
            </p>
          ) : null}
        </div>
        <MarketBand data={data} />
        <div className="flex flex-col gap-1.5 border-t border-border-muted pt-3">
          <label
            htmlFor={targetId}
            className="text-[length:var(--fs-xs,0.75rem)] font-medium text-ink3"
          >
            Your yearly target ({data.currency})
          </label>
          <div className="relative">
            <input
              id={targetId}
              type="text"
              inputMode="numeric"
              value={targetComp}
              onChange={(event) => onTargetComp(event.target.value)}
              placeholder={
                hasAmount(data.median) ? `e.g. ${Math.round(data.median / 1000)}k` : 'e.g. 160k'
              }
              className="h-8 w-full rounded-lg border border-border-control bg-field pl-2.5 pr-8 text-[length:var(--fs-sm,0.8125rem)] tabular-nums text-foreground placeholder:text-foreground-lighter focus:border-border-control-hover focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
            />
            {targetComp ? (
              <button
                tabIndex={0}
                type="button"
                onClick={() => onTargetComp('')}
                aria-label="Clear target pay"
                className="absolute right-1 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
              >
                <XIcon className="size-3.5" aria-hidden />
              </button>
            ) : null}
          </div>
          {placement && targetNum !== null ? (
            <>
              <p
                aria-live="polite"
                className="flex items-center gap-1.5 text-[length:var(--fs-xs,0.75rem)] font-medium text-ink2"
              >
                <span className={`jobs-dot shrink-0 ${TONE_DOT[placement.tone]}`} aria-hidden />
                {placement.text}
              </p>
              {(() => {
                const pct = estimateSalaryPercentile(data, targetNum);
                const deltaPct = hasAmount(data.median)
                  ? Math.round(((targetNum - data.median) / data.median) * 100)
                  : null;
                return pct !== null || deltaPct !== null ? (
                  <p
                    data-testid="salary-target-percentile"
                    className="text-[11px] tabular-nums text-ink3"
                  >
                    {pct !== null ? `Est. P${pct} placement` : ''}
                    {pct !== null && deltaPct !== null ? ' · ' : ''}
                    {deltaPct !== null
                      ? `${deltaPct >= 0 ? `+${deltaPct}%` : `${deltaPct}%`} vs. market median`
                      : ''}
                  </p>
                ) : null;
              })()}
              <Link
                to={jobSearchPath({
                  salaryMin: targetNum,
                  salaryCurrency: data.currency,
                  role,
                })}
                className="jobs-card__link self-start"
              >
                <SearchIcon className="size-3.5" aria-hidden />
                Jobs paying ≥ {formatSalary(targetNum, data.currency)}
              </Link>
            </>
          ) : (
            <p className="text-[length:var(--fs-xs,0.75rem)] text-ink3">
              {targetComp.trim()
                ? 'Enter a yearly amount, like 175000 or 175k.'
                : savedElsewhere
                  ? `Your saved target is ${savedElsewhere}; enter one in ${data.currency} to compare here.`
                  : 'See where your target lands; it’s kept for your next visit.'}
            </p>
          )}
        </div>
        {hasAmount(targetNum ?? data.median)
          ? (() => {
              const base = (targetNum ?? data.median) as number;
              const monthly = Math.round(base / 12);
              const hourly = Math.round(base / 2080);
              return (
                <p
                  data-testid="salary-period-tier-strip"
                  className="text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink3"
                >
                  About{' '}
                  <strong className="font-medium text-ink2">
                    {formatSalary(monthly, data.currency)}/mo
                  </strong>{' '}
                  ·{' '}
                  <strong className="font-medium text-ink2">
                    {formatAmount(hourly, data.currency)}/hr
                  </strong>
                </p>
              );
            })()
          : null}
        <Link to={jobSearchPath(role ? { role } : {})} className="jobs-btn-hue self-start">
          Search roles paid here
          <ArrowRightIcon className="size-3.5" aria-hidden />
        </Link>
      </div>
    </MarketCard>
  );
}
