import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { useJobsStudioOptional, useStudioDockInline } from '@jobs/shell/studio/JobsStudioContext';
import { JobPreview } from './JobPreview';
import {
  BellPlus,
  BookmarkPlus,
  Bot,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  EyeOff,
  Loader2,
  LocateFixed,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { track } from '@/lib/analytics/track';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { useMediaQuery } from '@/lib/utils/useMediaQuery';
import { useDebouncedValue } from '@jobs/hooks/useDebouncedValue';
import { salaryLabel } from '@jobs/lib/format';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import { Button } from '@linearbits/shared/ui/formControls';
import { Pager } from '@linearbits/shared/ui/Pager';
import { Notice, Skeleton } from '@linearbits/design/components';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { normalizeFacetCountMap, tallyFacetValues } from './facetCounts';
import {
  formatJobLocation,
  jobWorkMode,
  WORK_MODE_LABELS,
} from '@jobs/shell/jobs/data/jobLocation';
import { departmentLabel, seniorityLabel } from '@jobs/shell/jobs/data/jobLabels';
import { extractSkills } from '@jobs/shell/jobs/data/jobDigest';
import { skillLabel } from '@jobs/shell/jobs/data/skillSpans';
import { stageOf, statusLabel } from '../applications/pipelineMeta';
import { CompanyAvatar, MatchRing, ghostLabel, sourceLabel } from '../shared/hubUi';
import type {
  Application,
  JobsPage,
  JobStats,
  JobSummary,
  MatchMap,
} from '@jobs/shell/jobs/data/jobsApi';
import type { BoardEligibility, MatchCoverage } from '@jobs/lib/types/jobTypes';
import { jobIsClosed } from './jobAvailability';
import { SkillHoverProvider, SkillHoverZone } from '@jobs/shell/jobs/detail';
import { JobCompareDialog } from './JobCompareDialog';
import { JobComparisonTray } from './JobComparisonTray';
import {
  discoverySurfaceFromSearch,
  discoverySurfaceToSearchParams,
  jobDiscoveryPanelId,
  jobDiscoveryTabId,
  JobDiscoveryInsights,
  JobDiscoveryTabs,
  type JobDiscoverySurface,
} from './JobDiscoverySurfaces';
import { JOBS_SAVE_SEARCH_EVENT } from '../shared/SavedSearchesPanel';
import {
  resolveJobSearchSort,
  resolveJobSearchView,
  updateJobSearchPrefs,
  useJobSearchPrefs,
} from '@/store/user-prefs/jobSearchPrefs';
import { useJobsSiteConfig } from '@jobs/hooks/useJobsSiteConfig';
import { LocationAutocomplete } from './LocationAutocomplete';
import { DEFAULT_NEARBY_RADIUS_MI, type NearbyPlace } from './nearbyLocation';
import { useNearbyLocation } from './useNearbyLocation';
import { JOB_COMPARE_LIMIT, useJobComparison } from './useJobComparison';
import { ActiveFilterChips } from './ActiveFilterChips';
import { FilterColumn, SingleFacetList } from './JobsFilterColumn';
import { VirtualJobRows } from './VirtualJobRows';
import { JobsFilterBar } from './JobsFilterBar';
import { RecentJobsMenu } from './RecentJobsMenu';
import { ShortlistMenu } from './ShortlistMenu';
import { anyJobsPopoverOpen } from './FilterDropdown';
import { useJobsDensity } from '@jobs/shell/layout/useJobsDensity';
import { JobSearchTypeahead } from './JobSearchTypeahead';
import { JobSearchEmptyResults } from './JobSearchEmptyResults';
import { jobLogoUrl } from './jobLogo';
import { displayMatchScore } from './matchExplain';
import '../shared/jobSearch.css';
import './jobSearchBoard.css';
import type { RoleCounts } from './useJobsCatalog';
import { clearedEligibility } from './boardEligibilityState';
import {
  countActiveFilters,
  EMPTY_JOBS_FILTER,
  RADIUS_MI_OPTIONS,
  type JobsFilterState,
} from './jobsFilterConstants';
import { TOUR_ANCHORS, tourAnchor } from '@/surfaces/learning/learn/tour';

export type { JobsFilterState } from './jobsFilterConstants';
export { EMPTY_JOBS_FILTER, SingleFacetList };

/** True when a modal dialog (detail drawer, compare, or the filters sheet) is
 *  open, so board-level `/` and Escape shortcuts don't leak into it. */
function anyModalDialogOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]') != null;
}

const EMPTY_PRIMARY =
  'jobs-primary-btn inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-[length:var(--fs-xs)] font-semibold';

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
]);

/**
 * One search field: what (role, stack, company) and where (city, Near me,
 * radius) share a single bar, the way a seeker reads the question.
 */
function SearchShell({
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
            placeholder={
              nearMeActive && nearMeLabel
                ? `Near ${nearMeLabel}`
                : 'City, state, country, or remote'
            }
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
              <ChevronDown
                className="pointer-events-none absolute right-1.5 h-3 w-3 text-ink3"
                aria-hidden
              />
            </label>
          )}
          <button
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
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <LocateFixed className="h-4 w-4" aria-hidden />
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

function JobCardSkeleton() {
  return (
    <div className="jobs-card flex min-h-[15rem] flex-col">
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-center gap-2.5">
          <Skeleton className="h-7 w-7 shrink-0 rounded-md" />
          <Skeleton className="h-3 w-1/3" />
          <Skeleton className="ml-auto h-8 w-8 shrink-0 rounded-full" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-3 w-3/5" />
        </div>
        <Skeleton className="h-3.5 w-1/4" />
        <div className="flex gap-1">
          <Skeleton className="h-5 w-14 rounded-md" />
          <Skeleton className="h-5 w-16 rounded-md" />
          <Skeleton className="h-5 w-12 rounded-md" />
        </div>
        <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
      </div>
      <div className="flex justify-end gap-1.5 border-t border-[var(--jobs-hairline)] px-4 py-2.5">
        <Skeleton className="h-8 w-16" />
        <Skeleton className="h-8 w-16" />
      </div>
    </div>
  );
}

function JobRowSkeleton() {
  return (
    <div className="flex h-[62px] items-center gap-3 rounded-[calc(var(--radius)+4px)] border border-edge bg-panel px-3">
      <Skeleton className="h-10 w-10 shrink-0 rounded-[10px]" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Skeleton className="h-3.5 w-2/5" />
        <Skeleton className="h-3 w-1/3" />
      </div>
      <Skeleton className="hidden h-5 w-24 shrink-0 rounded-full md:block" />
      <Skeleton className="h-8 w-16 shrink-0 rounded-lg" />
      <Skeleton className="h-8 w-16 shrink-0 rounded-lg" />
    </div>
  );
}

export function JobsBoard({
  jobs,
  displayJobs = jobs,
  unseenOnly = false,
  onToggleUnseenOnly,
  stats,
  loading,
  filter,
  sources,
  departments,
  facets,
  roleCounts,
  total,
  page,
  totalPages,
  pageSize,
  error,
  matches,
  hasActiveResume,
  eligibility = null,
  matchCoverage = null,
  matchPending = false,
  matchSelectionResolved,
  applicationsByJob,
  canSave,
  guestSave = false,
  selectedJobId = null,
  hiddenCount = 0,
  onHideJob,
  onHideSelected,
  onRestoreHidden,
  hiddenCompanies,
  onHideCompany,
  onUnhideCompany,
  onUnhideAllCompanies,
  onMutesChanged,
  viewedJobIds,
  savedSearches,
  onFilter,
  onPageChange,
  onRetry,
  onOpen,
  onSave,
  onSaveSelected,
  onSelectedSaved,
  onUnsave,
  onAIApply,
  aiApplyProLocked = false,
  aiQueuedAppIds,
  aiApplyingJobId = null,
}: {
  jobs: JobSummary[];
  displayJobs?: JobSummary[];
  unseenOnly?: boolean;
  onToggleUnseenOnly?: () => void;
  stats: JobStats | null;
  loading: boolean;
  filter: JobsFilterState;
  sources: string[];
  departments: string[];
  facets: NonNullable<JobsPage['facets']>;
  /** Postings per tech role for the other filters; null until the server reports them. */
  roleCounts: RoleCounts | null;
  total: number;
  page: number;
  totalPages: number;
  pageSize: number;
  error: string | null;
  matches: MatchMap;
  hasActiveResume: boolean;
  eligibility?: BoardEligibility | null;
  matchCoverage?: MatchCoverage | null;
  /** Résumé fit for the page is still being scored. */
  matchPending?: boolean;
  /** True once résumé selection has settled; until then `hasActiveResume` is
   *  false simply because the fetch is in flight. */
  matchSelectionResolved?: boolean;
  applicationsByJob: Map<string, Application>;
  canSave: boolean;
  guestSave?: boolean;
  selectedJobId?: string | null;
  hiddenCount?: number;
  onHideJob?: (jobId: string) => void;
  onHideSelected?: (jobIds: string[]) => void;
  onRestoreHidden?: () => void;
  /** Companies hidden from results (lower-cased names), listed under More filters. */
  hiddenCompanies?: readonly string[];
  /** "Not interested in <company>" from a card's ⋯ menu. */
  onHideCompany?: (job: JobSummary) => void;
  onUnhideCompany?: (name: string) => void;
  onUnhideAllCompanies?: () => void;
  /** Signed in: account mutes are listed in More filters; reload results after an unmute. */
  onMutesChanged?: () => void;
  /** Roles the user opened before, shown as visited on their cards. */
  viewedJobIds?: ReadonlySet<string>;
  savedSearches?: ReactNode;
  onFilter: (next: JobsFilterState) => void;
  onPageChange: (page: number) => void;
  onRetry: () => void;
  onOpen: (id: string) => void;
  onSave: (jobId: string) => Promise<string | null>;
  /** Saves one of several selected roles without its own confirmation. */
  onSaveSelected?: (jobId: string) => Promise<string | null>;
  /** Confirms a bulk save once, with how many roles it saved. */
  onSelectedSaved?: (count: number) => void;
  onUnsave?: (applicationId: string) => Promise<string | null>;
  onAIApply?: (job: JobSummary) => Promise<void> | void;
  aiApplyProLocked?: boolean;
  aiQueuedAppIds?: ReadonlySet<string> | undefined;
  aiApplyingJobId?: string | null;
}) {
  const activeCount = countActiveFilters(filter, eligibility);
  const filtered = activeCount > 0;
  // Only surface the resume-fit filter once scores actually exist, so it never
  // presents a control that would filter to nothing (guests / mid-load).
  const matchScoringActive = hasActiveResume && Object.keys(matches).length > 0;
  const facetSources = useMemo(() => {
    const available = Array.from(
      new Set([
        ...facets.sources,
        ...jobs.map(({ source }) => source).filter(Boolean),
        ...(filter.source ? [filter.source] : []),
      ]),
    ).sort();
    return available.length > 0 ? available : sources;
  }, [facets.sources, filter.source, jobs, sources]);
  const departmentFacetCounts = useMemo(() => {
    const server = normalizeFacetCountMap(facets.counts?.departments);
    if (server && Object.keys(server).length > 0) return server;
    return tallyFacetValues(
      jobs.map(({ department }) => department).filter((value): value is string => Boolean(value)),
    );
  }, [facets.counts?.departments, jobs]);
  const nearby = useNearbyLocation();
  const nearMeActive = nearby.isNearMeActive(filter);
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const restoredNearbyRef = useRef(false);
  const discoveryDefaultsAppliedRef = useRef(false);
  const discoverySortDefaultAppliedRef = useRef(false);
  const pendingPresetRef = useRef<Partial<JobsFilterState> | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const filterTriggerRef = useRef<HTMLButtonElement>(null);
  const filterDialogRef = useRef<HTMLElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const deckRef = useRef<HTMLDivElement>(null);
  // The sticky deck's height: cards scroll under it, so keyboard reveal and
  // the preview pane offset by it.
  const [deckHeight, setDeckHeight] = useState(0);
  useEffect(() => {
    const deck = deckRef.current;
    if (!deck || typeof ResizeObserver === 'undefined') return;
    const measure = () =>
      setDeckHeight(
        getComputedStyle(deck).position === 'sticky'
          ? Math.round(deck.getBoundingClientRect().height)
          : 0,
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(deck);
    return () => observer.disconnect();
  }, []);
  const [searchParams, setSearchParams] = useSearchParams();
  const surface = discoverySurfaceFromSearch(searchParams);
  const setSurface = useCallback(
    (next: JobDiscoverySurface, opts?: { replace?: boolean }) => {
      setSearchParams((current) => discoverySurfaceToSearchParams(current, next), {
        replace: opts?.replace ?? false,
      });
    },
    [setSearchParams],
  );
  const prefs = useJobSearchPrefs();
  const site = useJobsSiteConfig();
  const density = resolveJobSearchView(prefs, site.defaultView);
  const savedSort = resolveJobSearchSort(prefs, site.defaultSort);
  const defaultsRef = useRef({ sort: savedSort, workMode: prefs.defaultWorkMode });
  defaultsRef.current = { sort: savedSort, workMode: prefs.defaultWorkMode };
  const {
    bulkError,
    bulkSave,
    bulkSaving,
    clearSelection,
    closeCompare,
    compareOpen,
    openCompare,
    removeSelected,
    selected,
    selectedJobs,
    toggleSelect,
    unsavedSelectedCount,
  } = useJobComparison({
    applicationsByJob,
    onSave: onSaveSelected ?? onSave,
    ...(onSelectedSaved ? { onSaved: onSelectedSaved } : {}),
  });
  const [sheetOpen, setFiltersOpen] = useState(false);
  const desktop = useMediaQuery('(min-width: 1280px)');
  const studio = useJobsStudioOptional();
  const inlineDock = useStudioDockInline();
  const dockPreview =
    inlineDock && studio?.prefs.rightOpen === true && studio.prefs.rightTab === 'inspector';
  const debouncedQuery = useDebouncedValue(filter.query.trim(), 1500);
  const signedIn = !guestSave;
  const typeDensity = useJobsDensity();
  // A soft/transient load error keeps the last good results and surfaces a
  // dismissible banner; clear the dismissal once the error resolves so an
  // identical error later can announce itself again.
  const [dismissedError, setDismissedError] = useState<string | null>(null);
  useEffect(() => {
    if (!error) setDismissedError(null);
  }, [error]);
  const showErrorBanner = Boolean(error) && jobs.length > 0 && error !== dismissedError;

  // A preset returns to Browse first and filters once that navigation has
  // committed. Router navigations land in a transition, so filtering in the
  // same tick would let the panel switch rewrite the URL from a stale query
  // and drop the filter the parent just synced into it.
  useEffect(() => {
    const patch = pendingPresetRef.current;
    if (!patch || surface !== 'jobs') return;
    pendingPresetRef.current = null;
    onFilter({ ...filterRef.current, ...patch });
  }, [surface, onFilter]);

  const closeFilters = useCallback(() => setFiltersOpen(false), []);
  useFocusTrap(sheetOpen, filterDialogRef, {
    onEscape: closeFilters,
    restoreFocusRef: filterTriggerRef,
  });
  useBodyScrollLock(sheetOpen);

  // One search event per settled query, not per keystroke.
  useEffect(() => {
    if (debouncedQuery) track('jobs_search', { signed_in: signedIn ? 'yes' : 'no' });
  }, [debouncedQuery, signedIn]);

  const clearAllFilters = useCallback(() => {
    nearby.clear();
    onFilter({ ...EMPTY_JOBS_FILTER, ...clearedEligibility(eligibility) });
  }, [eligibility, nearby, onFilter]);

  // The saved-search form lives on Browse; from Insights, switch first and open
  // it once the panel (and its listener) has mounted.
  const pendingSaveSearchRef = useRef(false);
  const requestSaveSearch = useCallback(() => {
    if (surface === 'jobs') {
      window.dispatchEvent(new CustomEvent(JOBS_SAVE_SEARCH_EVENT));
      return;
    }
    pendingSaveSearchRef.current = true;
    setSurface('jobs');
  }, [setSurface, surface]);
  useEffect(() => {
    if (!pendingSaveSearchRef.current || surface !== 'jobs') return;
    pendingSaveSearchRef.current = false;
    window.dispatchEvent(new CustomEvent(JOBS_SAVE_SEARCH_EVENT));
  }, [surface]);

  const setDensityPersisted = useCallback((next: 'grid' | 'list') => {
    updateJobSearchPrefs({ view: next });
  }, []);

  // "/" focuses search; Escape clears selection / closes the comparison.
  const [previewPreference, setSplitPreview] = useState<boolean | null>(null);
  const splitPreview = previewPreference ?? desktop;
  const viewedOnPageCount = useMemo(
    () => (viewedJobIds ? jobs.filter((job) => viewedJobIds.has(job.id)).length : 0),
    [jobs, viewedJobIds],
  );
  const [focusedJobId, setFocusedJobId] = useState<string | null>(selectedJobId);
  // j/k scroll the newly focused role into view (clicks don't need it).
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  const focusByKey = useCallback((id: string) => {
    setFocusedJobId(id);
    setReveal((prev) => ({ id, n: (prev?.n ?? 0) + 1 }));
  }, []);
  const openCard = useCallback(
    (id: string) => {
      setFocusedJobId(id);
      onOpen(id);
    },
    [onOpen],
  );
  useEffect(() => {
    if (selectedJobId) setFocusedJobId(selectedJobId);
  }, [selectedJobId]);

  const toggleSplitPreview = useCallback(() => {
    if (!splitPreview && !focusedJobId && displayJobs[0]) setFocusedJobId(displayJobs[0].id);
    setSplitPreview(!splitPreview);
  }, [displayJobs, focusedJobId, splitPreview]);

  const focusedIndex = useMemo(
    () => (focusedJobId ? displayJobs.findIndex((item) => item.id === focusedJobId) : -1),
    [displayJobs, focusedJobId],
  );
  const previewJob =
    splitPreview && displayJobs.length > 0
      ? ((focusedIndex >= 0 ? displayJobs[focusedIndex] : displayJobs[0]) ?? null)
      : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (anyJobsPopoverOpen()) return;
      if (e.key === '/' && !typing && !anyModalDialogOpen()) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'Escape' && !anyModalDialogOpen()) {
        if (e.defaultPrevented || typing) return;
        if (compareOpen) closeCompare();
        else if (selected.size > 0) clearSelection();
      } else if (!typing && !anyModalDialogOpen() && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (displayJobs.length === 0) return;
        const focused = displayJobs[focusedIndex];
        if (e.key === 'j' || e.key === 'ArrowDown') {
          e.preventDefault();
          const next = displayJobs[Math.min(displayJobs.length - 1, Math.max(0, focusedIndex + 1))];
          if (next) focusByKey(next.id);
        } else if (e.key === 'k' || e.key === 'ArrowUp') {
          e.preventDefault();
          const next = displayJobs[Math.max(0, focusedIndex - 1)];
          if (next) focusByKey(next.id);
        } else if (focused && e.key === 'Enter' && target === document.body) {
          e.preventDefault();
          onOpen(focused.id);
        } else if (focused && e.key === 's' && canSave) {
          e.preventDefault();
          const app = applicationsByJob.get(focused.id);
          if (app && onUnsave && app.status === 'saved') void onUnsave(app.id);
          else if (!app) void onSave(focused.id);
        } else if (focused && e.key === 'c') {
          e.preventDefault();
          toggleSelect(focused);
        } else if (focused && e.key === 'h' && onHideJob) {
          e.preventDefault();
          onHideJob(focused.id);
        } else if (e.key === 'p' && desktop) {
          // The pane only exists on wide screens; elsewhere p would toggle nothing visible.
          e.preventDefault();
          toggleSplitPreview();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    compareOpen,
    selected.size,
    clearSelection,
    closeCompare,
    displayJobs,
    focusedIndex,
    onOpen,
    canSave,
    applicationsByJob,
    onSave,
    onUnsave,
    toggleSelect,
    onHideJob,
    toggleSplitPreview,
    focusByKey,
    desktop,
  ]);

  const handlePageChange = useCallback(
    (nextPage: number) => {
      onPageChange(nextPage);
      requestAnimationFrame(() => boardRef.current?.scrollIntoView?.({ block: 'start' }));
    },
    [onPageChange],
  );

  useEffect(() => {
    const current = filterRef.current;
    const saved = defaultsRef.current;
    const next = { ...current };
    const routeParams =
      typeof window === 'undefined' ? null : new URLSearchParams(window.location.search);
    let changed = false;

    // A saved "Best match" default must wait for résumé selection: on the first
    // commit `hasActiveResume` is still false because the résumé fetch is in
    // flight, and latching then would silently downgrade it to "fresh".
    const sortDefaultReady = saved.sort !== 'match' || (matchSelectionResolved ?? hasActiveResume);
    if (!discoverySortDefaultAppliedRef.current && sortDefaultReady) {
      discoverySortDefaultAppliedRef.current = true;
      if (
        !routeParams?.has('sort') &&
        current.sort === EMPTY_JOBS_FILTER.sort &&
        saved.sort !== current.sort
      ) {
        const defaultSort = saved.sort === 'match' && !hasActiveResume ? 'fresh' : saved.sort;
        if (defaultSort !== current.sort) {
          next.sort = defaultSort;
          changed = true;
        }
      }
    }
    if (!discoveryDefaultsAppliedRef.current) {
      discoveryDefaultsAppliedRef.current = true;
      if (
        !routeParams?.has('workMode') &&
        !routeParams?.has('remote') &&
        !current.workMode &&
        !current.remoteOnly &&
        saved.workMode
      ) {
        next.workMode = saved.workMode;
        changed = true;
      }
    }
    if (changed) {
      // The Near me restore below runs in this same commit; it must build on
      // these defaults, not on the render's stale filter.
      filterRef.current = next;
      onFilter(next);
    }
  }, [hasActiveResume, matchSelectionResolved, onFilter]);

  // Return visits: re-apply the last Near me place without requesting GPS again.
  useEffect(() => {
    if (restoredNearbyRef.current) return;
    restoredNearbyRef.current = true;
    if (!nearby.place) return;
    const current = filterRef.current;
    if (current.location || (current.nearLat != null && current.nearLng != null)) return;
    const urlSort =
      typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('sort');
    const next: JobsFilterState = {
      ...current,
      location: nearby.place.filterQuery,
      nearLat: nearby.place.latitude ?? null,
      nearLng: nearby.place.longitude ?? null,
      radiusMi: current.radiusMi || DEFAULT_NEARBY_RADIUS_MI,
      // An order the link asked for wins over "Nearest".
      sort: nearby.place.latitude != null && !urlSort ? 'distance' : current.sort,
    };
    filterRef.current = next;
    onFilter(next);
  }, [nearby.place, onFilter]);

  const handleNearMe = useCallback(async () => {
    const place = await nearby.requestNearby();
    if (!place) return;
    const hasCoords = place.latitude != null && place.longitude != null;
    onFilter({
      ...filterRef.current,
      // Prefer a city string when geocode worked; a GPS origin otherwise
      // replaces the text filter so a stale city never narrows the radius.
      location: place.filterQuery || (hasCoords ? '' : filterRef.current.location),
      nearLat: place.latitude ?? null,
      nearLng: place.longitude ?? null,
      radiusMi: filterRef.current.radiusMi || DEFAULT_NEARBY_RADIUS_MI,
      sort: hasCoords ? 'distance' : filterRef.current.sort,
    });
  }, [nearby, onFilter]);

  const handleClearNearMe = useCallback(() => {
    nearby.clear();
    const current = filterRef.current;
    onFilter({
      ...current,
      location: '',
      nearLat: null,
      nearLng: null,
      sort: current.sort === 'distance' ? 'fresh' : current.sort,
    });
  }, [nearby, onFilter]);

  const handleSelectLocation = useCallback(
    (place: NearbyPlace) => {
      // Autocomplete origin replaces a prior Near me fix.
      nearby.clear();
      const isCityOrigin =
        place.kind !== 'region' &&
        place.kind !== 'country' &&
        place.latitude != null &&
        place.longitude != null;
      const current = filterRef.current;
      onFilter({
        ...current,
        location: place.filterQuery,
        country:
          place.country && place.country.toLowerCase() !== current.country.toLowerCase()
            ? ''
            : current.country,
        nearLat: isCityOrigin ? (place.latitude ?? null) : null,
        nearLng: isCityOrigin ? (place.longitude ?? null) : null,
        radiusMi: current.radiusMi || DEFAULT_NEARBY_RADIUS_MI,
        sort: isCityOrigin ? 'distance' : current.sort === 'distance' ? 'fresh' : current.sort,
        // Picking "Remote" asks for remote roles, so they must not stay hidden.
        ...(place.kind === 'remote'
          ? { includeRemote: undefined, workMode: 'remote' as const }
          : {}),
      });
    },
    [nearby, onFilter],
  );

  return (
    <div
      ref={boardRef}
      className="flex flex-col"
      style={{ '--jobs-deck-h': `${deckHeight}px` } as React.CSSProperties}
    >
      <section
        ref={deckRef}
        aria-labelledby="search-jobs-heading"
        className="jobs-command-deck"
        {...tourAnchor(TOUR_ANCHORS.jobsSection)}
      >
        <h1 id="search-jobs-heading" className="sr-only">
          Search tech jobs
        </h1>
        <div className="mx-auto flex w-full max-w-[120rem] flex-col gap-2.5 px-3 py-2.5 sm:px-4">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
            <SearchShell
              filter={filter}
              searchRef={searchRef}
              nearMeActive={nearMeActive}
              nearMeLabel={nearby.label}
              nearMeStatus={nearby.status}
              onNearMe={() => void handleNearMe()}
              onClearNearMe={handleClearNearMe}
              onEditLocation={nearby.clear}
              onSelectLocation={handleSelectLocation}
              onFilter={onFilter}
            />
            <div className="flex shrink-0 items-center gap-1.5 self-start lg:self-auto">
              <JobDiscoveryTabs value={surface} onChange={setSurface} />
              <RecentJobsMenu onOpen={openCard} />
              {signedIn ? <ShortlistMenu onOpen={openCard} /> : null}
              {savedSearches ? (
                <button
                  type="button"
                  onClick={requestSaveSearch}
                  title="Save this search and get alerts for new matches"
                  className="jobs-btn-soft !h-9 shrink-0"
                >
                  <BellPlus className="h-4 w-4" aria-hidden />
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
              onClearAll={clearAllFilters}
              onOpenAllFilters={() => setFiltersOpen(true)}
              onDensity={setDensityPersisted}
              onToggleSplitPreview={toggleSplitPreview}
            />
          )}

          {surface === 'jobs' && (
            <ActiveFilterChips
              filter={filter}
              eligibility={eligibility}
              onFilter={onFilter}
              onClearAll={clearAllFilters}
              onReturnFocus={() => searchRef.current?.focus()}
              nearMeActive={nearMeActive}
              nearMeLabel={nearby.label}
              onClearNearMe={nearby.clear}
              omit={PILL_CHIP_KEYS}
              showClearAll={false}
            />
          )}

          {nearby.message && (
            <p
              className="text-pretty text-[length:var(--fs-xs)] text-ink3"
              role="status"
              aria-live="polite"
            >
              {nearby.message}
            </p>
          )}
        </div>
      </section>

      <div className="mx-auto flex w-full max-w-[120rem] flex-col gap-3 px-3 pb-3 pt-2 sm:px-4">
        {surface === 'jobs' ? savedSearches : null}

        {surface === 'insights' ? (
          <JobDiscoveryInsights
            jobs={jobs}
            stats={stats}
            matches={matches}
            applicationsByJob={applicationsByJob}
            hasActiveResume={hasActiveResume}
            scoring={matchPending}
            signals={prefs.signals}
            onApplyPreset={(patch) => {
              pendingPresetRef.current = patch;
              setSurface('jobs');
            }}
          />
        ) : (
          <div
            role="tabpanel"
            id={jobDiscoveryPanelId('jobs')}
            aria-labelledby={jobDiscoveryTabId('jobs')}
            className="flex min-w-0 flex-col gap-3"
          >
            {sheetOpen &&
              createPortal(
                <div
                  data-density={typeDensity}
                  data-hue="sky"
                  className="jobs-app jobs-dialog-backdrop fixed inset-0 z-50 flex justify-end"
                  role="presentation"
                  onMouseDown={(event) => {
                    if (event.currentTarget === event.target) closeFilters();
                  }}
                >
                  <aside
                    ref={filterDialogRef}
                    id="jobs-all-filters"
                    role="dialog"
                    aria-modal="true"
                    aria-label="Job filters"
                    tabIndex={-1}
                    className="h-full w-full overflow-hidden border-l border-edge bg-panel shadow-theme-xl outline-none sm:max-w-[26rem] sm:rounded-l-[calc(var(--radius)+0.5rem)]"
                  >
                    <FilterColumn
                      filter={filter}
                      eligibility={eligibility}
                      sources={facetSources}
                      departments={departments}
                      departmentCounts={departmentFacetCounts}
                      facets={facets}
                      showMatchFloor={matchScoringActive}
                      activeCount={activeCount}
                      total={total}
                      filtered={filtered}
                      guestSave={guestSave}
                      onClose={closeFilters}
                      onClear={clearAllFilters}
                      onFilter={onFilter}
                    />
                  </aside>
                </div>,
                document.body,
              )}
            {showErrorBanner && (
              <div role="alert">
                <Notice
                  badge="Unavailable"
                  badgeTone="warning"
                  title="Showing your last results"
                  description={error ?? undefined}
                  compact
                  actions={
                    <>
                      <Button variant="ghost" size="xs" onClick={onRetry}>
                        Retry
                      </Button>
                      <Button
                        variant="quiet"
                        size="icon"
                        onClick={() => setDismissedError(error)}
                        aria-label="Dismiss error"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden />
                      </Button>
                    </>
                  }
                />
              </div>
            )}

            {loading && jobs.length === 0 ? (
              density === 'list' ? (
                <div className="flex flex-col gap-1.5">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <JobRowSkeleton key={i} />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3 min-[1900px]:grid-cols-4">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <JobCardSkeleton key={i} />
                  ))}
                </div>
              )
            ) : error && jobs.length === 0 ? (
              <JobsEmptyState
                art="search"
                role="alert"
                className="jobs-card"
                title="Couldn’t load jobs"
                hint={error}
                actions={
                  <button type="button" onClick={onRetry} className={EMPTY_PRIMARY}>
                    Try again
                  </button>
                }
              />
            ) : jobs.length === 0 ? (
              <JobSearchEmptyResults
                filter={filter}
                eligibility={eligibility}
                activeCount={activeCount}
                activeTotal={stats?.activeTotal ?? 0}
                nearby={{ active: nearMeActive, label: nearby.label, clear: nearby.clear }}
                onFilter={onFilter}
                onClearAll={clearAllFilters}
                onReturnFocus={() => searchRef.current?.focus()}
                onSaveAlert={savedSearches ? requestSaveSearch : undefined}
              />
            ) : (
              <div
                aria-busy={loading}
                className={cn('flex flex-col gap-3', loading && 'opacity-60 transition-opacity')}
              >
                {loading && (
                  <div
                    role="status"
                    className="flex items-center gap-2 text-[length:var(--fs-xs)] text-ink3"
                  >
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                      aria-hidden
                    />
                    Updating results…
                  </div>
                )}
                <div
                  className={cn(
                    'grid items-start gap-4',
                    previewJob &&
                      !dockPreview &&
                      'xl:grid-cols-[minmax(0,1fr)_22rem] 2xl:grid-cols-[minmax(0,1fr)_25rem]',
                  )}
                >
                  <SkillHoverProvider>
                    <SkillHoverZone>
                      {(stats && stats.newToday > 0 && filter.postedWithinDays === 'any') ||
                      (onToggleUnseenOnly && (viewedOnPageCount > 0 || unseenOnly)) ? (
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          {stats && stats.newToday > 0 && filter.postedWithinDays === 'any' ? (
                            <button
                              type="button"
                              onClick={() => onFilter({ ...filter, postedWithinDays: '1' })}
                              className="inline-flex items-center gap-1.5 rounded-full border border-edge bg-panel px-3 py-1 text-[length:var(--fs-2xs)] font-medium text-ink2 transition-colors hover:border-edge2 hover:text-ink"
                              title="Show roles posted in the last 24 hours"
                            >
                              <span className="jobs-dot jobs-dot--good" aria-hidden />
                              {stats.newToday.toLocaleString()} new today
                            </button>
                          ) : null}
                          {onToggleUnseenOnly && (viewedOnPageCount > 0 || unseenOnly) ? (
                            <button
                              type="button"
                              aria-pressed={unseenOnly}
                              onClick={onToggleUnseenOnly}
                              className={cn(
                                'ml-auto inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[length:var(--fs-2xs)] font-medium transition-colors',
                                unseenOnly
                                  ? 'border-[var(--jh-line)] bg-[var(--jobs-muted-fill)] text-ink'
                                  : 'border-edge bg-panel text-ink3 hover:border-edge2 hover:text-ink',
                              )}
                              title="Hide roles you have already opened on this page"
                            >
                              <EyeOff className="h-3 w-3" aria-hidden />
                              <span>
                                {unseenOnly
                                  ? `Showing ${displayJobs.length} unseen (${viewedOnPageCount} viewed hidden)`
                                  : `Unseen only (${jobs.length - viewedOnPageCount} of ${jobs.length})`}
                              </span>
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                      {unseenOnly && displayJobs.length === 0 ? (
                        <p role="status" className="px-2 py-8 text-center text-sm text-ink3">
                          You’ve viewed all roles on this page.
                        </p>
                      ) : null}
                      <VirtualJobRows
                        jobs={displayJobs}
                        density={density}
                        signalVisibility={prefs.signals}
                        matches={matches}
                        applicationsByJob={applicationsByJob}
                        canSave={canSave}
                        guestSave={guestSave}
                        activeJobId={previewJob?.id ?? focusedJobId}
                        reveal={reveal}
                        stickyOffset={deckHeight}
                        selected={selected}
                        selectDisabled={selected.size >= JOB_COMPARE_LIMIT}
                        onToggleSelect={toggleSelect}
                        onOpen={openCard}
                        onSave={onSave}
                        {...(onUnsave ? { onUnsave } : {})}
                        {...(onHideJob ? { onHide: onHideJob } : {})}
                        {...(onHideCompany ? { onHideCompany } : {})}
                        {...(onAIApply ? { onAIApply } : {})}
                        aiApplyProLocked={aiApplyProLocked}
                        aiQueuedAppIds={aiQueuedAppIds}
                        aiApplyingJobId={aiApplyingJobId}
                        viewedJobIds={viewedJobIds}
                      />
                    </SkillHoverZone>
                  </SkillHoverProvider>

                  {previewJob ? (
                    <JobPreview docked={dockPreview}>
                      <div className="-mt-1 flex items-center justify-between gap-2 border-b border-[var(--jobs-hairline)] pb-2">
                        <span className="text-[length:var(--fs-xs)] font-medium tabular-nums text-ink3">
                          Quick preview · {Math.max(1, displayJobs.indexOf(previewJob) + 1)} /{' '}
                          {displayJobs.length}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label="Previous preview role"
                            disabled={displayJobs.indexOf(previewJob) <= 0}
                            onClick={() => {
                              const previous = displayJobs[displayJobs.indexOf(previewJob) - 1];
                              if (previous) setFocusedJobId(previous.id);
                            }}
                            className="grid size-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink disabled:opacity-40"
                          >
                            <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                          </button>
                          <button
                            type="button"
                            aria-label="Next preview role"
                            disabled={displayJobs.indexOf(previewJob) >= displayJobs.length - 1}
                            onClick={() => {
                              const next = displayJobs[displayJobs.indexOf(previewJob) + 1];
                              if (next) setFocusedJobId(next.id);
                            }}
                            className="grid size-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink disabled:opacity-40"
                          >
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                          </button>
                          <button
                            type="button"
                            aria-label="Close preview"
                            onClick={() => setSplitPreview(false)}
                            className="grid size-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-start gap-2.5">
                        <CompanyAvatar
                          name={previewJob.companyName}
                          logoUrl={jobLogoUrl(previewJob)}
                          slug={previewJob.companySlug}
                          className="h-9 w-9 shrink-0 rounded-lg"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[length:var(--fs-xs)] font-medium text-ink2">
                            {previewJob.companyName}
                          </p>
                          <h4 className="text-sm font-semibold leading-snug tracking-[-0.01em] text-ink">
                            {previewJob.title}
                          </h4>
                        </div>
                        {(() => {
                          const fit = displayMatchScore(
                            matches[previewJob.id] ?? null,
                            previewJob.matchScore ?? null,
                          );
                          return fit != null ? <MatchRing score={fit} size={32} /> : null;
                        })()}
                      </div>

                      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[length:var(--fs-xs)] text-ink3">
                        {[
                          salaryLabel(previewJob),
                          jobWorkMode(previewJob)
                            ? WORK_MODE_LABELS[jobWorkMode(previewJob)!]
                            : null,
                          previewJob.seniority ? seniorityLabel(previewJob.seniority) : null,
                          formatJobLocation(previewJob.location).label || null,
                        ]
                          .filter((item): item is string => Boolean(item))
                          .map((item, index) => (
                            <span
                              key={item}
                              className={cn(
                                index === 0 && salaryLabel(previewJob) && 'font-medium text-ink',
                              )}
                            >
                              {index > 0 ? (
                                <span aria-hidden className="mr-1.5 opacity-60">
                                  ·
                                </span>
                              ) : null}
                              {item}
                            </span>
                          ))}
                      </p>

                      {(() => {
                        const m = matches[previewJob.id];
                        const skills = (
                          m?.matchedSkills.length
                            ? m.matchedSkills
                            : extractSkills(`${previewJob.title} ${previewJob.department ?? ''}`)
                        ).slice(0, 6);
                        if (skills.length === 0) return null;
                        return (
                          <div className="flex flex-wrap gap-1">
                            {skills.map((skill) => (
                              <span key={skill} className="jobs-tag">
                                {skillLabel(skill)}
                              </span>
                            ))}
                          </div>
                        );
                      })()}

                      <dl className="grid gap-1.5 border-t border-[var(--jobs-hairline)] pt-3 text-[length:var(--fs-xs)] text-ink3">
                        <div className="flex items-center justify-between gap-2">
                          <dt>Source</dt>
                          <dd className="truncate text-ink2">
                            {sourceLabel(previewJob.source)}
                            {previewJob.department
                              ? ` · ${departmentLabel(previewJob.department)}`
                              : ''}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <dt>Ghost signal</dt>
                          <dd className="inline-flex items-center gap-1.5 tabular-nums text-ink2">
                            <span
                              className={cn(
                                'jobs-dot',
                                {
                                  low: 'jobs-dot--good',
                                  med: 'jobs-dot--warn',
                                  high: 'jobs-dot--bad',
                                }[ghostLabel(previewJob.ghostScore).level],
                              )}
                              aria-hidden
                            />
                            {Math.round(previewJob.ghostScore)}% risk
                          </dd>
                        </div>
                      </dl>

                      {(() => {
                        const app = applicationsByJob.get(previewJob.id) ?? null;
                        const queued = Boolean(app && aiQueuedAppIds?.has(app.id));
                        const aiBusy = aiApplyingJobId === previewJob.id;
                        return (
                          <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--jobs-hairline)] pt-3">
                            {onAIApply &&
                              !jobIsClosed(previewJob.status) &&
                              app?.status !== 'applied' &&
                              previewJob.applicationChannel !== 'internal' && (
                                <button
                                  type="button"
                                  disabled={aiBusy}
                                  onClick={() => void onAIApply(previewJob)}
                                  className="jobs-btn-hue"
                                >
                                  {aiBusy ? (
                                    <Loader2
                                      className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                                      aria-hidden
                                    />
                                  ) : (
                                    <Bot className="h-3.5 w-3.5" aria-hidden />
                                  )}
                                  {queued
                                    ? 'Wake AI Apply'
                                    : aiApplyProLocked
                                      ? 'AI Apply · Pro'
                                      : 'AI Apply'}
                                </button>
                              )}
                            {canSave && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (app && onUnsave && app.status === 'saved') {
                                    void onUnsave(app.id);
                                  } else if (!app) {
                                    void onSave(previewJob.id);
                                  } else {
                                    onOpen(previewJob.id);
                                  }
                                }}
                                className="jobs-btn-soft"
                              >
                                {app ? (
                                  <>
                                    <span
                                      data-hue={stageOf(app.status).hue}
                                      className="jobs-dot"
                                      aria-hidden
                                    />
                                    {statusLabel(app.status)}
                                  </>
                                ) : (
                                  <>
                                    <BookmarkPlus className="h-3.5 w-3.5" aria-hidden />
                                    Save
                                  </>
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpen(previewJob.id)}
                              className="jobs-btn-soft"
                            >
                              Full posting
                            </button>
                            {isSafeHttpUrl(previewJob.applyUrl) && (
                              <a
                                href={previewJob.applyUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Open employer application for ${previewJob.title}`}
                                data-icon-only
                                className="jobs-btn-soft ml-auto"
                              >
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                              </a>
                            )}
                          </div>
                        );
                      })()}
                    </JobPreview>
                  ) : null}
                </div>
              </div>
            )}

            {totalPages > 1 && (
              <div className="flex flex-col items-center gap-1 border-t border-[var(--jobs-hairline)] pb-2 pt-3">
                <Pager
                  page={page - 1}
                  pageCount={totalPages}
                  onPageChange={(next) => {
                    if (!loading) handlePageChange(next + 1);
                  }}
                  label="Search results pages"
                />
                <p className="text-[length:var(--fs-xs)] tabular-nums text-ink3">
                  Showing {((page - 1) * pageSize + 1).toLocaleString()}–
                  {Math.min(page * pageSize, total).toLocaleString()} of {total.toLocaleString()}{' '}
                  roles
                  {totalPages * pageSize < total ? (
                    <>
                      {' '}
                      · add a filter to see past the first{' '}
                      {(totalPages * pageSize).toLocaleString()}
                    </>
                  ) : null}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {surface === 'jobs' && selected.size > 0 && onHideSelected && (
        <div className="mx-auto mb-2 flex w-fit items-center gap-2 rounded-full border border-edge bg-panel px-3 py-1 text-[length:var(--fs-2xs)] shadow-theme-sm">
          <span className="font-semibold text-ink2">{selected.size} selected</span>
          <button
            type="button"
            onClick={() => {
              onHideSelected(Array.from(selected.keys()));
              clearSelection();
            }}
            className="inline-flex items-center gap-1 font-medium text-ink3 hover:text-ink"
          >
            <EyeOff className="h-3 w-3" aria-hidden />
            Hide selected
          </button>
        </div>
      )}

      {surface === 'jobs' && (
        <JobComparisonTray
          bulkError={bulkError}
          bulkSaving={bulkSaving}
          canSave={canSave}
          guestSave={guestSave}
          jobs={selectedJobs}
          unsavedSelectedCount={unsavedSelectedCount}
          onBulkSave={() => void bulkSave()}
          onClear={() => {
            searchRef.current?.focus();
            clearSelection();
          }}
          onCompare={openCompare}
          onRemove={(id) => {
            if (selected.size === 1) searchRef.current?.focus();
            removeSelected(id);
          }}
        />
      )}

      {surface === 'jobs' && compareOpen && selected.size >= 2 && (
        <JobCompareDialog
          jobs={selectedJobs}
          matches={matches}
          applicationsByJob={applicationsByJob}
          canSave={canSave}
          onClose={closeCompare}
          onRemove={removeSelected}
          onOpen={onOpen}
          onSave={onSave}
        />
      )}
    </div>
  );
}
