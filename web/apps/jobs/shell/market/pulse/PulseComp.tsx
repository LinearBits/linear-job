import { Link } from 'react-router-dom';
import { formatMoney } from '@jobs/lib/format';
import { ROLE_CATEGORIES, roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { salariesForRolePath } from '../marketPaths';
import { trackMarket } from '../marketAnalytics';
import { CardEmpty, RangeMeter, formatCount } from '../marketUi';
import type { MarketPulse } from './marketPulseApi';

/** The middle-50% line; a missing quartile is left out instead of printed as "$0". */
function middleRange(p25: number, p75: number, money: (value: number) => string): string {
  if (p25 > 0 && p75 > 0) return `${money(p25)} – ${money(p75)}`;
  if (p25 > 0) return `${money(p25)}+`;
  if (p75 > 0) return `Up to ${money(p75)}`;
  return 'Range not published';
}

/**
 * Pay bands per role on one shared scale, so a longer bar really is a wider
 * spread. Each row prints its median, middle-50% range and sample size.
 */
export function PulseComp({ comp }: { comp: MarketPulse['compByRole'] }) {
  const rows = ROLE_CATEGORIES.flatMap((role) => {
    const band = comp[role];
    return band ? [{ role, band }] : [];
  }).sort((a, b) => b.band.p50 - a.band.p50);
  if (rows.length === 0) {
    return (
      <CardEmpty
        title="Pay bands are still forming"
        hint="Not enough disclosed pay ranges in this window to publish bands."
      />
    );
  }
  const low = Math.min(...rows.map(({ band }) => band.p25 || band.p50));
  const high = Math.max(...rows.map(({ band }) => band.p75 || band.p50));
  const span = Math.max(1, high - low);
  const at = (value: number) => ((value - low) / span) * 100;

  return (
    <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
      {rows.map(({ role, band }) => {
        const money = (value: number) =>
          formatMoney(value, band.currency, { maxFractionDigits: 0 });
        return (
          <li key={role} className="min-w-0">
            <div className="flex items-baseline justify-between gap-3">
              <Link
                to={salariesForRolePath(role)}
                onClick={() => trackMarket('drilldown_pay')}
                className="min-w-0 truncate rounded-sm text-[length:var(--fs-xs,0.75rem)] font-medium text-ink2 hover:text-ink hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
              >
                {roleLabel(role)}
              </Link>
              <span className="shrink-0 text-[length:var(--fs-sm,0.8125rem)] font-semibold tabular-nums text-ink">
                {money(band.p50)}
                <span className="text-[length:var(--fs-xs,0.75rem)] font-normal text-ink3">
                  /yr
                </span>
                <span className="sr-only"> median</span>
              </span>
            </div>
            <div className="mt-1">
              <RangeMeter
                from={at(band.p25 || band.p50)}
                to={at(band.p75 || band.p50)}
                mark={at(band.p50)}
              />
            </div>
            <p className="mt-0.5 flex justify-between gap-2 text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink3">
              <span>
                {middleRange(band.p25, band.p75, money)}
                <span className="sr-only"> middle 50%</span>
              </span>
              <span>
                {formatCount(band.sample)} {band.sample === 1 ? 'range' : 'ranges'}
              </span>
            </p>
          </li>
        );
      })}
    </ul>
  );
}
