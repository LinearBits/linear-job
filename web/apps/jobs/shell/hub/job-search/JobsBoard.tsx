import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useJobsStudioOptional, useStudioDockInline } from '@jobs/shell/studio/JobsStudioContext';
import { track } from '@/lib/analytics/track';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { useMediaQuery } from '@/lib/utils/useMediaQuery';
import { useDebouncedValue } from '@jobs/hooks/useDebouncedValue';
import { normalizeFacetCountMap, tallyFacetValues } from './facetCounts';
import type {
  Application,
  JobsPage,
  JobStats,
  JobSummary,
  MatchMap,
} from '@jobs/shell/jobs/data/jobsApi';
import type { BoardEligibility, MatchCoverage } from '@jobs/lib/types/jobTypes';
import {
  discoverySurfaceFromSearch,
  discoverySurfaceToSearchParams,
  jobDiscoveryPanelId,
  jobDiscoveryTabId,
  JobDiscoveryInsights,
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
import { useJobComparison } from './useJobComparison';
import { SingleFacetList } from './JobsFilterColumn';
import { useJobsDensity } from '@jobs/shell/layout/useJobsDensity';
import '../shared/jobSearch.css';
import './jobSearchBoard.css';
import type { RoleCounts } from './useJobsCatalog';
import { clearedEligibility } from './boardEligibilityState';
import { countActiveFilters, EMPTY_JOBS_FILTER, type JobsFilterState } from './jobsFilterConstants';
import { TOUR_ANCHORS, tourAnchor } from '@/surfaces/learning/learn/tour';
import { JobsBoardDeckContent } from './JobSearchBarShell';
import {
  useJobsBoardFocusAndPreview,
  useJobsBoardKeyboard,
  useJobsBoardLocationAndDefaults,
  useStickyDeckHeight,
} from './useJobsBoardBehavior';
import { JobsBoardResults } from './JobsBoardResults';
import { JobsBoardFilterSheet, JobsBoardSelectionOverlays } from './JobsBoardOverlays';

export type { JobsFilterState } from './jobsFilterConstants';
export { EMPTY_JOBS_FILTER, SingleFacetList };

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
  const newToday = !filtered && !unseenOnly ? (stats?.newToday ?? 0) : 0;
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

  const pendingPresetRef = useRef<Partial<JobsFilterState> | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const filterTriggerRef = useRef<HTMLButtonElement>(null);
  const filterDialogRef = useRef<HTMLElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const deckRef = useRef<HTMLDivElement>(null);
  const deckHeight = useStickyDeckHeight(deckRef);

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

  const { nearby, nearMeActive, filterRef, handleNearMe, handleClearNearMe, handleSelectLocation } =
    useJobsBoardLocationAndDefaults({
      filter,
      savedSort,
      savedWorkMode: prefs.defaultWorkMode,
      hasActiveResume,
      matchSelectionResolved,
      onFilter,
    });

  const comparison = useJobComparison({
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
  }, [surface, onFilter, filterRef]);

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

  const viewedOnPageCount = useMemo(
    () => (viewedJobIds ? jobs.filter((job) => viewedJobIds.has(job.id)).length : 0),
    [jobs, viewedJobIds],
  );

  const focus = useJobsBoardFocusAndPreview({
    displayJobs,
    selectedJobId,
    desktop,
    onOpen,
    searchRef,
  });

  useJobsBoardKeyboard({
    searchRef,
    compareOpen: comparison.compareOpen,
    selectedSize: comparison.selected.size,
    clearSelection: comparison.clearSelection,
    closeCompare: comparison.closeCompare,
    displayJobs,
    focusedIndex: focus.focusedIndex,
    onOpen,
    canSave,
    applicationsByJob,
    onSave,
    onUnsave,
    toggleSelect: comparison.toggleSelect,
    onHideJob,
    toggleSplitPreview: focus.toggleSplitPreview,
    focusByKey: focus.focusByKey,
    desktop,
  });

  const handlePageChange = useCallback(
    (nextPage: number) => {
      onPageChange(nextPage);
      requestAnimationFrame(() => boardRef.current?.scrollIntoView?.({ block: 'start' }));
    },
    [onPageChange],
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
        <JobsBoardDeckContent
          filter={filter}
          searchRef={searchRef}
          filterTriggerRef={filterTriggerRef}
          surface={surface}
          onSurfaceChange={setSurface}
          signedIn={signedIn}
          savedSearches={savedSearches}
          onRequestSaveSearch={requestSaveSearch}
          onOpenCard={focus.openCard}
          nearMeActive={nearMeActive}
          nearMeLabel={nearby.label}
          nearMeStatus={nearby.status}
          nearbyMessage={nearby.message}
          onNearMe={() => void handleNearMe()}
          onClearNearMe={handleClearNearMe}
          onEditLocation={nearby.clear}
          onSelectLocation={handleSelectLocation}
          facets={facets}
          roleCounts={roleCounts}
          total={total}
          loading={loading}
          matchScoringActive={matchScoringActive}
          hasActiveResume={hasActiveResume}
          eligibility={eligibility}
          matchCoverage={matchCoverage}
          activeCount={activeCount}
          density={density}
          splitPreview={focus.splitPreview}
          hiddenCount={hiddenCount}
          onRestoreHidden={onRestoreHidden}
          hiddenCompanies={hiddenCompanies}
          onUnhideCompany={onUnhideCompany}
          onUnhideAllCompanies={onUnhideAllCompanies}
          onMutesChanged={onMutesChanged}
          onFilter={onFilter}
          onClearAll={clearAllFilters}
          onOpenAllFilters={() => setFiltersOpen(true)}
          onDensity={setDensityPersisted}
          onToggleSplitPreview={focus.toggleSplitPreview}
        />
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
            <JobsBoardFilterSheet
              open={sheetOpen}
              typeDensity={typeDensity}
              filterDialogRef={filterDialogRef}
              filter={filter}
              eligibility={eligibility}
              facetSources={facetSources}
              departments={departments}
              departmentFacetCounts={departmentFacetCounts}
              facets={facets}
              matchScoringActive={matchScoringActive}
              activeCount={activeCount}
              total={total}
              filtered={filtered}
              guestSave={guestSave}
              onClose={closeFilters}
              onClear={clearAllFilters}
              onFilter={onFilter}
            />
            <JobsBoardResults
              jobs={jobs}
              displayJobs={displayJobs}
              unseenOnly={unseenOnly}
              onToggleUnseenOnly={onToggleUnseenOnly}
              stats={stats}
              loading={loading}
              error={error}
              showErrorBanner={showErrorBanner}
              onDismissError={() => setDismissedError(error)}
              onRetry={onRetry}
              density={density}
              signals={prefs.signals}
              filter={filter}
              eligibility={eligibility}
              activeCount={activeCount}
              newToday={newToday}
              viewedOnPageCount={viewedOnPageCount}
              nearMeActive={nearMeActive}
              nearMeLabel={nearby.label}
              onClearNearMe={nearby.clear}
              onFilter={onFilter}
              onClearAll={clearAllFilters}
              onReturnFocus={() => searchRef.current?.focus()}
              onSaveAlert={savedSearches ? requestSaveSearch : undefined}
              matches={matches}
              applicationsByJob={applicationsByJob}
              canSave={canSave}
              guestSave={guestSave}
              focusedJobId={focus.focusedJobId}
              focusedIndex={focus.focusedIndex}
              previewJob={focus.previewJob}
              dockPreview={dockPreview}
              reveal={focus.reveal}
              deckHeight={deckHeight}
              selected={comparison.selected}
              onToggleSelect={comparison.toggleSelect}
              onOpenCard={focus.openCard}
              onOpen={onOpen}
              onSave={onSave}
              onUnsave={onUnsave}
              onHideJob={onHideJob}
              onHideCompany={onHideCompany}
              onAIApply={onAIApply}
              aiApplyProLocked={aiApplyProLocked}
              aiQueuedAppIds={aiQueuedAppIds}
              aiApplyingJobId={aiApplyingJobId}
              viewedJobIds={viewedJobIds}
              onFocusByKey={focus.focusByKey}
              onClosePreview={focus.handleClosePreview}
              page={page}
              totalPages={totalPages}
              pageSize={pageSize}
              total={total}
              onPageChange={handlePageChange}
            />
          </div>
        )}
      </div>

      {surface === 'jobs' && (
        <JobsBoardSelectionOverlays
          selected={comparison.selected}
          selectedJobs={comparison.selectedJobs}
          bulkError={comparison.bulkError}
          bulkSaving={comparison.bulkSaving}
          compareOpen={comparison.compareOpen}
          unsavedSelectedCount={comparison.unsavedSelectedCount}
          canSave={canSave}
          guestSave={guestSave}
          matches={matches}
          applicationsByJob={applicationsByJob}
          onHideSelected={onHideSelected}
          onClearSelection={comparison.clearSelection}
          onBulkSave={() => void comparison.bulkSave()}
          onClearTray={() => {
            searchRef.current?.focus();
            comparison.clearSelection();
          }}
          onCompare={comparison.openCompare}
          onCloseCompare={comparison.closeCompare}
          onRemove={(id) => {
            if (comparison.selected.size === 1) searchRef.current?.focus();
            comparison.removeSelected(id);
          }}
          onOpen={onOpen}
          onSave={onSave}
        />
      )}
    </div>
  );
}
