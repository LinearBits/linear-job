import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardIcon } from 'lucide-react';
import { useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import { track } from '@/lib/analytics/track';
import { useAuth } from '@/platform/session/authContext';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useAiApplyPlan } from '@jobs/hooks/useAiApplyPlan';
import { Button } from '@linearbits/shared/ui/formControls';
import { Notice } from '@linearbits/design/components';
import { useJobsScrollFrame } from '@jobs/hooks/useJobsScrollFrame';
import { JOBS_COUNTRY, useJobsNavigation } from '@jobs/hooks/useJobsNavigation';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { useUpgradeCheckout } from '@jobs/hooks/useUpgradeCheckout';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { LocalSaveNotice } from '@jobs/shell/components/LocalSaveNotice';
import { SectionTabs } from '@jobs/shell/pipeline/SectionTabs';
import {
  useApplicationsForVisibleJobs,
  useHubJobMatches,
  useHubProductData,
} from '../shared/useHubProductData';
import { SavedSearchesPanel } from '../shared/SavedSearchesPanel';
import { notifyCreditsChanged } from '../shared/creditsSignal';
import { EMPTY_JOBS_FILTER, JobsBoard, type JobsFilterState } from './JobsBoard';
import {
  jobsFilterToSearchParams,
  resolveInitialJobsFilter,
  resultsPageFromSearch,
  savedFilterToBoardFilter,
  withResultsPage,
} from './jobSearchRouteState';
import { useJobsCatalog } from './useJobsCatalog';
import { useJobSearchActions } from './useJobSearchActions';
import { useJobSearchVisibility } from './useJobSearchVisibility';
import { DropdownHeader, FilterDropdown } from './FilterDropdown';
import { useJobsStudioOptional } from '@jobs/shell/studio/JobsStudioContext';

import { ScheduleInterviewDrawer } from '@jobs/shell/pipeline';
import { useSkillVocabulary } from '@jobs/shell/jobs/detail/TechSkillHover';
import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';

const BOARD_SHORTCUTS: readonly [readonly string[], string][] = [
  [['/'], 'Search'],
  [['j', 'k'], 'Move between roles'],
  [['↵'], 'Open the focused role'],
  [['s'], 'Save or unsave'],
  [['c'], 'Add to compare'],
  [['h'], 'Hide the role'],
  [['p'], 'Quick preview pane'],
  [['esc'], 'Clear selection'],
];

const EMPTY_MATCHES: Record<string, never> = {};

const JobDetailDrawer = lazy(() =>
  import('./JobDetailDrawer').then(({ JobDetailDrawer: component }) => ({
    default: component,
  })),
);

/**
 * `/search`: the tech job catalog with its filters, saved searches, compare
 * tray, and the role dialog (`?job=`) that a result's Apply or title opens. The pipeline and résumé state it
 * loads only decorate the results (saved badges, match scores).
 */
export function JobSearchPage({
  initialJobsFilter,
  onJobsFilterChange,
  initialJobId,
  routeNotice,
}: {
  initialJobsFilter?: Partial<JobsFilterState>;
  onJobsFilterChange?: (filter: JobsFilterState) => void;
  initialJobId?: string | null;
  routeNotice?: string | null;
}) {
  const navigate = useNavigate();
  const inStudio = useJobsStudioOptional() !== null;
  const { enterResumes } = useJobsNavigation();
  const country = JOBS_COUNTRY;
  const { configured, userId, isAnonymous, impersonating, refreshProfile } = useAuth();
  const signedIn = configured && !isAnonymous && !!userId;
  // Load the encyclopedia's skill vocabulary once for every card and the drawer.
  useSkillVocabulary();
  const resumeOwnerKey = signedIn ? `user:${userId}` : 'guest';
  // An admin viewing a user's account via impersonation is strictly read-only:
  // never mutate the account or spend the user's credits from an impersonated session.
  const canWrite = !impersonating;
  const aiApplyPlan = useAiApplyPlan(useEntitlements().can);
  const canTriggerAIApply = useFeatureFlag('jobs_ai_apply') && signedIn && canWrite;
  const aiApplyEnabledForUser = canTriggerAIApply && aiApplyPlan === 'granted';
  const { startUpgrade: startAIApplyUpgrade, available: aiApplyUpgradeAvailable } =
    useUpgradeCheckout('auto_apply', 'job-search');

  // Checkout returns with ?billing=success while the cached profile still carries
  // the old plan, so the paid surfaces stay gated until it is refetched.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('billing') === 'success') void refreshProfile();
  }, [refreshProfile]);

  // The open posting lives in the URL (?job=<id>) rather than component state so
  // a detail view can be shared, bookmarked, opened in a new tab, and backed out
  // of. Opening pushes a history entry; closing replaces it, so Back from a
  // closed drawer returns to wherever the user came from instead of reopening.
  // Stepping between roles replaces too, so Back still leaves the dialog.
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedJobId = searchParams.get('job');
  const setSelectedJobId = useCallback(
    (id: string | null, replace = id === null) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (id) next.set('job', id);
          else next.delete('job');
          return next;
        },
        { replace },
      );
    },
    [setSearchParams],
  );
  const openJob = useCallback(
    (id: string) => {
      track('jobs_job_open', { signed_in: signedIn ? 'yes' : 'no' });
      setSelectedJobId(id);
    },
    [setSelectedJobId, signedIn],
  );
  const [scheduleJob, setScheduleJob] = useState<JobSummary | null>(null);
  const [unseenOnly, setUnseenOnly] = useState(false);
  const scrollFrameRef = useRef<HTMLDivElement>(null);
  useJobsScrollFrame(scrollFrameRef);

  // `?job=` already drives the drawer. Seed only an id the URL does not carry,
  // and replace: pushing the same URL again would leave a duplicate entry, so
  // Back would land on it (doing nothing) or reopen a drawer the user closed.
  const selectedJobIdRef = useRef(selectedJobId);
  selectedJobIdRef.current = selectedJobId;
  useEffect(() => {
    if (!initialJobId || selectedJobIdRef.current === initialJobId) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('job', initialJobId);
        return next;
      },
      { replace: true },
    );
  }, [initialJobId, setSearchParams]);

  const {
    applications,
    applicationsError,
    resumes,
    resumesLoaded,
    resumesError,
    loadedResumeOwnerKey,
    resolvedResumeId,
    matchedResumeId,
    applicationsByJob,
    trackerComplete,
    trackerVersion,
    upsertApplication,
    mergeApplications,
    shiftApplicationCounts,
    refreshProductData,
    refreshGuestApplications,
    setApplications,
  } = useHubProductData({
    signedIn,
    userId,
    resumeOwnerKey,
    needsApps: true,
    needsResumes: true,
  });
  // Résumé selection settles once the list is in and a résumé is picked (or
  // there is none). With no stored pick the hub picks the first one a render
  // after the list lands; listing or defaulting the sort in that render would
  // act as if there were no résumé, then list again once the pick arrives.
  const matchSelectionResolved =
    resumesLoaded &&
    loadedResumeOwnerKey === resumeOwnerKey &&
    (resolvedResumeId !== null || resumes.length === 0);

  const {
    prefs,
    update: updateUiPrefs,
    toggleHiddenJob,
    hideJob,
    unhideJob,
    clearHiddenJobs,
  } = useJobsUiPrefs();

  // Set below, once the URL helpers exist; the catalog calls it after a page snap.
  const correctUrlPageRef = useRef<(page: number) => void>(() => {});
  const {
    jobs,
    stats,
    filter,
    browseFilter,
    facets: jobFacets,
    roleCounts,
    eligibility: boardEligibility,
    matchCoverage,
    total: jobsTotal,
    loading: jobsLoading,
    error: jobsError,
    sources,
    departments,
    page: jobsPage,
    totalPages: jobsPages,
    pageSize: jobsPageSize,
    updateFilter: updateJobsFilter,
    changePage: changeJobsPage,
    retry: retryJobs,
  } = useJobsCatalog({
    enabled: true,
    country,
    initialPage: resultsPageFromSearch(window.location.search),
    onPageSnap: (shown) => correctUrlPageRef.current(shown),
    initialFilter: resolveInitialJobsFilter(window.location.search, initialJobsFilter),
    ...(initialJobsFilter ? { initialFilterPatch: initialJobsFilter } : {}),
    matchedResumeId,
    matchSelectionResolved,
    hiddenCompanies: prefs.hiddenCompanies,
    ...(onJobsFilterChange ? { onFilterChange: onJobsFilterChange } : {}),
  });

  // Filter edits replace the URL in place, so Back/Forward can land on an entry
  // holding an older search; the board then follows the URL instead of
  // showing results the address bar no longer describes.
  const location = useLocation();
  const navigationType = useNavigationType();
  const seenLocationKeyRef = useRef(location.key);
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const jobsPageRef = useRef(jobsPage);
  jobsPageRef.current = jobsPage;
  const initialJobsFilterRef = useRef(initialJobsFilter);
  initialJobsFilterRef.current = initialJobsFilter;
  useEffect(() => {
    if (seenLocationKeyRef.current === location.key) return;
    seenLocationKeyRef.current = location.key;
    if (navigationType !== 'POP') return;
    const fromUrl = resolveInitialJobsFilter(location.search, initialJobsFilterRef.current);
    const canonical = (value: JobsFilterState) =>
      jobsFilterToSearchParams(new URLSearchParams(), value).toString();
    // The entry already holds this search (and its page): adopt it without
    // rewriting the URL, which would drop the entry's `?page=`.
    const filterChanged = canonical(fromUrl) !== canonical(filterRef.current);
    if (filterChanged) updateJobsFilter(fromUrl, { fromUrl: true });
    // Back/Forward across pages lands on the page that entry showed. A new
    // search just went back to page 1, so the page shown before it says
    // nothing about where the board now is: always take the entry's page.
    const urlPage = resultsPageFromSearch(location.search);
    if (filterChanged || urlPage !== jobsPageRef.current) changeJobsPage(urlPage);
  }, [location.key, location.search, navigationType, updateJobsFilter, changeJobsPage]);

  // Paging pushes a history entry (`?page=`), so Back returns to the page before
  // and a reload or a shared link keeps the page; page 1 keeps a clean URL.
  const handleJobsPageChange = useCallback(
    (nextPage: number) => {
      changeJobsPage(nextPage);
      setSearchParams((previous) => withResultsPage(previous, nextPage));
    },
    [changeJobsPage, setSearchParams],
  );

  // The URL names the page actually shown: a hand-edited `?page=2000` opens on
  // the deepest page the server serves, and a page past the last result (or one
  // that failed and snapped back) is corrected in place, never pushed.
  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;
  const setSearchParamsRef = useRef(setSearchParams);
  setSearchParamsRef.current = setSearchParams;
  const correctUrlPage = useCallback((shown: number) => {
    if (resultsPageFromSearch(searchParamsRef.current) === shown) return;
    setSearchParamsRef.current((previous) => withResultsPage(previous, shown), { replace: true });
  }, []);
  correctUrlPageRef.current = correctUrlPage;
  // A link to a page past the deepest one the server serves opened on that page.
  useEffect(() => {
    correctUrlPage(jobsPageRef.current);
  }, [correctUrlPage]);

  const { matches, matchPending, matchError } = useHubJobMatches({
    jobs,
    matchedResumeId,
    needsMatch: true,
  });

  useApplicationsForVisibleJobs({
    signedIn,
    jobs,
    applicationsByJob,
    trackerComplete,
    trackerVersion,
    mergeApplications,
  });

  // A guest save needs the role's title and company. The compare tray and the
  // drawer can hold a role from another page (or a shared `?job=` link), so
  // fall back to the posting itself rather than store "Unknown role".
  const findJob = useCallback(
    (jobId: string): JobSummary | null => jobs.find((j) => j.id === jobId) ?? null,
    [jobs],
  );

  const applicationsRef = useRef(applications);
  applicationsRef.current = applications;
  const applicationsByJobRef = useRef(applicationsByJob);
  applicationsByJobRef.current = applicationsByJob;

  const {
    aiQueuedAppIds,
    aiApplyingJobId,
    saveJob,
    confirmSaved,
    handleSaveJob,
    handleMoveApplication,
    handleLinkVariant,
    handleUnsaveJob,
    handleQuickAIApply,
    handlePrepareInterview,
    handleScheduleMeeting,
  } = useJobSearchActions({
    signedIn,
    canTriggerAIApply,
    aiApplyPlan: aiApplyPlan === 'granted' ? 'granted' : 'locked',
    aiApplyEnabledForUser,
    aiApplyUpgradeAvailable,
    startAIApplyUpgrade,
    matchedResumeId,
    findJob,
    applicationsRef,
    applicationsByJobRef,
    upsertApplication,
    shiftApplicationCounts,
    refreshProductData,
    refreshGuestApplications,
    setApplications,
    setSelectedJobId,
    setScheduleJob,
  });

  // Stable identity so the drawer's focus trap isn't torn down (and focus
  // yanked out of the dialog) on every HubPage re-render while it's open.
  const handleCloseJobDetail = useCallback(() => setSelectedJobId(null), [setSelectedJobId]);

  const selectedJobSummary = useMemo(() => {
    if (!selectedJobId) return null;
    return jobs.find((j) => j.id === selectedJobId) ?? null;
  }, [selectedJobId, jobs]);

  const {
    viewedSet,
    visibleJobs,
    displayJobs,
    selectedPosition,
    hiddenVisibleCount,
    handleStepJob,
    handleNotInterested,
    unhideCompany,
    unhideAllCompanies,
    handleHideCompany,
    handleHideSelected,
  } = useJobSearchVisibility({
    jobs,
    prefs,
    unseenOnly,
    selectedJobId,
    selectedJobIdRef,
    hideJob,
    unhideJob,
    updateUiPrefs,
    setSelectedJobId,
  });

  const partialDataErrors = Array.from(
    new Set(
      [applicationsError, resumesError, matchError].filter((message): message is string =>
        Boolean(message),
      ),
    ),
  );

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      {inStudio ? null : (
        <div className="jobs-section-bar flex shrink-0 items-center justify-between gap-2 border-b border-edge bg-panel/80 px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="hidden text-[length:var(--fs-xs)] font-medium text-ink3 sm:inline">
              Home
            </span>
            <SectionTabs workspace="home" label="Home views" />
          </div>
          <FilterDropdown
            label="Shortcuts"
            icon={KeyboardIcon}
            variant="quiet"
            align="end"
            width={230}
            ariaLabel="Keyboard shortcuts"
            className="hidden lg:inline-flex"
          >
            {() => (
              <>
                <DropdownHeader title="Keyboard" />
                <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 px-3.5 py-2.5 text-[length:var(--fs-xs)] text-ink2">
                  {BOARD_SHORTCUTS.map(([keys, label]) => (
                    <Fragment key={label}>
                      <dt className="flex items-center gap-1">
                        {keys.map((key) => (
                          <kbd key={key} className="jobs-kbd">
                            {key}
                          </kbd>
                        ))}
                      </dt>
                      <dd>{label}</dd>
                    </Fragment>
                  ))}
                </dl>
              </>
            )}
          </FilterDropdown>
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          ref={scrollFrameRef}
          className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain"
        >
          {partialDataErrors.length > 0 && (
            <div className="px-4 pt-3 sm:px-6">
              <Notice
                badge="Partial data"
                badgeTone="warning"
                title="Some of your workspace could not load"
                description={partialDataErrors.join(' ')}
                compact
                actions={
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      refreshProductData();
                      if (matchError) retryJobs();
                    }}
                  >
                    Retry
                  </Button>
                }
              />
            </div>
          )}
          {routeNotice && (
            <div className="px-4 pt-3 sm:px-6">
              <Notice badge="Saved search" badgeTone="default" title={routeNotice} compact />
            </div>
          )}
          <JobsBoard
            jobs={visibleJobs}
            displayJobs={displayJobs}
            unseenOnly={unseenOnly}
            onToggleUnseenOnly={() => setUnseenOnly((value) => !value)}
            stats={stats}
            loading={jobsLoading}
            filter={filter}
            sources={sources}
            departments={departments}
            facets={jobFacets}
            roleCounts={roleCounts}
            eligibility={boardEligibility}
            matchCoverage={matchCoverage}
            total={jobsTotal}
            page={jobsPage}
            totalPages={jobsPages}
            pageSize={jobsPageSize}
            error={jobsError}
            matches={matchedResumeId ? matches : EMPTY_MATCHES}
            hasActiveResume={!!matchedResumeId}
            matchPending={matchPending}
            matchSelectionResolved={matchSelectionResolved}
            applicationsByJob={applicationsByJob}
            canSave={canWrite}
            guestSave={isAnonymous}
            selectedJobId={selectedJobId}
            hiddenCount={hiddenVisibleCount}
            onHideJob={toggleHiddenJob}
            onHideSelected={handleHideSelected}
            onRestoreHidden={clearHiddenJobs}
            hiddenCompanies={prefs.hiddenCompanies}
            onHideCompany={handleHideCompany}
            onUnhideCompany={unhideCompany}
            onUnhideAllCompanies={unhideAllCompanies}
            {...(signedIn ? { onMutesChanged: retryJobs } : {})}
            viewedJobIds={viewedSet}
            savedSearches={
              <SavedSearchesPanel
                currentFilter={browseFilter}
                activeResumeId={matchedResumeId}
                currentMatchFloor={browseFilter.matchFloor ?? 0}
                signedIn={signedIn}
                onViewResults={(saved) =>
                  updateJobsFilter({ ...EMPTY_JOBS_FILTER, ...savedFilterToBoardFilter(saved) })
                }
              />
            }
            onFilter={updateJobsFilter}
            onPageChange={handleJobsPageChange}
            onRetry={retryJobs}
            onOpen={openJob}
            onSave={handleSaveJob}
            onSaveSelected={saveJob}
            onSelectedSaved={confirmSaved}
            onUnsave={handleUnsaveJob}
            {...(canTriggerAIApply ? { onAIApply: handleQuickAIApply } : {})}
            aiApplyProLocked={aiApplyPlan === 'locked'}
            aiQueuedAppIds={aiQueuedAppIds}
            aiApplyingJobId={aiApplyingJobId}
          />
        </div>
      </div>

      {selectedJobId && (
        <Suspense fallback={null}>
          <JobDetailDrawer
            jobId={selectedJobId}
            summary={selectedJobSummary}
            match={matches[selectedJobId] ?? null}
            application={applicationsByJob.get(selectedJobId) ?? null}
            activeResumeId={matchedResumeId}
            canWrite={canWrite}
            guestSave={isAnonymous}
            onClose={handleCloseJobDetail}
            onSelectJob={openJob}
            onSave={handleSaveJob}
            onMove={handleMoveApplication}
            onLinkVariant={handleLinkVariant}
            onPrepareInterview={handlePrepareInterview}
            onScheduleMeeting={handleScheduleMeeting}
            onOpenResumes={enterResumes}
            onApplicationUpdated={(app) => {
              upsertApplication(app);
              notifyCreditsChanged();
            }}
            position={selectedPosition}
            onStep={handleStepJob}
            onNotInterested={handleNotInterested}
          />
        </Suspense>
      )}

      {/* After the role dialog: the last modal in the document is the one on top. */}
      {scheduleJob && (
        <Suspense fallback={null}>
          <ScheduleInterviewDrawer
            job={scheduleJob}
            application={applicationsByJob.get(scheduleJob.id) ?? null}
            onClose={() => setScheduleJob(null)}
          />
        </Suspense>
      )}

      {isAnonymous && applications.length > 0 && <LocalSaveNotice feature="Jobs" floating />}
    </div>
  );
}
