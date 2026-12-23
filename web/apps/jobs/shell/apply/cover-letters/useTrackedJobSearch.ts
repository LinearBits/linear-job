import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { listApplicationsStrict, type JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { JOB_SEARCH_PAGE_SIZE } from './coverLetterHelpers';

interface TrackedJobSearchPage {
  jobs: JobSummary[];
  total: number;
  offset: number;
}

/** Debounced, paginated search over the user's tracked jobs for the cover-letter picker. */
export function useTrackedJobSearch(signedIn: boolean) {
  const { queryClient } = useAppRuntime();
  const [jobSearch, setJobSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [jobSearchLoadingMore, setJobSearchLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [jobSearchAttempt, setJobSearchAttempt] = useState(0);
  const jobSearchVersion = useRef(0);

  const trimmedSearch = jobSearch.trim();
  const activeSearch = signedIn && Boolean(trimmedSearch);
  const searchReady = activeSearch && debouncedSearch === trimmedSearch;

  useEffect(() => {
    if (!signedIn || !trimmedSearch) {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedSearch(trimmedSearch), 250);
    return () => window.clearTimeout(timer);
  }, [signedIn, trimmedSearch]);

  const searchKey = useMemo(
    () => ['jobs', 'apply', 'tracked-job-search', debouncedSearch, jobSearchAttempt] as const,
    [debouncedSearch, jobSearchAttempt],
  );

  const searchQuery = useQuery<TrackedJobSearchPage>(
    {
      queryKey: searchKey,
      enabled: searchReady,
      staleTime: 0,
      queryFn: async () => {
        const page = await listApplicationsStrict({
          limit: JOB_SEARCH_PAGE_SIZE,
          offset: 0,
          search: debouncedSearch,
        });
        const seen = new Set<string>();
        return {
          jobs: page.applications.flatMap((app) => {
            if (!app.job || seen.has(app.job.id)) return [];
            seen.add(app.job.id);
            return [app.job];
          }),
          total: page.total,
          offset: page.applications.length,
        };
      },
    },
    queryClient,
  );

  const matchedJobs = searchReady ? (searchQuery.data?.jobs ?? []) : [];
  const jobSearchTotal = searchReady ? (searchQuery.data?.total ?? 0) : 0;
  const jobSearchOffset = searchReady ? (searchQuery.data?.offset ?? 0) : 0;
  const jobSearchLoading = activeSearch
    ? !searchReady || (searchQuery.isFetching && !jobSearchLoadingMore)
    : false;
  const jobSearchError = searchReady ? loadMoreError || searchQuery.isError : false;

  const loadMoreJobs = async () => {
    if (jobSearchLoading || jobSearchLoadingMore || jobSearchOffset >= jobSearchTotal) return;
    const version = jobSearchVersion.current;
    setJobSearchLoadingMore(true);
    setLoadMoreError(false);
    try {
      const page = await listApplicationsStrict({
        limit: JOB_SEARCH_PAGE_SIZE,
        offset: jobSearchOffset,
        search: trimmedSearch,
      });
      if (version !== jobSearchVersion.current) return;
      queryClient.setQueryData<TrackedJobSearchPage>(searchKey, (previous) => {
        const prevJobs = previous?.jobs ?? [];
        const seen = new Set(prevJobs.map((job) => job.id));
        return {
          jobs: [
            ...prevJobs,
            ...page.applications.flatMap((app) => {
              if (!app.job || seen.has(app.job.id)) return [];
              seen.add(app.job.id);
              return [app.job];
            }),
          ],
          total: page.total,
          offset:
            page.applications.length === 0
              ? page.total
              : jobSearchOffset + page.applications.length,
        };
      });
      setLoadMoreError(false);
    } catch {
      if (version === jobSearchVersion.current) setLoadMoreError(true);
    } finally {
      if (version === jobSearchVersion.current) setJobSearchLoadingMore(false);
    }
  };

  const onJobSearchChange = (value: string) => {
    setJobSearch(value);
    setLoadMoreError(false);
    setJobSearchLoadingMore(false);
    jobSearchVersion.current += 1;
  };

  const loadMoreOrRetryJobs = () => {
    if (jobSearchOffset > 0) void loadMoreJobs();
    else {
      setLoadMoreError(false);
      setJobSearchAttempt((attempt) => attempt + 1);
    }
  };

  return {
    jobSearch,
    matchedJobs,
    jobSearchTotal,
    jobSearchOffset,
    jobSearchLoading,
    jobSearchLoadingMore,
    jobSearchError,
    onJobSearchChange,
    loadMoreOrRetryJobs,
  };
}
