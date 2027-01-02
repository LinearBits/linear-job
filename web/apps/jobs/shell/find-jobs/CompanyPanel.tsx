import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLinkIcon, PlusIcon, RefreshCwIcon } from 'lucide-react';
import { accountQuery, useAccountQuery } from '@/platform/api/query/accountQuery';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import {
  radarBoardUrl,
  radarProviderLabel,
  radarReadable,
  type RadarCompany,
} from '@jobs/lib/radar/radarIndex';
import { relativeTime } from '@jobs/lib/utils/relativeTime';
import { CompanyAvatar } from '@jobs/shell/hub/shared/hubUi';
import { statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import { listApplicationsStrict } from '@jobs/shell/jobs/data/jobsApi';
import {
  applicationCompany,
  applicationTitle,
  trackerCardPath,
} from '@jobs/shell/pipeline/applications/applicationText';
import { CompanyFieldBadge, CompanyTypeTags, WatchButton } from './CompanyList';
import {
  companyOpenings,
  isCountedToday,
  type Opening,
  type OpeningCounts,
  type OpeningStats,
} from './openings';
import { RoleRow } from './RoleRow';

const ROLES_SHOWN = 25;

const applicationsAt = (company: string) =>
  accountQuery(['jobs', 'applications-at', company], async () => {
    const page = await listApplicationsStrict({ search: company, limit: 20 });
    const wanted = company.toLowerCase();
    return page.applications.filter((app) => applicationCompany(app).toLowerCase() === wanted);
  });

function Figure({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="min-w-0 rounded-lg border border-edge bg-bg px-3 py-2">
      <dt className="text-xs text-ink3">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums text-ink">
        {value === null ? (
          <span className="text-ink3">
            <span aria-hidden>–</span>
            <span className="sr-only">Not published</span>
          </span>
        ) : (
          value.toLocaleString()
        )}
      </dd>
    </div>
  );
}

function RoleMix({ stats }: { stats: OpeningStats }) {
  const mix = stats.roleMix ?? [];
  if (!mix.length || !stats.openRoles) return null;
  const top = mix[0]?.count ?? 1;
  const other = stats.openRoles - mix.reduce((sum, item) => sum + item.count, 0);
  return (
    <section aria-label="What they hire for" className="grid gap-1.5">
      <h3 className="text-xs font-medium text-ink2">What they hire for</h3>
      <ul className="grid gap-1.5">
        {mix.map((item) => (
          <li
            key={item.label}
            className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-2 text-xs"
          >
            <span className="truncate text-ink2" title={item.label}>
              {item.label}
            </span>
            <span className="h-1.5 overflow-hidden rounded-full bg-panel2" aria-hidden>
              <span
                className="block h-full rounded-full bg-accent"
                style={{ width: `${Math.max(3, (item.count / top) * 100)}%` }}
              />
            </span>
            <span className="tabular-nums text-ink">{item.count.toLocaleString()}</span>
          </li>
        ))}
      </ul>
      {other > 0 ? (
        <p className="text-xs text-ink3">and {other.toLocaleString()} in other areas</p>
      ) : null}
    </section>
  );
}

function YourApplications({ company }: { company: RadarCompany }) {
  const signedIn = useSignedIn();
  const { data = [] } = useAccountQuery(signedIn ? applicationsAt(company.n) : null);
  if (!data.length) return null;
  return (
    <section aria-label="In your pipeline" className="grid gap-1.5">
      <h3 className="text-xs font-medium text-ink2">In your pipeline</h3>
      <ul className="grid gap-1">
        {data.map((app) => (
          <li key={app.id}>
            <Link
              to={trackerCardPath(app.id)}
              className="flex items-center justify-between gap-2 rounded-lg border border-edge px-2.5 py-1.5 text-xs hover:border-accent"
            >
              <span className="truncate font-medium text-ink">{applicationTitle(app)}</span>
              <span className="shrink-0 text-ink3">{statusLabel(app.status)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CountedLine({
  company,
  stats,
  counts,
  failed,
  onCount,
}: {
  company: RadarCompany;
  stats: OpeningStats | undefined;
  counts: OpeningCounts;
  failed: boolean;
  onCount: () => void;
}) {
  const busy = counts.counting.has(company.s);
  const when = relativeTime(stats?.checkedAt);
  let text: string;
  if (busy) text = `Counting ${company.n}’s open roles…`;
  else if (counts.waiting.has(company.s))
    text = 'Their hiring platform asked us to slow down. Try again in a few minutes.';
  else if (stats?.source === 'companion')
    text = `Titles members came across with Job Companion, last ${when}. The full list is on their site.`;
  else if (!radarReadable(company))
    text = `${company.n}’s own site isn’t counted here. Turn on “Share open roles” in Job Companion’s settings, and the roles you browse there are added for everyone.`;
  else if (failed || stats?.failed)
    text = when
      ? `Their board didn’t answer. These numbers are from ${when}.`
      : 'Their board didn’t answer. Open the careers page to see what’s live.';
  else if (when) text = `Counted ${when}.`;
  else if (!counts.canCount) text = 'Sign in to count their open roles.';
  else text = 'Not counted yet.';
  return (
    <p role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink3">
      {text}
      {counts.canCount && radarReadable(company) && !busy ? (
        <button
          tabIndex={0}
          type="button"
          onClick={onCount}
          className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
        >
          <RefreshCwIcon className="size-3" aria-hidden />
          {when ? 'Count again' : 'Count now'}
        </button>
      ) : null}
    </p>
  );
}

/** One employer: how much it is hiring, for what, the titles, and your history there. */
export function CompanyPanel({
  company,
  counts,
  pinned,
  pending,
  pinsDisabled,
  onToggleWatch,
  onSave,
}: {
  company: RadarCompany;
  counts: OpeningCounts;
  pinned: boolean;
  pending: boolean;
  pinsDisabled: boolean;
  onToggleWatch: () => void;
  onSave: (role?: Opening) => void;
}) {
  const { canCount, canRead, count, ready } = counts;
  const query = useAccountQuery(canRead ? companyOpenings(company.s) : null);
  const listed = counts.stats.get(company.s);
  const read = query.data?.company;
  // A count just made is newer than the company's cached read, and carries its role mix too.
  const stats =
    listed?.checkedAt && listed.checkedAt > (read?.checkedAt ?? '') ? listed : (read ?? listed);
  const roles = query.data?.roles ?? [];
  const [filter, setFilter] = useState('');
  const [shown, setShown] = useState(ROLES_SHOWN);
  const [failed, setFailed] = useState(false);
  const recount = async (force: boolean) => {
    setFailed(false);
    if (!(await count([company.s], force))) setFailed(true);
  };

  const needsTitles = query.isSuccess && !roles.length && (stats?.openRoles ?? 0) > 0;
  const due =
    ready && canCount && radarReadable(company) && (!isCountedToday(stats) || needsTitles);
  const asked = useRef(false);
  useEffect(() => {
    if (!due || asked.current) return;
    asked.current = true;
    void count([company.s]).then((ok) => setFailed(!ok));
  }, [company.s, count, due]);

  const needle = filter.trim().toLowerCase();
  const matching = needle
    ? roles.filter((role) => `${role.title} ${role.location}`.toLowerCase().includes(needle))
    : roles;
  const board = radarBoardUrl(company);
  const total = stats?.openRoles ?? 0;

  return (
    <div className="flex flex-col gap-4 p-4">
      <header className="grid gap-2">
        <div className="flex items-start gap-2">
          <CompanyAvatar
            name={company.n}
            slug={company.s}
            lookupMissing={false}
            className="size-10"
          />
          <div className="min-w-0 flex-1">
            <h2 className="wrap-anywhere text-base font-semibold text-ink max-lg:sr-only">
              {company.n}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink3">
              <CompanyFieldBadge company={company} />
              <CompanyTypeTags company={company} />
              {company.d ? (
                <a
                  href={`https://${company.d}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-accent hover:underline"
                >
                  {company.d}
                </a>
              ) : (
                <span>Hires through {radarProviderLabel(company.p)}</span>
              )}
            </div>
          </div>
          <WatchButton
            company={company}
            pinned={pinned}
            busy={pending}
            disabled={pinsDisabled}
            onToggle={onToggleWatch}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {board ? (
            <a href={board} target="_blank" rel="noopener noreferrer" className="jobs-btn-hue">
              Careers page
              <ExternalLinkIcon className="size-3.5" aria-hidden />
            </a>
          ) : null}
          <button tabIndex={0} type="button" onClick={() => onSave()} className="jobs-btn-soft">
            <PlusIcon className="size-3.5" aria-hidden />
            Add a role here
          </button>
        </div>
      </header>

      {stats?.checkedAt ? (
        <dl className="grid grid-cols-3 gap-2">
          <Figure
            label={stats.source === 'companion' ? 'Seen' : 'Open roles'}
            value={stats.openRoles}
          />
          <Figure label="New this week" value={stats.newRoles} />
          <Figure label="Remote" value={stats.remoteRoles} />
        </dl>
      ) : null}
      <CountedLine
        company={company}
        stats={stats}
        counts={counts}
        failed={failed}
        onCount={() => void recount(true)}
      />
      {stats ? <RoleMix stats={stats} /> : null}
      <YourApplications company={company} />

      {roles.length ? (
        <section aria-label="Open roles" className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-medium text-ink2">
              {stats?.source === 'board' && total > roles.length
                ? `Newest ${roles.length.toLocaleString()} of ${total.toLocaleString()} roles`
                : 'Roles'}
            </h3>
            {roles.length > 8 ? (
              <input
                type="search"
                name="roleFilter"
                aria-label={`Filter ${company.n} roles`}
                value={filter}
                onChange={(event) => {
                  setFilter(event.target.value);
                  setShown(ROLES_SHOWN);
                }}
                placeholder="Filter titles"
                className="h-7 w-40 rounded-lg border border-edge bg-bg px-2 text-xs text-ink placeholder:text-ink3 focus:border-accent focus:outline-none"
              />
            ) : null}
          </div>
          {matching.length ? (
            <ul className="divide-y divide-edge rounded-lg border border-edge">
              {matching.slice(0, shown).map((role) => (
                <RoleRow key={role.url} role={role} onSave={() => onSave(role)} />
              ))}
            </ul>
          ) : (
            <p className="text-xs text-ink3">No title here matches “{filter.trim()}”.</p>
          )}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {matching.length > shown ? (
              <button
                tabIndex={0}
                type="button"
                onClick={() => setShown((n) => n + ROLES_SHOWN)}
                className="jobs-btn-soft !h-7 text-xs"
              >
                Show {Math.min(ROLES_SHOWN, matching.length - shown)} more
              </button>
            ) : null}
            {board && total > roles.length ? (
              <a
                href={board}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-accent hover:underline"
              >
                See all {total.toLocaleString()} on their site
              </a>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
