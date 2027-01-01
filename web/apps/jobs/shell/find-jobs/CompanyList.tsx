import { BookmarkCheckIcon, BookmarkIcon } from 'lucide-react';
import { CompanyAvatar } from '@jobs/shell/hub/shared/hubUi';
import { cn } from '@/lib/utils/cn';
import {
  RADAR_TYPES,
  radarIndustry,
  radarIndustryLabel,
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

export function CompanyFieldBadge({ company }: { company: RadarCompany }) {
  const label = radarIndustryLabel(radarIndustry(company));
  return (
    <span className="inline-flex max-w-full items-center truncate rounded-full border border-edge bg-panel2 px-2 py-0.5 text-[12px] font-medium text-ink2">
      {label}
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
    <div className="overflow-x-auto">
      <table aria-label="Companies" className="w-full border-collapse text-start">
        <thead>
          <tr className="border-b border-edge bg-panel2/50 text-[12px] font-medium text-ink3">
            <th scope="col" className="py-2 ps-3 pe-2 text-start font-medium">
              Company
            </th>
            <th scope="col" className="px-2 py-2 text-start font-medium">
              Field
            </th>
            <th scope="col" className="py-2 ps-2 pe-3 text-end font-medium">
              Open roles
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-edge">
          {companies.map((company) => {
            const open = company.s === selected;
            return (
              <tr
                key={company.s}
                className={cn(
                  'group transition-colors',
                  open ? 'bg-accent/10' : 'hover:bg-panel2',
                )}
              >
                <td className="py-2.5 ps-3 pe-2 align-middle">
                  <div className="flex min-w-0 items-center gap-2">
                    <WatchButton
                      company={company}
                      pinned={pins.has(company.s)}
                      busy={pending === company.s}
                      disabled={pinsDisabled}
                      onToggle={() => onToggleWatch(company)}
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
                            className="wrap-anywhere text-start hover:text-accent hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
                  </div>
                </td>
                <td className="whitespace-nowrap px-2 py-2.5 align-middle">
                  <CompanyFieldBadge company={company} />
                </td>
                <td className="whitespace-nowrap py-2.5 ps-2 pe-3 text-end align-middle">
                  <Count
                    company={company}
                    stats={counts.stats.get(company.s)}
                    counting={counts.counting.has(company.s)}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
