import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard } from 'lucide-react';
import { useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import { track } from '@/lib/analytics/track';
import { useAuth } from '@/platform/session/authContext';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useToast } from '@linearbits/shared/ui/toast';
import { Button } from '@linearbits/shared/ui/formControls';
import { Notice } from '@linearbits/design/components';
import { useJobsScrollFrame } from '@jobs/hooks/useJobsScrollFrame';
import { JOBS_COUNTRY, useJobsNavigation } from '@jobs/hooks/useJobsNavigation';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { useUpgradeCheckout } from '@jobs/hooks/useUpgradeCheckout';
import { JOBS_PATHS, JOBS_SECTION_TABS } from '@jobs/jobsPaths';
import { LocalSaveNotice } from '@jobs/shell/components/LocalSaveNotice';
import { SectionTabs } from '@jobs/shell/pipeline/SectionTabs';
import {
  AI_APPLY_CHANGED_EVENT,
  dispatchAIApply,
  formatDispatchToast,
  isAIApplyUpgradeError,
} from '@jobs/shell/apply/ai-apply/aiApplyActions';
import { getAIApplyOpenApplications } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { quickPairCompanion } from '../shared/quickPairCompanion';
import { useCompanionBridge } from '../shared/useCompanionBridge';
import {
  createApplication,
  deleteApplication,
  fetchJob,
  updateApplication,
  type ApplicationStatus,
  type JobSummary,
} from '@jobs/shell/jobs/data/jobsApi';
import {
  createGuestApplication,
  deleteGuestApplication,
  guestApplicationToApi,
  updateGuestApplication,
} from '@jobs/store/guestPersistence';
import { ScheduleInterviewDrawer } from '@jobs/shell/pipeline';
import { useSkillVocabulary } from '@jobs/shell/jobs/detail/TechSkillHover';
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
import { DropdownHeader, FilterDropdown } from './FilterDropdown';
import { useJobsStudioOptional } from '@jobs/shell/studio/JobsStudioContext';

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

/** The key a hidden company is stored under: its lower-cased name. */
function companyKey(name: string | null | undefined): string {
  return (name ?? '').trim().toLowerCase();
}

async function fetchPosting(jobId: string): Promise<JobSummary | null> {
  const fetched = await fetchJob(jobId);
  return fetched.ok ? fetched.job : null;
}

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
  const { push: toast } = useToast();
  const country = JOBS_COUNTRY;
  const { configured, userId, isAnonymous, impersonating, refreshProfile } = useAuth();
  const { can } = useEntitlements();
  const signedIn = configured && !isAnonymous && !!userId;
  // Load the encyclopedia's skill vocabulary once for every card and the drawer.
  useSkillVocabulary();
  const resumeOwnerKey = signedIn ? `user:${userId}` : 'guest';
  // An admin viewing a user's account via impersonation is strictly read-only:
  // never mutate the account or spend the user's credits from an impersonated session.
  const canWrite = !impersonating;
  const companion = useCompanionBridge();
  const [aiQueuedAppIds, setAiQueuedAppIds] = useState<Set<string>>(() => new Set());
  const [aiApplyingJobId, setAiApplyingJobId] = useState<string | null>(null);
  const hasAutoApply = can('auto_apply');
  const aiApplyEnabledForUser = signedIn && canWrite && hasAutoApply;
  const canTriggerAIApply = signedIn && canWrite;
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

  /**
   * Saves one role without a confirmation; bulk saves confirm once for the
   * batch. `created` is false when the role was already in the tracker.
   */
  const saveJobDetailed = useCallback(
    async (jobId: string): Promise<{ error: string | null; created: boolean }> => {
      let created = true;
      if (signedIn) {
        const res = await createApplication(jobId);
        if (!res.ok) return { error: res.error, created: false };
        created = res.created !== false;
        const before = applicationsRef.current.find((a) => a.id === res.data.id);
        // An existing row outside the loaded page has an unknown prior status.
        if (created || before) shiftApplicationCounts(before, res.data);
        upsertApplication(res.data);
      } else {
        const job = findJob(jobId) ?? (await fetchPosting(jobId));
        if (!job) return { error: 'Could not load this role. Try again.', created: false };
        created = !applicationsByJobRef.current.has(jobId);
        upsertApplication(guestApplicationToApi(createGuestApplication(job)));
      }
      track('jobs_job_save', { signed_in: signedIn ? 'yes' : 'no' });
      return { error: null, created };
    },
    [signedIn, upsertApplication, findJob, shiftApplicationCounts],
  );

  const saveJob = useCallback(
    async (jobId: string): Promise<string | null> => (await saveJobDetailed(jobId)).error,
    [saveJobDetailed],
  );

  const confirmSaved = useCallback(
    (count: number) => {
      const what = count === 1 ? 'Role saved' : `${count} roles saved`;
      toast(signedIn ? `${what} to your tracker` : `${what} on this device`, 'good', {
        label: 'View tracker',
        onClick: () => void navigate(JOBS_PATHS.pipeline),
      });
    },
    [navigate, signedIn, toast],
  );

  const handleSaveJob = useCallback(
    async (jobId: string): Promise<string | null> => {
      const { error, created } = await saveJobDetailed(jobId);
      if (error) return error;
      if (created) confirmSaved(1);
      else toast('Already in your tracker', 'info');
      return null;
    },
    [confirmSaved, saveJobDetailed, toast],
  );

  const handleMoveApplication = useCallback(
    async (id: string, status: ApplicationStatus): Promise<string | null> => {
      if (signedIn) {
        const res = await updateApplication(id, { status });
        if (!res.ok) return res.error;
        shiftApplicationCounts(
          applicationsRef.current.find((a) => a.id === id),
          res.data,
        );
        upsertApplication(res.data);
        return null;
      }
      const updated = updateGuestApplication(id, { status });
      if (!updated) return 'Could not update — try again.';
      upsertApplication(guestApplicationToApi(updated));
      return null;
    },
    [signedIn, upsertApplication, shiftApplicationCounts],
  );

  const handleLinkVariant = useCallback(
    async (id: string, resumeVariantId: string): Promise<string | null> => {
      if (signedIn) {
        const res = await updateApplication(id, { resumeVariantId });
        if (!res.ok) return res.error;
        upsertApplication(res.data);
        return null;
      }
      const updated = updateGuestApplication(id, { resumeVariantId });
      if (!updated) return 'Could not link résumé — try again.';
      upsertApplication(guestApplicationToApi(updated));
      return null;
    },
    [signedIn, upsertApplication],
  );

  const handleDeleteApplication = useCallback(
    async (id: string): Promise<boolean> => {
      if (signedIn) {
        const ok = await deleteApplication(id);
        if (ok) {
          shiftApplicationCounts(
            applicationsRef.current.find((a) => a.id === id),
            undefined,
          );
          setApplications((prev) => prev.filter((a) => a.id !== id));
        }
        return ok;
      }
      const ok = deleteGuestApplication(id);
      if (ok) refreshGuestApplications();
      return ok;
    },
    [signedIn, refreshGuestApplications, shiftApplicationCounts, setApplications],
  );

  const handleUnsaveJob = useCallback(
    async (id: string): Promise<string | null> => {
      if (!(await handleDeleteApplication(id))) return 'Could not remove — try again.';
      toast('Removed from your tracker', 'info');
      return null;
    },
    [handleDeleteApplication, toast],
  );

  useEffect(() => {
    if (!aiApplyEnabledForUser) {
      setAiQueuedAppIds(new Set());
      return;
    }
    let alive = true;
    const syncOpenRuns = () => {
      void getAIApplyOpenApplications()
        .then((items) => {
          if (!alive) return;
          setAiQueuedAppIds(new Set(items.map((item) => item.applicationId)));
        })
        .catch(() => {
          // Non-fatal in offline/guest tests; keep current state.
        });
    };
    syncOpenRuns();
    window.addEventListener(AI_APPLY_CHANGED_EVENT, syncOpenRuns);
    return () => {
      alive = false;
      window.removeEventListener(AI_APPLY_CHANGED_EVENT, syncOpenRuns);
    };
  }, [aiApplyEnabledForUser]);

  const handleQuickAIApply = useCallback(
    async (job: JobSummary) => {
      if (!canTriggerAIApply || aiApplyingJobId) return;
      if (!hasAutoApply) {
        if (aiApplyUpgradeAvailable) startAIApplyUpgrade();
        else toast('AI Apply is a Pro feature. Upgrade to Pro to automate applications.', 'info');
        return;
      }
      const existing = applicationsByJobRef.current.get(job.id);
      setAiApplyingJobId(job.id);
      try {
        const res = await dispatchAIApply({
          ...(existing ? { applicationIds: [existing.id] } : { jobIds: [job.id] }),
          autoEnableIfPaused: true,
          bridge: companion,
        });
        const queuedRun = res.queued[0];
        if (queuedRun) {
          setAiQueuedAppIds((prev) => {
            const next = new Set(prev);
            next.add(queuedRun.applicationId);
            return next;
          });
          if (!existing || queuedRun.status === 'submitted') {
            refreshProductData();
          }
        }
        const summary = formatDispatchToast(res);
        toast(
          summary.text,
          summary.tone === 'bad' ? 'bad' : 'good',
          res.wakeOutcome === 'needs_permission'
            ? {
                label: 'Open Side Panel',
                onClick: () => void companion.openSidePanel().catch(() => undefined),
              }
            : res.wakeOutcome === 'needs_pair'
              ? {
                  label: 'Pair Chrome',
                  onClick: () => {
                    void quickPairCompanion({ pairBrowser: companion.pairBrowser }).then(
                      (paired) => {
                        if (paired.ok) {
                          void companion.runAiApplyNow().catch(() => undefined);
                          toast('Paired Chrome and started AI Apply runner.', 'good');
                        } else {
                          toast(paired.error, 'bad');
                        }
                      },
                    );
                  },
                }
              : res.queued.length > 0
                ? {
                    label: 'AI Apply',
                    onClick: () => void navigate(JOBS_PATHS.applyAI),
                  }
                : undefined,
        );
      } catch (err) {
        if (isAIApplyUpgradeError(err) && aiApplyUpgradeAvailable) {
          startAIApplyUpgrade();
        } else {
          toast(err instanceof Error ? err.message : 'AI Apply failed', 'bad');
        }
      } finally {
        setAiApplyingJobId(null);
      }
    },
    [
      aiApplyingJobId,
      aiApplyUpgradeAvailable,
      canTriggerAIApply,
      companion,
      hasAutoApply,
      navigate,
      refreshProductData,
      startAIApplyUpgrade,
      toast,
    ],
  );

  // Practice happens in Learn's Live Interview Rooms.
  const handlePrepareInterview = useCallback(
    (job: JobSummary) => {
      setSelectedJobId(null);
      const q = new URLSearchParams();
      if (job.id) q.set('jobId', job.id);
      if (job.title) q.set('title', job.title);
      if (job.companyName) q.set('company', job.companyName);
      if (matchedResumeId) q.set('resumeId', matchedResumeId);
      const qs = q.toString();
      void navigate(qs ? `${JOBS_PATHS.mockInterviews}?${qs}` : JOBS_PATHS.mockInterviews);
    },
    [matchedResumeId, navigate, setSelectedJobId],
  );

  // Open the in-app scheduling drawer for this job (find-or-create the interview
  // link there — no redirect out, no duplicate event types per click).
  const handleScheduleMeeting = useCallback((job: JobSummary) => {
    setScheduleJob(job);
  }, []);

  // Stable identity so the drawer's focus trap isn't torn down (and focus
  // yanked out of the dialog) on every HubPage re-render while it's open.
  const handleCloseJobDetail = useCallback(() => setSelectedJobId(null), [setSelectedJobId]);

  const selectedJobSummary = useMemo(() => {
    if (!selectedJobId) return null;
    return jobs.find((j) => j.id === selectedJobId) ?? null;
  }, [selectedJobId, jobs]);

  const hiddenSet = useMemo(() => new Set(prefs.hiddenJobIds), [prefs.hiddenJobIds]);
  const viewedSet = useMemo(() => new Set(prefs.viewedJobIds), [prefs.viewedJobIds]);
  const hiddenCompanySet = useMemo(
    () => new Set(prefs.hiddenCompanies.map(companyKey)),
    [prefs.hiddenCompanies],
  );
  // The catalog already excludes hidden companies on the server; this also
  // drops them from the page on screen the moment one is hidden.
  const companyVisibleJobs = useMemo(
    () =>
      hiddenCompanySet.size === 0
        ? jobs
        : jobs.filter(
            (job) =>
              !hiddenCompanySet.has(companyKey(job.companyName)) &&
              !hiddenCompanySet.has(companyKey(job.companySlug)),
          ),
    [jobs, hiddenCompanySet],
  );
  const visibleJobs = useMemo(
    () =>
      hiddenSet.size === 0
        ? companyVisibleJobs
        : companyVisibleJobs.filter((job) => !hiddenSet.has(job.id)),
    [companyVisibleJobs, hiddenSet],
  );

  const displayJobs = useMemo(
    () => (unseenOnly ? visibleJobs.filter((job) => !viewedSet.has(job.id)) : visibleJobs),
    [unseenOnly, viewedSet, visibleJobs],
  );
  const drawerJobs = useMemo(
    () =>
      unseenOnly
        ? visibleJobs.filter((job) => job.id === selectedJobId || !viewedSet.has(job.id))
        : visibleJobs,
    [selectedJobId, unseenOnly, viewedSet, visibleJobs],
  );

  const selectedIndex = selectedJobId
    ? drawerJobs.findIndex((job) => job.id === selectedJobId)
    : -1;
  const selectedPosition = useMemo(
    () => (selectedIndex >= 0 ? { index: selectedIndex, total: drawerJobs.length } : null),
    [drawerJobs.length, selectedIndex],
  );
  const handleStepJob = useCallback(
    (direction: 1 | -1) => {
      const target = selectedIndex >= 0 ? drawerJobs[selectedIndex + direction] : undefined;
      if (target) setSelectedJobId(target.id, true);
    },
    [drawerJobs, selectedIndex, setSelectedJobId],
  );

  // Hide the role, move on to the next visible one (or close at the end), and
  // offer Undo, which brings the role back and returns to it if still browsing.
  const handleNotInterested = useCallback(
    (job: JobSummary) => {
      const index = drawerJobs.findIndex((item) => item.id === job.id);
      const next = index >= 0 ? drawerJobs[index + 1] : undefined;
      hideJob(job.id);
      if (next) setSelectedJobId(next.id, true);
      else setSelectedJobId(null);
      toast('Role hidden from your results', 'info', {
        label: 'Undo',
        onClick: () => {
          unhideJob(job.id);
          if (selectedJobIdRef.current) setSelectedJobId(job.id, true);
        },
      });
    },
    [drawerJobs, hideJob, setSelectedJobId, toast, unhideJob],
  );
  const hiddenVisibleCount = companyVisibleJobs.length - visibleJobs.length;

  const unhideCompany = useCallback(
    (name: string) => {
      const key = companyKey(name);
      updateUiPrefs((prev) => ({
        ...prev,
        hiddenCompanies: prev.hiddenCompanies.filter((item) => item !== key),
      }));
    },
    [updateUiPrefs],
  );
  const unhideAllCompanies = useCallback(
    () => updateUiPrefs((prev) => ({ ...prev, hiddenCompanies: [] })),
    [updateUiPrefs],
  );
  // "Not interested in <company>": every role from it leaves the results (and
  // later searches) until it is unhidden from More filters; Undo right away.
  const handleHideCompany = useCallback(
    (job: JobSummary) => {
      const key = companyKey(job.companyName);
      if (!key) return;
      updateUiPrefs((prev) =>
        prev.hiddenCompanies.includes(key)
          ? prev
          : { ...prev, hiddenCompanies: [...prev.hiddenCompanies, key].slice(-100) },
      );
      toast(`Hiding roles from ${job.companyName}`, 'info', {
        label: 'Undo',
        onClick: () => unhideCompany(key),
      });
    },
    [toast, unhideCompany, updateUiPrefs],
  );
  const handleHideSelected = useCallback(
    (jobIds: string[]) => {
      const added = jobIds.filter((id) => !prefs.hiddenJobIds.includes(id));
      if (added.length === 0) return;
      updateUiPrefs((prev) => ({
        ...prev,
        hiddenJobIds: Array.from(new Set([...prev.hiddenJobIds, ...added])).slice(-200),
      }));
      toast(
        added.length === 1 ? 'Role hidden from your results' : `${added.length} roles hidden`,
        'info',
        {
          label: 'Undo',
          onClick: () =>
            updateUiPrefs((prev) => ({
              ...prev,
              hiddenJobIds: prev.hiddenJobIds.filter((id) => !added.includes(id)),
            })),
        },
      );
    },
    [prefs.hiddenJobIds, toast, updateUiPrefs],
  );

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
            <SectionTabs tabs={JOBS_SECTION_TABS.home} label="Home views" />
          </div>
          <FilterDropdown
            label="Shortcuts"
            icon={Keyboard}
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
            aiApplyProLocked={!hasAutoApply}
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

      {isAnonymous && <LocalSaveNotice feature="Jobs" floating />}
    </div>
  );
}
