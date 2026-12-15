import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  CloudOff,
  Loader2,
  RefreshCw,
  Star,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Skeleton } from '@linearbits/design/components';
import { useToast } from '@linearbits/shared/ui/toast';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JOBS_PATHS, searchJobPath } from '@jobs/jobsPaths';
import { salaryLabel } from '@jobs/lib/format/formatSalary';
import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import {
  formatJobLocation,
  jobWorkMode,
  WORK_MODE_LABELS,
} from '@jobs/shell/jobs/data/jobLocation';
import { matchBand } from '@jobs/shell/hub/shared/hubUi';
import { FIT_FLOORS, STRONG_FIT_SCORE, fitBand } from '@jobs/shell/jobs/data/fitThresholds';
import { jobSearchPath } from '@jobs/shell/market/marketPaths';
import { CompanyLogo, formatCount } from '@jobs/shell/market/marketUi';
import type { DirectoryCompany } from '@jobs/shell/companies/companyDirectoryApi';
import type { HomeDiscoverData } from './useHomeDiscover';

const DAY_MS = 86_400_000;

/** Days since the posting date; null when the source never gave one. */
function postedDays(job: JobSummary, now: number): number | null {
  if (!job.postedAt) return null;
  const at = new Date(job.postedAt).getTime();
  if (!Number.isFinite(at)) return null;
  return Math.max(0, Math.floor((now - at) / DAY_MS));
}

/** "5d ago", then "3mo ago" / "2y ago": the age the Find jobs rows show. */
function ageLabel(days: number): string {
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

function DiscoverSection({
  id,
  title,
  hint,
  toolbar,
  more,
  children,
}: {
  id: string;
  title: string;
  hint?: string | undefined;
  toolbar?: ReactNode;
  more: { label: string; to: string };
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="jobs-home-section">
      <header className="jobs-home-section__head flex-wrap gap-2">
        <div className="min-w-0">
          <h2 id={id} className="jobs-home-section__title">
            {title}
          </h2>
          {hint ? <p className="jobs-home-section__hint">{hint}</p> : null}
        </div>
        {toolbar ? (
          <div className="ml-auto flex flex-wrap items-center gap-1">{toolbar}</div>
        ) : null}
        <Link to={more.to} className="jobs-card__link shrink-0">
          {more.label}
          <ArrowRight className="size-3" aria-hidden />
        </Link>
      </header>
      {children}
    </section>
  );
}

function Unavailable({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <p role="status" className="jobs-home-empty">
      {what} didn’t load.
      <button type="button" onClick={onRetry} className="jobs-card__link">
        <RefreshCw className="size-3" aria-hidden />
        Try again
      </button>
    </p>
  );
}

/**
 * Save straight from the tile; once saved it opens the tracker instead. The
 * button never disables itself and focus follows it to the Saved link, so a
 * keyboard user keeps their place in the grid.
 */
function SaveControl({
  job,
  saved,
  onSave,
}: {
  job: JobSummary;
  saved: boolean;
  onSave: (job: JobSummary) => Promise<string | null>;
}) {
  const [saving, setSaving] = useState(false);
  const signedIn = useSignedIn();
  const navigate = useNavigate();
  const { push: toast } = useToast();
  const linkRef = useRef<HTMLAnchorElement>(null);
  const focusSaved = useRef(false);
  useEffect(() => {
    if (!saved || !focusSaved.current) return;
    focusSaved.current = false;
    linkRef.current?.focus();
  }, [saved]);
  if (saved) {
    return (
      <Link
        ref={linkRef}
        to={JOBS_PATHS.pipeline}
        className="jobs-role-tile__save is-saved"
        aria-label={`${job.title} is saved. Open your tracker`}
        title="In your tracker"
      >
        <BookmarkCheck className="size-3.5" aria-hidden />
        Saved
      </Link>
    );
  }
  return (
    <button
      type="button"
      aria-disabled={saving}
      aria-busy={saving}
      aria-label={`Save ${job.title} at ${job.companyName}`}
      className="jobs-role-tile__save"
      onClick={(event) => {
        if (saving) return;
        focusSaved.current = document.activeElement === event.currentTarget;
        setSaving(true);
        void onSave(job).then((error) => {
          setSaving(false);
          if (error) {
            focusSaved.current = false;
            toast(error, 'bad');
            return;
          }
          toast(signedIn ? 'Role saved to your tracker' : 'Role saved on this device', 'good', {
            label: 'View tracker',
            onClick: () => void navigate(JOBS_PATHS.pipeline),
          });
        });
      }}
    >
      {saving ? (
        <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
      ) : (
        <Bookmark className="size-3.5" aria-hidden />
      )}
      Save
    </button>
  );
}

function RoleTile({
  job,
  now,
  score,
  saved,
  onSave,
}: {
  job: JobSummary;
  now: number;
  score: number | undefined;
  saved: boolean;
  onSave: HomeDiscoverData['saveRole'];
}) {
  const titleId = `jobs-home-role-${job.id}`;
  const place = formatJobLocation(job.location);
  const where = place.label;
  // The title link covers the tile, so its tooltip carries what the tile truncates.
  const tileTitle = [job.title, job.companyName, place.places.join(', ')]
    .filter(Boolean)
    .join(' · ');
  const modeKey = jobWorkMode(job);
  const mode = modeKey ? WORK_MODE_LABELS[modeKey] : null;
  const pay = salaryLabel(job);
  const days = postedDays(job, now);
  return (
    <li className="min-w-0">
      <article aria-labelledby={titleId} className="jobs-role-tile">
        <div className="flex min-w-0 items-center gap-2.5">
          <CompanyLogo
            name={job.companyName}
            slug={job.companySlug}
            logoUrl={job.companyLogoUrl}
            size="sm"
          />
          <span className="min-w-0 flex-1 truncate text-[length:var(--fs-xs)] font-medium text-ink2">
            {job.companyName}
          </span>
          {/* Only a fit worth acting on: a low score is noise on a discovery tile. */}
          {score != null && score >= FIT_FLOORS.promising ? (
            <span
              className="jobs-role-tile__match"
              data-band={fitBand(score)}
              title={`${matchBand(score).verdict}: your résumé matches ${score}%`}
            >
              {score}% match
            </span>
          ) : null}
        </div>
        <h3 className="jobs-role-tile__title">
          <Link
            id={titleId}
            to={searchJobPath(job.id)}
            title={tileTitle}
            className="jobs-role-tile__link"
          >
            {job.title}
          </Link>
        </h3>
        {where ? <p className="jobs-role-tile__meta">{where}</p> : null}
        <div className="jobs-role-tile__foot">
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            {days === 0 ? <span className="jobs-role-tile__new">New today</span> : null}
            {mode ? <span className="jobs-tag">{mode}</span> : null}
            {pay ? <span className="jobs-role-tile__pay">{pay}</span> : null}
            {days != null && days > 0 ? (
              <span className="jobs-role-tile__age">{ageLabel(days)}</span>
            ) : null}
          </span>
          {onSave ? <SaveControl job={job} saved={saved} onSave={onSave} /> : null}
        </div>
      </article>
    </li>
  );
}

function CompanyTile({
  company,
  starred = false,
}: {
  company: DirectoryCompany;
  starred?: boolean;
}) {
  return (
    <li className="min-w-0">
      <Link
        to={jobSearchPath({ company: company.slug || company.name })}
        className="jobs-company-tile"
        title={`Open roles at ${company.name}`}
      >
        <CompanyLogo name={company.name} slug={company.slug} logoUrl={company.logoUrl} size="md" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1 truncate text-[length:var(--fs-sm)] font-semibold text-ink">
            <span className="truncate">{company.name}</span>
            {starred ? (
              <Star
                className="size-3 shrink-0 fill-current text-amber-500"
                aria-label="Starred company"
              />
            ) : null}
          </span>
          <span className="block truncate text-[length:var(--fs-xs)] tabular-nums text-ink3">
            {formatCount(company.openRoles)} open {company.openRoles === 1 ? 'role' : 'roles'}
            {company.newRoles7d > 0 ? (
              <span className="text-[var(--good)]">
                {' '}
                · +{formatCount(company.newRoles7d)} this week
              </span>
            ) : null}
          </span>
        </span>
      </Link>
    </li>
  );
}

type RoleDiscoverFilter = 'all' | 'fit' | 'remote' | 'pay';

/**
 * Home's discovery rows: the newest roles on the board (fit, work mode, pay,
 * and Save right on the tile) and the companies hiring most, each with a way
 * into its full view.
 */
export function HomeDiscover({ data, now }: { data: HomeDiscoverData; now: number }) {
  const { newest, companies, matches, savedJobIds, saveRole, retry } = data;
  const { prefs } = useJobsUiPrefs();
  const [roleFilter, setRoleFilter] = useState<RoleDiscoverFilter>('all');
  const [starredOnly, setStarredOnly] = useState(false);

  const starredSet = useMemo(
    () => new Set((prefs.starredCompanies ?? []).map((s) => s.toLowerCase())),
    [prefs.starredCompanies],
  );
  const isCompanyStarred = (c: DirectoryCompany) =>
    starredSet.has((c.slug || '').toLowerCase()) ||
    starredSet.has((c.id || '').toLowerCase()) ||
    starredSet.has((c.name || '').toLowerCase());

  const hasMatchScores = Object.values(matches).some(
    (s) => typeof s === 'number' && s >= STRONG_FIT_SCORE,
  );
  const filteredRoles = useMemo(() => {
    if (newest.status !== 'ready') return [];
    return newest.data.filter((job) => {
      if (roleFilter === 'fit') return (matches[job.id] ?? 0) >= STRONG_FIT_SCORE;
      if (roleFilter === 'remote') return jobWorkMode(job) === 'remote';
      if (roleFilter === 'pay') return Boolean(salaryLabel(job));
      return true;
    });
  }, [matches, newest, roleFilter]);

  const orderedCompanies = useMemo(() => {
    if (companies.status !== 'ready') return [];
    const list = [...companies.data.items].sort((a, b) => {
      const aStar = isCompanyStarred(a) ? 1 : 0;
      const bStar = isCompanyStarred(b) ? 1 : 0;
      return bStar - aStar;
    });
    return starredOnly && list.some(isCompanyStarred) ? list.filter(isCompanyStarred) : list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companies, starredOnly, starredSet]);

  const starredVisibleCount =
    companies.status === 'ready' ? companies.data.items.filter(isCompanyStarred).length : 0;
  const companyTotal = companies.status === 'ready' ? companies.data.total : 0;
  if (newest.status === 'error' && companies.status === 'error') {
    return (
      <div className="jobs-catalog-unavailable" role="status">
        <CloudOff className="size-5 shrink-0" aria-hidden />
        <span>Jobs and companies couldn’t load.</span>
        <button type="button" onClick={retry}>
          <RefreshCw className="size-3.5" aria-hidden />
          Try again
        </button>
      </div>
    );
  }
  return (
    <div className="jobs-home-columns jobs-home-discover">
      <DiscoverSection
        id="jobs-home-newest"
        title="New on the board"
        toolbar={
          newest.status === 'ready' && newest.data.length > 1 ? (
            <div
              className="flex flex-wrap items-center gap-1"
              role="group"
              aria-label="Filter new roles on the board"
            >
              {(
                [
                  ['all', 'All'],
                  ...(hasMatchScores ? ([['fit', 'Strong fit']] as const) : []),
                  ['remote', 'Remote'],
                  ['pay', 'With pay'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={roleFilter === id}
                  onClick={() => setRoleFilter(id)}
                  className={cn(
                    'rounded-full border px-2.5 py-0.5 text-[length:var(--fs-2xs)] font-medium transition-colors',
                    roleFilter === id
                      ? 'border-[var(--jh-line)] bg-[var(--jobs-muted-fill)] text-ink'
                      : 'border-edge bg-panel text-ink3 hover:text-ink',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : undefined
        }
        more={{ label: 'All jobs', to: JOBS_PATHS.search }}
      >
        {newest.status === 'loading' ? (
          <ul aria-busy="true" aria-label="Loading roles" className="jobs-role-grid">
            {Array.from({ length: 6 }, (_, i) => (
              <li key={i}>
                <Skeleton className="h-[7.25rem] w-full rounded-[calc(var(--radius)+0.25rem)]" />
              </li>
            ))}
          </ul>
        ) : newest.status === 'error' ? (
          <Unavailable what="New roles" onRetry={retry} />
        ) : newest.data.length === 0 ? (
          <p className="jobs-home-empty">No roles are open right now. Check back soon.</p>
        ) : filteredRoles.length === 0 ? (
          <p className="jobs-home-empty">
            No roles match this quick filter.{' '}
            <button type="button" onClick={() => setRoleFilter('all')} className="jobs-card__link">
              Show all new roles
            </button>
          </p>
        ) : (
          <ul className="jobs-role-grid">
            {filteredRoles.map((job) => (
              <RoleTile
                key={job.id}
                job={job}
                now={now}
                score={matches[job.id]}
                saved={savedJobIds.has(job.id)}
                onSave={saveRole}
              />
            ))}
          </ul>
        )}
      </DiscoverSection>

      <DiscoverSection
        id="jobs-home-companies"
        title="Companies hiring now"
        hint={companyTotal > 0 ? `${formatCount(companyTotal)} companies hiring` : undefined}
        toolbar={
          starredVisibleCount > 0 ? (
            <button
              type="button"
              aria-pressed={starredOnly}
              onClick={() => setStarredOnly((v) => !v)}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[length:var(--fs-2xs)] font-medium transition-colors',
                starredOnly
                  ? 'border-[var(--jh-line)] bg-[var(--jobs-muted-fill)] text-ink'
                  : 'border-edge bg-panel text-ink3 hover:text-ink',
              )}
            >
              <Star className="size-3" aria-hidden />
              Starred ({starredVisibleCount})
            </button>
          ) : undefined
        }
        more={{ label: 'All companies', to: JOBS_PATHS.companies }}
      >
        {companies.status === 'loading' ? (
          <ul aria-busy="true" aria-label="Loading companies" className="jobs-company-grid">
            {Array.from({ length: 8 }, (_, i) => (
              <li key={i}>
                <Skeleton className="h-16 w-full rounded-[calc(var(--radius)+0.25rem)]" />
              </li>
            ))}
          </ul>
        ) : companies.status === 'error' ? (
          <Unavailable what="Companies" onRetry={retry} />
        ) : orderedCompanies.length === 0 ? (
          <p className="jobs-home-empty">Companies appear here as soon as their roles are in.</p>
        ) : (
          <ul className="jobs-company-grid">
            {orderedCompanies.map((company) => (
              <CompanyTile
                key={company.slug || company.id}
                company={company}
                starred={isCompanyStarred(company)}
              />
            ))}
          </ul>
        )}
      </DiscoverSection>
    </div>
  );
}
