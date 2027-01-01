import { BookmarkCheckIcon, BookmarkIcon } from 'lucide-react';
import { CompanyAvatar } from '@jobs/shell/hub/shared/hubUi';
import { cn } from '@/lib/utils/cn';
import {
  RADAR_TYPES,
  radarProviderLabel,
  radarReadable,
  type RadarCompany,
} from '@jobs/lib/radar/radarIndex';
import type { OpeningCounts, OpeningStats } from './openings';

export function CompanyTypeTags({ company }: { company: RadarCompany }) {
  return RADAR_TYPES.filter((type) => type.id !== 'direct' && company.k?.includes(type.id)).map(
    (type) => (
      <span
        key={type.id}
        className="shrink-0 rounded-full border border-edge bg-panel2 px-1.5 py-px text-[12px] text-ink2"
      >
        {type.label}
      </span>
    ),
  );
}

export function WatchButton({
  company,
  pinned,
  busy,
  disabled,
  onToggle,
  className,
}: {
  company: RadarCompany;
  pinned: boolean;
  busy: boolean;
  disabled: boolean;
  onToggle: () => void;
  className?: string;
}) {
  const Icon = pinned ? BookmarkCheckIcon : BookmarkIcon;
  return (
    <button
      tabIndex={0}
      type="button"
      onClick={onToggle}
      aria-busy={busy}
      aria-pressed={pinned}
      disabled={disabled}
      aria-label={pinned ? `Stop watching ${company.n}` : `Watch ${company.n}`}
      title={pinned ? 'Watching' : 'Watch'}
      className={cn(
        'grid size-8 shrink-0 place-items-center rounded-lg border transition-colors max-sm:size-11 disabled:opacity-50',
        pinned
          ? 'border-accent bg-accent/10 text-accent'
          : 'border-transparent text-ink3 hover:border-edge hover:text-ink',
        className,
      )}
    >
      <Icon className="size-4" aria-hidden />
    </button>
  );
}

function Count({
  company,
  stats,
  counting,
}: {
  company: RadarCompany;
  stats: OpeningStats | undefined;
  counting: boolean;
}) {
  if (!stats?.checkedAt || stats.openRoles === null) {
    return (
      <span className="text-[12px] text-ink3">
        {counting ? 'Counting…' : radarReadable(company) ? 'Not counted yet' : 'Careers site'}
      </span>
    );
  }
  const seen = stats.source === 'companion';
  return (
    <span className="flex flex-col items-end leading-tight">
      <span className="text-sm text-ink2">
        <strong className="font-semibold tabular-nums text-ink">
          {stats.openRoles.toLocaleString()}
        </strong>{' '}
        {seen ? 'seen' : 'open'}
      </span>
      {stats.newRoles ? (
        <span className="text-[12px] tabular-nums text-good">
          {stats.newRoles.toLocaleString()} new this week
        </span>
      ) : null}
    </span>
  );
}

export function CompanyList({
  companies,
  selected,
  counts,
  pins,
  pending,
  pinsDisabled,
  onOpen,
  onToggleWatch,
}: {
  companies: readonly RadarCompany[];
  selected: string | undefined;
  counts: OpeningCounts;
  pins: ReadonlySet<string>;
  pending: string | null;
  pinsDisabled: boolean;
  onOpen: (company: RadarCompany) => void;
  onToggleWatch: (company: RadarCompany) => void;
}) {
  return (
    <ul aria-label="Companies" className="divide-y divide-edge">
      {companies.map((company) => {
        const open = company.s === selected;
        return (
          <li
            key={company.s}
            className={cn(
              'relative flex items-center gap-2 px-3 py-2.5 transition-colors',
              open ? 'bg-accent/10' : 'hover:bg-panel2',
            )}
          >
            <WatchButton
              company={company}
              pinned={pins.has(company.s)}
              busy={pending === company.s}
              disabled={pinsDisabled}
              onToggle={() => onToggleWatch(company)}
              className="relative z-10"
            />
            <CompanyAvatar
              name={company.n}
              slug={company.s}
              lookupMissing={false}
              className="hidden size-9 sm:grid"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h3 className="min-w-0 text-[14px] font-semibold text-ink">
                  <button
                    tabIndex={0}
                    type="button"
                    aria-current={open || undefined}
                    onClick={() => onOpen(company)}
                    className="wrap-anywhere text-start max-sm:inline-flex max-sm:min-h-11 max-sm:items-center after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-accent"
                  >
                    {company.n}
                  </button>
                </h3>
                <CompanyTypeTags company={company} />
              </div>
              <p className="mt-0.5 truncate text-[12px] text-ink3">
                {company.d ?? radarProviderLabel(company.p)}
              </p>
            </div>
            <Count
              company={company}
              stats={counts.stats.get(company.s)}
              counting={counts.counting.has(company.s)}
            />
          </li>
        );
      })}
    </ul>
  );
}
