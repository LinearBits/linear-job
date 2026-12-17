import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Clock, Compass, Globe, Search, Sparkles, X } from 'lucide-react';
import { track } from '@/lib/analytics/track';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { ROLE_VISUALS } from '@jobs/design/roleVisuals';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import {
  recordRecentJobSearch,
  useJobsUiPrefs,
  type RecentJobSearch,
} from '@jobs/hooks/useJobsUiPrefs';
import { resumeMatchesPath, searchPath } from '@jobs/jobsPaths';
import type { JobSearchSuggestion } from '@jobs/shell/jobs/data/jobsApi';
import type { JobStats } from '@jobs/lib/types/jobTypes';
import { isRoleCategory, ROLE_CATEGORIES, roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { useJobsSiteConfig } from '@jobs/hooks/useJobsSiteConfig';
import { JobSearchTypeahead } from '@jobs/shell/hub/job-search/JobSearchTypeahead';
import { LocationAutocomplete } from '@jobs/shell/hub/job-search/LocationAutocomplete';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { MenuItem, MenuLabel } from '@jobs/shell/hub/shared/JobsCondense';
import {
  DEFAULT_NEARBY_RADIUS_MI,
  milesToKm,
  type NearbyPlace,
} from '@jobs/shell/hub/job-search/nearbyLocation';
import { TOUR_ANCHORS, tourAnchor } from '@/surfaces/learning/learn/tour';

interface SearchDraft {
  query: string;
  company: string;
  location: string;
  place: NearbyPlace | null;
  remote: boolean;
}

/** The search page URL for a Home search. */
function homeSearchHref(draft: SearchDraft, recentOnly = false): string {
  const params = new URLSearchParams();
  if (draft.query.trim()) params.set('q', draft.query.trim());
  if (draft.company) params.set('company', draft.company);
  if (draft.location.trim()) params.set('location', draft.location.trim());
  if (
    draft.place &&
    draft.place.kind !== 'region' &&
    draft.place.kind !== 'country' &&
    draft.place.latitude != null &&
    draft.place.longitude != null
  ) {
    params.set('lat', String(draft.place.latitude));
    params.set('lng', String(draft.place.longitude));
    params.set('radiusKm', String(milesToKm(DEFAULT_NEARBY_RADIUS_MI)));
    params.set('sort', 'distance');
  }
  if (draft.remote) params.set('remote', 'true');
  if (recentOnly) params.set('postedWithinDays', '1');
  const search = params.toString();
  return searchPath(search ? `?${search}` : '');
}

function recentHref(entry: RecentJobSearch): string {
  const params = new URLSearchParams();
  if (entry.company) params.set('company', entry.company);
  else if (entry.query) params.set('q', entry.query);
  if (entry.location) params.set('location', entry.location);
  if (entry.remote) params.set('remote', 'true');
  const search = params.toString();
  return searchPath(search ? `?${search}` : '');
}

function recentLabel(entry: RecentJobSearch): string {
  return (
    [entry.query, entry.location, entry.remote ? 'Remote' : ''].filter(Boolean).join(' · ') ||
    'All jobs'
  );
}

const PRESETS = [
  {
    label: 'Remote only',
    to: () => searchPath('?remote=true'),
    icon: Globe,
    hue: 'teal',
    needsResume: false,
  },
  {
    label: 'Top matches',
    to: () => resumeMatchesPath(),
    icon: Sparkles,
    hue: 'indigo',
    needsResume: true,
  },
] as const;

const RECENT_CHIPS = 3;

function heroSubline(stats: JobStats | null): string {
  const active = Number(stats?.activeTotal);
  if (active === 0) return 'No open tech roles are listed yet.';
  if (!Number.isFinite(active) || active < 0) {
    return 'Search by skill, company, or location.';
  }
  const count = Math.round(active).toLocaleString('en-US');
  const roleLabel = active === 1 ? 'role' : 'roles';
  if (stats?.preview) return `${count} sample tech ${roleLabel}`;
  const total = `${count} open tech ${roleLabel}`;
  const fresh = Number(stats?.newToday);
  return Number.isFinite(fresh) && fresh > 0
    ? `${total} · ${Math.round(fresh).toLocaleString('en-US')} new today`
    : total;
}

function useBrowseRoles() {
  const { featuredRoles } = useJobsSiteConfig();
  const featured = featuredRoles.filter(isRoleCategory);
  return featured.length > 0 ? featured : ROLE_CATEGORIES;
}

export function RoleShortcuts() {
  const roles = useBrowseRoles();
  return (
    <nav aria-label="Explore by role" className="jobs-role-shortcuts">
      <h2 className="jobs-home-section__title">Explore by role</h2>
      <div className="jobs-role-shortcuts__grid">
        {roles.slice(0, 8).map((role) => {
          const { icon: Icon, hue } = ROLE_VISUALS[role];
          return (
            <Link key={role} to={searchPath(`?role=${role}`)} data-hue={hue}>
              <span>
                <Icon className="size-4" aria-hidden />
              </span>
              {roleLabel(role)}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

export function HomeSearchPanel({ stats }: { stats?: JobStats | null }) {
  const navigate = useNavigate();
  const signedIn = useSignedIn();
  const hasResumes = useFeatureFlag('jobs_resumes');
  const titleId = useId();
  const { prefs, update: updatePrefs } = useJobsUiPrefs();
  const browseRoles = useBrowseRoles();
  const [draft, setDraft] = useState<SearchDraft>({
    query: '',
    company: '',
    location: '',
    place: null,
    remote: false,
  });

  /** `label` names a picked company, so the recent search reads (and searches) its name. */
  const go = (next: SearchDraft, label?: string) => {
    track('jobs_search', { signed_in: signedIn ? 'yes' : 'no' });
    recordRecentJobSearch({
      query: next.query.trim() || label || next.company,
      company: next.company,
      location: next.location.trim(),
      remote: next.remote,
    });
    void navigate(homeSearchHref(next));
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    go(draft);
  };

  const pick = (suggestion: JobSearchSuggestion) => {
    const next =
      suggestion.kind === 'company' && suggestion.companySlug
        ? { ...draft, query: '', company: suggestion.companySlug }
        : { ...draft, query: suggestion.label, company: '' };
    setDraft(next);
    go(next, suggestion.kind === 'company' ? suggestion.label : undefined);
  };

  const recent = prefs.recentSearches.slice(0, RECENT_CHIPS);

  return (
    <section
      aria-labelledby={titleId}
      className={signedIn ? 'jobs-hero' : 'jobs-hero jobs-hero--visitor'}
      {...tourAnchor(TOUR_ANCHORS.jobsSearch)}
    >
      <div className="jobs-hero__head">
        <h1 id={titleId} className="jobs-hero__title">
          Find your next <span className="jobs-hero__brand">tech role</span>
        </h1>
        <p className="jobs-hero__sub">{heroSubline(stats ?? null)}</p>
      </div>

      <form role="search" aria-label="Search jobs" onSubmit={submit} className="jobs-hero-search">
        <div className="jobs-hero-search__field jobs-hero-search__field--what">
          <JobSearchTypeahead
            value={draft.query}
            onChange={(query) => setDraft((current) => ({ ...current, query, company: '' }))}
            onPick={pick}
            aria-label="Role, stack, or company"
            placeholder="Job title, skill, or company"
            inputClassName="jobs-hero-search__input"
          />
        </div>
        <span aria-hidden className="jobs-hero-search__divider" />
        <div className="jobs-hero-search__field">
          <LocationAutocomplete
            className="flex-1"
            value={draft.location}
            onChange={(location) => setDraft((current) => ({ ...current, location, place: null }))}
            onSelectPlace={(place) =>
              setDraft((current) => ({ ...current, location: place.filterQuery, place }))
            }
            placeholder="City, state, or country"
            aria-label="City, state, or country"
            inputClassName="jobs-hero-search__input w-full"
          />
        </div>
        <button type="submit" aria-label="Search jobs" className="jobs-hero-search__go">
          <Search className="size-4" aria-hidden />
          <span>Search jobs</span>
        </button>
      </form>

      <div className="jobs-hero__quick">
        <button
          type="button"
          aria-pressed={draft.remote}
          onClick={() => setDraft((current) => ({ ...current, remote: !current.remote }))}
          className="jobs-hero-chip"
        >
          <Globe className="size-3.5" aria-hidden />
          Remote
        </button>
        <Link to={homeSearchHref(draft, true)} className="jobs-hero-chip">
          <Clock className="size-3.5" aria-hidden />
          Last 24 hours
        </Link>
        <FilterDropdown
          label="Browse"
          icon={Compass}
          width={300}
          ariaLabel="Browse quick searches and roles"
          className="jobs-hero-browse"
        >
          {(close) => (
            <div className="flex flex-col gap-px p-1.5">
              <MenuLabel>Quick searches</MenuLabel>
              {PRESETS.filter((item) => hasResumes || !item.needsResume).map(
                ({ label, to, icon, hue }) => (
                  <MenuItem
                    key={label}
                    icon={icon}
                    hue={hue}
                    label={label}
                    to={to()}
                    close={close}
                  />
                ),
              )}
              <MenuLabel>By role</MenuLabel>
              <div role="group" aria-label="Browse by role" className="flex flex-col gap-px">
                {browseRoles.map((category) => (
                  <MenuItem
                    key={category}
                    icon={ROLE_VISUALS[category].icon}
                    hue={ROLE_VISUALS[category].hue}
                    label={roleLabel(category)}
                    to={searchPath(`?role=${category}`)}
                    close={close}
                  />
                ))}
              </div>
              {prefs.recentSearches.length > 0 ? (
                <>
                  <MenuLabel>Recent searches</MenuLabel>
                  <div role="group" aria-label="Recent searches" className="flex flex-col gap-px">
                    {prefs.recentSearches.map((entry, idx) => (
                      <MenuItem
                        key={`${recentLabel(entry)}-${idx}`}
                        icon={Clock}
                        label={recentLabel(entry)}
                        to={recentHref(entry)}
                        close={close}
                      />
                    ))}
                  </div>
                  <MenuItem
                    icon={X}
                    label="Clear recent searches"
                    close={close}
                    onClick={() => updatePrefs({ recentSearches: [] })}
                  />
                </>
              ) : null}
            </div>
          )}
        </FilterDropdown>
        {recent.length > 0 ? (
          <ul aria-label="Search again" className="jobs-hero__recent">
            {recent.map((entry, idx) => (
              <li key={`${recentLabel(entry)}-${idx}`}>
                <Link
                  to={recentHref(entry)}
                  title={`Search again: ${recentLabel(entry)}`}
                  className="jobs-hero-chip jobs-hero-chip--quiet"
                >
                  <Clock className="size-3.5" aria-hidden />
                  <span className="max-w-[12rem] truncate">{recentLabel(entry)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
