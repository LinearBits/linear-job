import type { ReactNode } from 'react';
import { BellPlusIcon, ChevronDownIcon, Loader2Icon, LocateFixedIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { JobsPage } from '@jobs/shell/jobs/data/jobsApi';
import type { BoardEligibility, MatchCoverage } from '@jobs/lib/types/jobTypes';
import { LocationAutocomplete } from './LocationAutocomplete';
import type { NearbyPlace } from './nearbyLocation';
import { JobSearchTypeahead } from './JobSearchTypeahead';
import { JobDiscoveryTabs, type JobDiscoverySurface } from './JobDiscoverySurfaces';
import { RecentJobsMenu } from './RecentJobsMenu';
import { ShortlistMenu } from './ShortlistMenu';
import { JobsFilterBar } from './JobsFilterBar';
import { ActiveFilterChips } from './ActiveFilterChips';
import type { RoleCounts } from './useJobsCatalog';
import { RADIUS_MI_OPTIONS, type JobsFilterState } from './jobsFilterConstants';

/**
 * Filter-chip keys the filter bar already shows as a pill value. What More
 * filters holds (level, job type, visa, quality) shows as a chip instead, so a
 * filter folded into the dropdown is never set out of sight.
 */
const PILL_CHIP_KEYS: ReadonlySet<string> = new Set([
  'q',
  'role',
  'loc',
  'remote',
  'work-mode',
  'posted',
  'salary',
  'job-type',
]);

/**
 * One search field: what (role, stack, company) and where (city, Near me,
 * radius) share a single bar, the way a seeker reads the question.
 */
export function SearchShell({
  filter,
  searchRef,
  nearMeActive,
  nearMeLabel,
  nearMeStatus,
  onFilter,
  onNearMe,
  onClearNearMe,
  onEditLocation,
  onSelectLocation,
}: {
  filter: JobsFilterState;
  searchRef: React.RefObject<HTMLInputElement | null>;
  nearMeActive: boolean;
  nearMeLabel: string | null;
  nearMeStatus: 'idle' | 'requesting' | 'ready' | 'denied' | 'unavailable' | 'error';
  onFilter: (next: JobsFilterState) => void;
  onNearMe: () => void;
  onClearNearMe: () => void;
  onEditLocation: () => void;
  onSelectLocation: (place: NearbyPlace) => void;
}) {
  const requesting = nearMeStatus === 'requesting';
  const hasOrigin = filter.nearLat != null && filter.nearLng != null;
  return (
    <div className="jobs-search-shell flex min-w-0 flex-1 flex-col md:flex-row md:items-stretch">
      <div className="flex min-w-0 items-center md:flex-[1.5]">
        <JobSearchTypeahead
          inputRef={searchRef}
          value={filter.query}
          onChange={(query) => onFilter({ ...filter, query })}
          onPick={(suggestion) =>
            onFilter(
              suggestion.kind === 'company' && suggestion.companySlug
                ? { ...filter, query: '', company: suggestion.companySlug }
                : { ...filter, query: suggestion.label },
            )
          }
          onClear={() => {
            onFilter({ ...filter, query: '' });
            searchRef.current?.focus();
          }}
          aria-label="Search tech jobs"
          placeholder="Role, stack, or company"
          inputClassName="h-11 rounded-none border-0 bg-transparent pl-10 text-[length:var(--fs-sm)] shadow-none focus:border-0 focus:ring-0"
        />
      </div>
      <span aria-hidden className="jobs-search-shell__divider" />
      {/* The location side carries the remote, radius and Near me controls,
          so it gets the same share as the role field or the place is unreadable. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center md:flex-[1.5] md:flex-nowrap">
        <div className="relative min-w-[10rem] flex-1">
          <LocationAutocomplete
            value={filter.location}
            onChange={(location) => {
              onEditLocation();
              onFilter({
                ...filter,
                location,
                // Free-text typing exits a selected / near-me radius origin.
                nearLat: null,
                nearLng: null,
                sort: filter.sort === 'distance' ? 'fresh' : filter.sort,
              });
            }}
            onSelectPlace={onSelectLocation}
            aria-label="Filter by location"
            placeholder={nearMeActive && nearMeLabel ? `Near ${nearMeLabel}` : 'Location or remote'}
            inputClassName="h-11 w-full rounded-none border-0 bg-transparent pl-10 pr-9 text-[length:var(--fs-sm)] text-ink outline-none placeholder:text-ink3"
          />
        </div>
        {/* One group, so on a phone the controls wrap below the field together
            instead of squeezing the picked place down to a few letters. */}
        <div className="ml-auto flex shrink-0 items-center py-1 md:py-0">
          {(Boolean(filter.location) || hasOrigin) &&
            filter.workMode !== 'on_site' &&
            filter.workMode !== 'remote' &&
            filter.workMode !== 'hybrid' && (
              <button
                tabIndex={0}
                type="button"
                aria-pressed={filter.includeRemote !== false}
                title={
                  filter.includeRemote === false
                    ? 'Currently showing location matches only; click to also include eligible remote jobs'
                    : 'Including remote roles eligible for this location; click to show local roles only'
                }
                onClick={() =>
                  onFilter({
                    ...filter,
                    includeRemote: filter.includeRemote === false ? true : false,
                  })
                }
                className={cn(
                  'mr-1 inline-flex h-7 shrink-0 items-center rounded-md border px-2 text-[length:var(--fs-xs)] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                  filter.includeRemote !== false
                    ? 'border-[var(--jh-line)] bg-[var(--jh-glow)]/40 text-ink'
                    : 'border-edge bg-panel text-ink3 hover:border-edge2 hover:text-ink',
                )}
              >
                + Remote
              </button>
            )}
          {hasOrigin && (
            <label className="relative mr-1 flex shrink-0 items-center">
              <span className="sr-only">Search radius</span>
              <select
                value={filter.radiusMi}
                onChange={(event) =>
                  onFilter({
                    ...filter,
                    radiusMi: Number(event.target.value),
                    // A wider circle keeps an order the seeker picked (pay, posted).
                    sort:
                      filter.sort === 'fresh' || filter.sort === 'relevance'
                        ? 'distance'
                        : filter.sort,
                  })
                }
                aria-label="Nearby search radius"
                className="h-7 appearance-none rounded-md border border-edge bg-panel pl-2.5 pr-6 text-[length:var(--fs-xs)] font-medium tabular-nums text-ink outline-none transition-colors hover:border-edge2 focus:ring-2 focus:ring-[var(--jh-glow)]"
              >
                {!RADIUS_MI_OPTIONS.some((mi) => mi === filter.radiusMi) ? (
                  <option value={filter.radiusMi}>{Math.round(filter.radiusMi)} mi</option>
                ) : null}
                {RADIUS_MI_OPTIONS.map((mi) => (
                  <option key={mi} value={mi}>
                    {mi} mi
                  </option>
                ))}
              </select>
              <ChevronDownIcon
                className="pointer-events-none absolute right-1.5 h-3 w-3 text-ink3"
                aria-hidden
              />
            </label>
          )}
          <button
            tabIndex={requesting ? -1 : 0}
            type="button"
            onClick={nearMeActive ? onClearNearMe : onNearMe}
            disabled={requesting}
            aria-pressed={nearMeActive}
            aria-busy={requesting}
            title={
              nearMeActive ? 'Stop searching near your location' : 'Search around your location'
            }
            className={cn(
              'mr-1.5 inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[length:var(--fs-xs)] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:opacity-70',
              nearMeActive
                ? 'bg-[var(--jobs-muted-fill)] text-ink'
                : 'text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
            )}
          >
            {requesting ? (
              <Loader2Icon
                className="h-4 w-4 animate-spin motion-reduce:animate-none"
                aria-hidden
              />
            ) : (
              <LocateFixedIcon className="h-4 w-4" aria-hidden />
            )}
            <span
              className={cn(
                nearMeActive ? 'max-w-[9rem] truncate sm:max-w-[14rem]' : 'sr-only xl:not-sr-only',
              )}
            >
              {requesting
                ? 'Locating…'
                : nearMeActive && nearMeLabel
                  ? `Near ${nearMeLabel}`
                  : 'Near me'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function JobsBoardDeckContent({
  filter,
  searchRef,
  filterTriggerRef,
  surface,
  onSurfaceChange,
  signedIn,
  savedSearches,
  onRequestSaveSearch,
  onOpenCard,
  nearMeActive,
  nearMeLabel,
  nearMeStatus,
  nearbyMessage,
  onNearMe,
  onClearNearMe,
  onEditLocation,
  onSelectLocation,
  facets,
  roleCounts,
  total,
  loading,
  matchScoringActive,
  hasActiveResume,
  eligibility,
  matchCoverage,
  activeCount,
  density,
  splitPreview,
  hiddenCount,
  onRestoreHidden,
  hiddenCompanies,
  onUnhideCompany,
  onUnhideAllCompanies,
  onMutesChanged,
  onFilter,
  onClearAll,
  onOpenAllFilters,
  onDensity,
  onToggleSplitPreview,
}: {
  filter: JobsFilterState;
  searchRef: React.RefObject<HTMLInputElement | null>;
  filterTriggerRef: React.RefObject<HTMLButtonElement | null>;
  surface: JobDiscoverySurface;
  onSurfaceChange: (next: JobDiscoverySurface, opts?: { replace?: boolean }) => void;
  signedIn: boolean;
  savedSearches?: ReactNode;
  onRequestSaveSearch: () => void;
  onOpenCard: (id: string) => void;
  nearMeActive: boolean;
  nearMeLabel: string | null;
  nearMeStatus: 'idle' | 'requesting' | 'ready' | 'denied' | 'unavailable' | 'error';
  nearbyMessage: string | null;
  onNearMe: () => void;
  onClearNearMe: () => void;
  onEditLocation: () => void;
  onSelectLocation: (place: NearbyPlace) => void;
  facets: NonNullable<JobsPage['facets']>;
  roleCounts: RoleCounts | null;
  total: number;
  loading: boolean;
  matchScoringActive: boolean;
  hasActiveResume: boolean;
  eligibility: BoardEligibility | null;
  matchCoverage: MatchCoverage | null;
  activeCount: number;
  density: 'grid' | 'list';
  splitPreview: boolean;
  hiddenCount: number;
  onRestoreHidden?: (() => void) | undefined;
  hiddenCompanies?: readonly string[] | undefined;
  onUnhideCompany?: ((name: string) => void) | undefined;
  onUnhideAllCompanies?: (() => void) | undefined;
  onMutesChanged?: (() => void) | undefined;
  onFilter: (next: JobsFilterState) => void;
  onClearAll: () => void;
  onOpenAllFilters: () => void;
  onDensity: (next: 'grid' | 'list') => void;
  onToggleSplitPreview: () => void;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[120rem] flex-col gap-2.5 px-3 py-2.5 sm:px-4">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <SearchShell
          filter={filter}
          searchRef={searchRef}
          nearMeActive={nearMeActive}
          nearMeLabel={nearMeLabel}
          nearMeStatus={nearMeStatus}
          onNearMe={onNearMe}
          onClearNearMe={onClearNearMe}
          onEditLocation={onEditLocation}
          onSelectLocation={onSelectLocation}
          onFilter={onFilter}
        />
        <div className="flex shrink-0 items-center gap-1.5 self-start lg:self-auto">
          <JobDiscoveryTabs value={surface} onChange={onSurfaceChange} />
          <RecentJobsMenu onOpen={onOpenCard} />
          {signedIn ? <ShortlistMenu onOpen={onOpenCard} /> : null}
          {savedSearches ? (
            <button
              tabIndex={0}
              type="button"
              onClick={onRequestSaveSearch}
              title="Save this search and get alerts for new matches"
              className="jobs-btn-soft !h-9 shrink-0"
            >
              <BellPlusIcon className="h-4 w-4" aria-hidden />
              <span className="sr-only xl:not-sr-only">Save search</span>
            </button>
          ) : null}
        </div>
      </div>

      {surface === 'jobs' && (
        <JobsFilterBar
          ref={filterTriggerRef}
          filter={filter}
          facets={facets}
          roleCounts={roleCounts}
          boardTotal={loading && total === 0 ? null : total}
          total={total}
          loading={loading}
          showMatchFloor={matchScoringActive}
          hasActiveResume={hasActiveResume}
          eligibility={eligibility}
          matchCoverage={matchCoverage}
          activeCount={activeCount}
          density={density}
          splitPreview={splitPreview}
          hiddenCount={onRestoreHidden ? hiddenCount : 0}
          onRestoreHidden={onRestoreHidden}
          {...(hiddenCompanies ? { hiddenCompanies } : {})}
          onUnhideCompany={onUnhideCompany}
          onUnhideAllCompanies={onUnhideAllCompanies}
          onMutesChanged={onMutesChanged}
          onFilter={onFilter}
          onClearAll={onClearAll}
          onOpenAllFilters={onOpenAllFilters}
          onDensity={onDensity}
          onToggleSplitPreview={onToggleSplitPreview}
        />
      )}

      {surface === 'jobs' && (
        <ActiveFilterChips
          filter={filter}
          eligibility={eligibility}
          onFilter={onFilter}
          onClearAll={onClearAll}
          onReturnFocus={() => searchRef.current?.focus()}
          nearMeActive={nearMeActive}
          nearMeLabel={nearMeLabel}
          onClearNearMe={onEditLocation}
          omit={PILL_CHIP_KEYS}
          showClearAll={false}
        />
      )}

      {nearbyMessage && (
        <p
          className="text-pretty text-[length:var(--fs-xs)] text-ink3"
          role="status"
          aria-live="polite"
        >
          {nearbyMessage}
        </p>
      )}
    </div>
  );
}
