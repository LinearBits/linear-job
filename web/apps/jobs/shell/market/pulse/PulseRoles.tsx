import { Link } from 'react-router-dom';
import { ROLE_CATEGORIES, roleLabel, type RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import { ROLE_VISUALS } from '@jobs/design/roleVisuals';
import { jobSearchPath } from '../marketPaths';
import { trackMarket } from '../marketAnalytics';
import { CardEmpty, formatCount } from '../marketUi';
import type { MarketPulse } from './marketPulseApi';

interface RoleRow {
  role: RoleCategory;
  open: number;
  fresh: number;
}

function roleRows(pulse: MarketPulse): RoleRow[] {
  return ROLE_CATEGORIES.map((role) => ({
    role,
    open: pulse.openRoles.byRole[role] ?? 0,
    fresh: pulse.newRoles.byRole[role] ?? 0,
  }))
    .filter((row) => row.open > 0 || row.fresh > 0)
    .sort((a, b) => b.open - a.open || b.fresh - a.fresh);
}

const linkClass =
  'hover:text-ink hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';

/**
 * One horizontal bar chart on a shared scale: the neutral bar is open roles,
 * the accent bar inside it is the part posted in the window. Every value is
 * printed beside its bar, so the bars are decoration.
 */
export function PulseRoles({ pulse, days }: { pulse: MarketPulse; days: number }) {
  const rows = roleRows(pulse);
  if (rows.length === 0) {
    return <CardEmpty title="No open tech roles right now." />;
  }
  const max = Math.max(1, ...rows.map((row) => Math.max(row.open, row.fresh)));
  return (
    <>
      <p className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[length:var(--fs-xs,0.75rem)] text-ink3">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="h-2 w-3 rounded-sm bg-ink3/25" />
          Open now
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="h-2 w-3 rounded-sm bg-accent" />
          Posted in the last {days} days
        </span>
      </p>
      <ul
        aria-label={`Open tech roles by category, with those posted in the last ${days} days`}
        className="grid gap-1.5"
      >
        {rows.map((row) => {
          const Icon = ROLE_VISUALS[row.role].icon;
          const openWidth = (row.open / max) * 100;
          const freshWidth = (Math.min(row.fresh, row.open || row.fresh) / max) * 100;
          return (
            <li
              key={row.role}
              className="grid min-w-0 grid-cols-[minmax(6.5rem,9rem)_minmax(0,1fr)_auto] items-center gap-x-3"
            >
              <Link
                to={jobSearchPath({ role: row.role })}
                onClick={() => trackMarket('drilldown_role')}
                className={`flex min-w-0 items-center gap-1.5 rounded-sm text-[length:var(--fs-xs,0.75rem)] font-medium text-ink2 ${linkClass}`}
              >
                <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
                <span className="truncate">{roleLabel(row.role)}</span>
              </Link>
              <div aria-hidden className="relative h-2">
                <span
                  className="absolute inset-y-0 left-0 rounded-sm bg-ink3/25"
                  style={{ width: `${Math.max(1, openWidth)}%` }}
                />
                {freshWidth > 0 ? (
                  <span
                    className="absolute inset-y-0 left-0 rounded-sm bg-accent"
                    style={{ width: `${Math.max(0.8, freshWidth)}%` }}
                  />
                ) : null}
              </div>
              <span className="min-w-[7.5rem] shrink-0 whitespace-nowrap text-right text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink3">
                <span className="font-semibold text-ink">{formatCount(row.open)}</span>
                <span className="sr-only"> open</span>
                {row.fresh > 0 ? (
                  <>
                    {' · '}
                    <Link
                      to={jobSearchPath({ role: row.role, postedWithinDays: days })}
                      onClick={() => trackMarket('drilldown_role')}
                      className={`rounded-sm font-medium text-accent ${linkClass}`}
                      aria-label={`${formatCount(row.fresh)} new ${roleLabel(row.role)} roles in the last ${days} days`}
                    >
                      +{formatCount(row.fresh)}
                    </Link>
                  </>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}
