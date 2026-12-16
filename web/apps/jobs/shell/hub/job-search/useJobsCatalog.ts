import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getJobStats,
  listJobs,
  type JobSearchQuery,
  type JobStats,
  type JobSummary,
} from '@jobs/shell/jobs/data/jobsApi';
import type { BoardEligibility, MatchCoverage } from '@jobs/lib/types/jobTypes';
import type { RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import { milesToKm } from './nearbyLocation';
import { selectedEmploymentTypes, type JobsFilterState } from './jobsFilterConstants';
import { mergeFacetCounts, type StoredJobFacets } from './facetCounts';

const JOBS_PAGE_SIZE = 30;
const NO_JOBS: JobSummary[] = [];
/** The deepest offset the server pages to (maxListOffset); past it a page is empty. */
const MAX_LIST_OFFSET = 10_000;
/** Pages the board can actually reach; a filter narrows the rest. */
export const MAX_REACHABLE_PAGES = Math.floor(MAX_LIST_OFFSET / JOBS_PAGE_SIZE) + 1;
const MAX_REACHABLE_OFFSET = (MAX_REACHABLE_PAGES - 1) * JOBS_PAGE_SIZE;

/** The offset of a 1-based page, inside the pages the server serves. */
function clampPageOffset(page: number): number {
  const index = Number.isFinite(page) ? Math.floor(page) - 1 : 0;
  return Math.min(Math.max(0, index), MAX_REACHABLE_PAGES - 1) * JOBS_PAGE_SIZE;
}
/** The server reads at most this many excluded companies. */
const MAX_EXCLUDED_COMPANIES = 50;
const NO_HIDDEN_COMPANIES: readonly string[] = [];
/** Longest the first listing waits for résumé selection before going without it. */
const MATCH_SELECTION_WAIT_MS = 1500;

const EMPTY_JOB_FACETS: StoredJobFacets = {
  sources: [],
  departments: [],
  workModes: [],
  employmentTypes: [],
  contractTypes: [],
  seniorities: [],
  salaryCurrencies: [],
  benefits: [],
  industries: [],
  companySizes: [],
  applicationChannels: [],
  counts: {},
};

function mergeJobFacets(previous: StoredJobFacets, incoming?: StoredJobFacets): StoredJobFacets {
  if (!incoming) return previous;
  return {
    ...EMPTY_JOB_FACETS,
    ...previous,
    ...incoming,
    counts: mergeFacetCounts(previous.counts, incoming.counts),
  };
}

export type RoleCounts = Partial<Record<RoleCategory, number>>;

function hasCatalogFilterChange(current: JobsFilterState, next: JobsFilterState): boolean {
  const keys = new Set([...Object.keys(current), ...Object.keys(next)]) as Set<
    keyof JobsFilterState
  >;
  return Array.from(keys).some((key) =>
    Array.isArray(current[key]) || Array.isArray(next[key])
      ? ((current[key] as unknown[] | undefined) ?? []).join('\u0000') !==
        ((next[key] as unknown[] | undefined) ?? []).join('\u0000')
      : current[key] !== next[key],
  );
}

/** Fields whose free-text edits should be debounced (keystroke-heavy inputs). */
function textDebounceSignature(filter: JobsFilterState): string {
  return JSON.stringify([
    filter.query,
    filter.location,
    filter.company,
    filter.salaryMin,
    filter.salaryMax,
  ]);
}

/**
 * A name search ranks by relevance: under "Freshest" the newest postings
 * that merely contain the words bury the role or company searched for.
 * Clearing the search returns the default order.
 */
function withQuerySort(current: JobsFilterState, next: JobsFilterState): JobsFilterState {
  const hadQuery = current.query.trim() !== '';
  const hasQuery = next.query.trim() !== '';
  if (!hadQuery && hasQuery && next.sort === 'fresh') return { ...next, sort: 'relevance' };
  if (hadQuery && !hasQuery && next.sort === 'relevance') return { ...next, sort: 'fresh' };
  return next;
}

function jobsFilterToRequest(
  filter: JobsFilterState,
  country: string,
  matchedResumeId: string | null,
): JobSearchQuery {
  const usesServerMatch =
    Boolean(matchedResumeId) && (filter.sort === 'match' || filter.matchFloor !== 'any');
  const nearbyActive = filter.nearLat != null && filter.nearLng != null;
  const serverSort: NonNullable<JobSearchQuery['sort']> =
    filter.sort === 'match' && usesServerMatch
      ? 'match'
      : filter.sort === 'distance' && nearbyActive
        ? 'distance'
        : filter.sort === 'relevance' ||
            filter.sort === 'salary' ||
            filter.sort === 'ghost' ||
            filter.sort === 'company' ||
            filter.sort === 'posted'
          ? filter.sort
          : 'fresh';

  const selectedEmps = selectedEmploymentTypes(filter);
  return {
    ...(filter.query ? { q: filter.query } : {}),
    ...(filter.roles.length > 0 ? { roles: filter.roles } : {}),
    ...(filter.country ? { country: filter.country } : country ? { country } : {}),
    ...(filter.company ? { company: filter.company } : {}),
    ...(filter.remoteOnly ? { remote: 'true' as const } : {}),
    ...(filter.source ? { source: filter.source } : {}),
    ...(filter.location ? { location: filter.location } : {}),
    ...(filter.department ? { department: filter.department } : {}),
    ...(filter.workMode ? { workMode: filter.workMode } : {}),
    ...(selectedEmps.length === 1
      ? { employmentType: selectedEmps[0]! }
      : selectedEmps.length > 1
        ? { employmentType: selectedEmps.join(','), employmentTypes: selectedEmps }
        : {}),
    ...(filter.contractTypes?.length ? { contractTypes: filter.contractTypes } : {}),
    ...(filter.payPeriod === 'hour' ? { payPeriod: 'hour' as const } : {}),
    ...(filter.payUnit ? { payUnit: filter.payUnit } : {}),
    ...(filter.seniority ? { seniority: filter.seniority } : {}),
    ...(filter.salaryMin != null ? { salaryMin: filter.salaryMin } : {}),
    ...(filter.salaryMax != null ? { salaryMax: filter.salaryMax } : {}),
    ...(filter.salaryCurrency ? { salaryCurrency: filter.salaryCurrency } : {}),
    ...(filter.sponsorship ? { sponsorship: filter.sponsorship } : {}),
    ...(filter.eligibleOnly !== undefined ? { eligibleOnly: filter.eligibleOnly } : {}),
    // false is an explicit off over the vault's default.
    ...(filter.excludeClearance !== undefined ? { excludeClearance: filter.excludeClearance } : {}),
    ...(filter.payTransparency ? { payTransparency: filter.payTransparency } : {}),
    ...(filter.benefits.length > 0 ? { benefits: filter.benefits } : {}),
    ...(filter.industry ? { industry: filter.industry } : {}),
    ...(filter.companySize ? { companySize: filter.companySize } : {}),
    ...(filter.applicationChannel ? { applicationChannel: filter.applicationChannel } : {}),
    ...(filter.postedWithinDays === 'any'
      ? {}
      : filter.postedWithinDays === 'hour'
        ? { postedWithinHours: 1 as const }
        : { postedWithinDays: Number(filter.postedWithinDays) as 1 | 3 | 7 | 14 | 30 }),
    ...(filter.skills.length > 0 ? { skills: filter.skills } : {}),
    ...(filter.excludedCompanies.length > 0 ? { excludedCompanies: filter.excludedCompanies } : {}),
    ...(filter.excludedSkills.length > 0 ? { excludedSkills: filter.excludedSkills } : {}),
    ...(filter.freshness === 'any'
      ? {}
      : { changedWithinDays: Number(filter.freshness) as 1 | 3 | 7 | 30 }),
    ...(filter.ghostRisk === 'any' ? {} : { ghostRisk: filter.ghostRisk }),
    ...(matchedResumeId ? { resumeId: matchedResumeId } : {}),
    ...(usesServerMatch && filter.matchFloor !== 'any'
      ? { matchFloor: Number(filter.matchFloor) }
      : {}),
    ...(nearbyActive
      ? {
          lat: filter.nearLat!,
          lng: filter.nearLng!,
          radiusKm: milesToKm(filter.radiusMi),
        }
      : {}),
    ...(filter.includeRemote === false && (filter.location || nearbyActive)
      ? { includeRemote: false }
      : {}),
    sort: serverSort,
    status: 'active',
  };
}

type UseJobsCatalogOptions = {
  enabled: boolean;
  country: string;
  initialFilter: JobsFilterState;
  initialFilterPatch?: Partial<JobsFilterState> | undefined;
  matchedResumeId: string | null;
  matchSelectionResolved: boolean;
  /**
   * Companies the seeker is not interested in (lower-cased names). They join
   * the request's excluded companies so totals and pages stay right, without
   * entering the filter, the URL, or a saved search.
   */
  hiddenCompanies?: readonly string[];
  onFilterChange?: (filter: JobsFilterState) => void;
  /** The results page to open on (1-based), e.g. from `?page=`. */
  initialPage?: number;
  /**
   * The catalog moved to another page on its own: the asked-for page was past
   * the last result, or it failed and the last good page stayed on screen.
   */
  onPageSnap?: (page: number) => void;
};

export function useJobsCatalog({
  enabled,
  country,
  initialFilter,
  initialFilterPatch,
  matchedResumeId,
  matchSelectionResolved,
  hiddenCompanies = NO_HIDDEN_COMPANIES,
  onFilterChange,
  initialPage = 1,
  onPageSnap,
}: UseJobsCatalogOptions) {
  const onPageSnapRef = useRef(onPageSnap);
  onPageSnapRef.current = onPageSnap;
  // Scores arrive inline. Never hand one résumé's page to the matcher for
  // another résumé, even during the render before its new request starts.
  const [listing, setListing] = useState({ resumeId: matchedResumeId, jobs: NO_JOBS });
  const jobs = listing.resumeId === matchedResumeId ? listing.jobs : NO_JOBS;
  const [total, setTotal] = useState(0);
  // A reloaded or shared `?page=` link opens on that page (the server pages to
  // MAX_LIST_OFFSET; a page past the results snaps back to the last one).
  const [offset, setOffset] = useState(() => clampPageOffset(initialPage));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [facets, setFacets] = useState<StoredJobFacets>(EMPTY_JOB_FACETS);
  const [roleCounts, setRoleCounts] = useState<RoleCounts | null>(null);
  const [eligibility, setEligibility] = useState<BoardEligibility | null>(null);
  const [matchCoverage, setMatchCoverage] = useState<MatchCoverage | null>(null);
  const [stats, setStats] = useState<JobStats | null>(null);
  const [filter, setFilter] = useState<JobsFilterState>(() => initialFilter);
  const requestRef = useRef(0);
  // Seeded from the initial filter so a deep-linked query still loads instantly;
  // only a subsequent change to a text field flips this and arms the debounce.
  const lastTextSignatureRef = useRef(textDebounceSignature(initialFilter));
  const initialFilterRef = useRef(initialFilter);
  const lastGoodOffsetRef = useRef(0);
  // Whether any page has loaded: before one has, there is no "last good page"
  // to fall back to, only the page the link asked for.
  const anyPageLoadedRef = useRef(false);
  // Set when a failed page change snaps `offset` back: that snap must neither
  // refetch the page already on screen nor clear the error it is reporting.
  const skipSnapBackFetchRef = useRef<{
    offset: number;
    requestFilter: unknown;
    refreshVersion: number;
  } | null>(null);
  const initialFilterPatchRef = useRef(initialFilterPatch);
  const appliedInitialFilterRef = useRef(JSON.stringify(initialFilterPatch ?? {}));
  const initialFilterPatchKey = JSON.stringify(initialFilterPatch ?? {});
  initialFilterRef.current = initialFilter;
  initialFilterPatchRef.current = initialFilterPatch;

  /** A new filter starts on page 1, and a failure must not snap it back to the old page. */
  const resetToFirstPage = useCallback(() => {
    skipSnapBackFetchRef.current = null;
    lastGoodOffsetRef.current = 0;
    anyPageLoadedRef.current = false;
    setOffset(0);
    setListing((previous) => ({ ...previous, jobs: NO_JOBS }));
    setEligibility(null);
    setMatchCoverage(null);
    setTotal(0);
    setFacets((previous) => ({ ...previous, counts: {} }));
    setRoleCounts(null);
  }, []);

  /**
   * `fromUrl`: the filter came from the address bar (Back/Forward), which
   * already describes it, so the URL is not rewritten (that would drop the
   * `?page=` the entry carries).
   */
  const updateFilter = useCallback(
    (requested: JobsFilterState, options?: { fromUrl?: boolean }) => {
      const next = options?.fromUrl ? requested : withQuerySort(filter, requested);
      if (!hasCatalogFilterChange(filter, next)) return;
      resetToFirstPage();
      setFilter(next);
      if (!options?.fromUrl) onFilterChange?.(next);
    },
    [filter, onFilterChange, resetToFirstPage],
  );

  useEffect(() => {
    if (initialFilterPatchKey === appliedInitialFilterRef.current) return;
    appliedInitialFilterRef.current = initialFilterPatchKey;
    const patch = initialFilterPatchRef.current;
    if (!patch) return;
    setFilter(initialFilterRef.current);
    resetToFirstPage();
  }, [initialFilterPatchKey, resetToFirstPage]);

  useEffect(() => {
    if (!matchSelectionResolved || matchedResumeId) return;
    if (filter.matchFloor === 'any' && filter.sort !== 'match') return;
    resetToFirstPage();
    setFilter((current) => ({
      ...current,
      matchFloor: 'any',
      sort: current.sort === 'match' ? 'fresh' : current.sort,
    }));
  }, [filter.matchFloor, filter.sort, matchSelectionResolved, matchedResumeId, resetToFirstPage]);

  const browseFilter = useMemo(
    () => jobsFilterToRequest(filter, country, matchedResumeId),
    [country, filter, matchedResumeId],
  );
  const hiddenCompaniesKey = hiddenCompanies.join('\u0000');
  const requestFilter = useMemo<JobSearchQuery>(() => {
    const hidden = hiddenCompaniesKey ? hiddenCompaniesKey.split('\u0000') : [];
    if (hidden.length === 0) return browseFilter;
    // The filter's own exclusions first, then the most recently hidden companies
    // (the list grows at its end): past the server's cap, the oldest hides drop,
    // never the one the seeker just hid.
    const explicit = browseFilter.excludedCompanies ?? [];
    const taken = new Set(explicit);
    const room = Math.max(0, MAX_EXCLUDED_COMPANIES - taken.size);
    const newest = room === 0 ? [] : hidden.filter((name) => !taken.has(name)).slice(-room);
    const excluded = Array.from(new Set([...explicit, ...newest])).slice(0, MAX_EXCLUDED_COMPANIES);
    return { ...browseFilter, excludedCompanies: excluded };
  }, [browseFilter, hiddenCompaniesKey]);

  // Hold the first listing until résumé selection settles (or a short wait
  // runs out). Fired without `resumeId`, it would be requested again once the
  // résumé resolves, plus a match call for scores that second listing carries.
  const [selectionWaitOver, setSelectionWaitOver] = useState(matchSelectionResolved);
  useEffect(() => {
    if (selectionWaitOver) return;
    if (matchSelectionResolved) {
      setSelectionWaitOver(true);
      return;
    }
    const timer = window.setTimeout(() => setSelectionWaitOver(true), MATCH_SELECTION_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [matchSelectionResolved, selectionWaitOver]);
  const catalogReady = selectionWaitOver || matchSelectionResolved;

  useEffect(() => {
    if (!enabled || !catalogReady) return;
    const skip = skipSnapBackFetchRef.current;
    skipSnapBackFetchRef.current = null;
    // Skip only the snap-back itself; a filter or refresh change batched into
    // the same render still fetches.
    if (
      skip &&
      skip.offset === offset &&
      skip.requestFilter === requestFilter &&
      skip.refreshVersion === refreshVersion
    ) {
      return;
    }
    let active = true;
    const requestId = ++requestRef.current;
    const requestOffset = offset;
    const controller = new AbortController();
    setError(null);
    // The results on screen are stale from here, including the debounce wait:
    // the board dims them and says it is updating instead of passing them off
    // as matches for the new query.
    setLoading(true);
    // Only debounce when a keystroke-heavy text field actually changed. A page
    // change (offset) or a discrete facet toggle fetches immediately instead of
    // waiting out the text debounce.
    const textSignature = textDebounceSignature(filter);
    const textChanged = textSignature !== lastTextSignatureRef.current;
    lastTextSignatureRef.current = textSignature;
    const debounceMs = textChanged ? 450 : 0;
    const snapBack = () => {
      if (requestOffset === lastGoodOffsetRef.current) return;
      // A reloaded or shared `?page=5` that fails before anything loaded keeps
      // its page (and URL): Retry asks for that page again, not for page 1.
      if (!anyPageLoadedRef.current) return;
      skipSnapBackFetchRef.current = {
        offset: lastGoodOffsetRef.current,
        requestFilter,
        refreshVersion,
      };
      setLoading(false);
      setOffset(lastGoodOffsetRef.current);
      onPageSnapRef.current?.(Math.floor(lastGoodOffsetRef.current / JOBS_PAGE_SIZE) + 1);
    };
    const timer = window.setTimeout(() => {
      void listJobs(
        {
          ...requestFilter,
          limit: JOBS_PAGE_SIZE,
          offset: requestOffset,
        },
        { signal: controller.signal },
      )
        .then((page) => {
          if (!active || requestId !== requestRef.current) return;
          if (page.error) {
            setError(page.error);
            snapBack();
            return;
          }
          const nextTotal = Number.isFinite(page.total) ? Math.max(0, page.total) : 0;
          // The last page with rows, and never past the deepest page the server pages to.
          const maxOffset = Math.min(
            nextTotal === 0 ? 0 : Math.floor((nextTotal - 1) / JOBS_PAGE_SIZE) * JOBS_PAGE_SIZE,
            MAX_REACHABLE_OFFSET,
          );
          setTotal(nextTotal);
          setError(null);
          setFacets((previous) => {
            if (page.facets) return mergeJobFacets(previous, page.facets);
            if (requestOffset > 0) return previous;
            return EMPTY_JOB_FACETS;
          });
          if (page.roleCounts || requestOffset === 0) setRoleCounts(page.roleCounts ?? null);
          setEligibility(page.eligibility ?? null);
          // Coverage comes with the first page only.
          if (requestOffset === 0) setMatchCoverage(page.matchCoverage ?? null);
          if (requestOffset > maxOffset) {
            // This empty response isn't a successful page. Retry the
            // corrected page if its fetch fails before any rows arrive.
            if (lastGoodOffsetRef.current > maxOffset) {
              anyPageLoadedRef.current = false;
              setListing({ resumeId: matchedResumeId, jobs: NO_JOBS });
            }
            setOffset(maxOffset);
            onPageSnapRef.current?.(Math.floor(maxOffset / JOBS_PAGE_SIZE) + 1);
            return;
          }
          setListing({ resumeId: matchedResumeId, jobs: page.jobs });
          anyPageLoadedRef.current = true;
          lastGoodOffsetRef.current = requestOffset;
        })
        .catch((reason: unknown) => {
          if (!active || requestId !== requestRef.current) return;
          if (reason instanceof DOMException && reason.name === 'AbortError') return;
          // Keep the last good page, total, and facets in place; the board shows
          // a dismissible retry banner instead of wiping the results a transient
          // failure could otherwise blank out.
          setError(reason instanceof Error ? reason.message : 'Could not load jobs');
          // Snap the page indicator back to the last successfully-loaded offset so
          // it matches the results still on screen.
          snapBack();
        })
        .finally(() => {
          if (active && requestId === requestRef.current) setLoading(false);
        });
    }, debounceMs);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
    // `filter` (whole) drives textDebounceSignature and requestFilter is derived
    // from it — both change together on any filter edit, so listing `filter`
    // covers the individual text fields.
  }, [requestFilter, catalogReady, enabled, filter, offset, refreshVersion, matchedResumeId]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void getJobStats()
      .then((nextStats) => {
        if (active) setStats(nextStats);
      })
      .catch(() => {
        if (active) setStats(null);
      });
    return () => {
      active = false;
    };
  }, [enabled]);

  const changePage = useCallback((page: number) => {
    setOffset(clampPageOffset(page));
  }, []);

  const retry = useCallback(() => {
    setRefreshVersion((version) => version + 1);
  }, []);

  const sources = useMemo(
    () =>
      Array.from(
        new Set([
          ...facets.sources,
          ...jobs.map((job) => job.source).filter(Boolean),
          ...(filter.source ? [filter.source] : []),
        ]),
      ).sort(),
    [facets.sources, filter.source, jobs],
  );

  const departments = useMemo(
    () =>
      Array.from(
        new Set([
          ...facets.departments,
          ...jobs.map((job) => job.department).filter(Boolean),
          ...(filter.department ? [filter.department] : []),
        ]),
      ).sort(),
    [facets.departments, filter.department, jobs],
  );

  return {
    jobs,
    stats,
    filter,
    browseFilter,
    facets,
    /** Postings per role for the current filters minus the role filter; null when unknown. */
    roleCounts,
    /** The eligibility filter the last page applied; null before one loads. */
    eligibility,
    /** "Scored N of M" for the résumé in use; null without one. */
    matchCoverage: matchCoverage?.resumeId === matchedResumeId ? matchCoverage : null,
    total,
    loading,
    error,
    sources,
    departments,
    page: Math.floor(offset / JOBS_PAGE_SIZE) + 1,
    totalPages: Math.max(1, Math.min(Math.ceil(total / JOBS_PAGE_SIZE), MAX_REACHABLE_PAGES)),
    pageSize: JOBS_PAGE_SIZE,
    updateFilter,
    changePage,
    retry,
  };
}
