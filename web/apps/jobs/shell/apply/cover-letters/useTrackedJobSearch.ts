import { useEffect, useRef, useState } from 'react';
import { listApplicationsStrict, type JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { JOB_SEARCH_PAGE_SIZE } from './coverLetterHelpers';

/** Debounced, paginated search over the user's tracked jobs for the cover-letter picker. */
export function useTrackedJobSearch(signedIn: boolean) {
  const [jobSearch, setJobSearch] = useState('');
  const [matchedJobs, setMatchedJobs] = useState<JobSummary[]>([]);
  const [jobSearchTotal, setJobSearchTotal] = useState(0);
  const [jobSearchOffset, setJobSearchOffset] = useState(0);
  const [jobSearchLoading, setJobSearchLoading] = useState(false);
  const [jobSearchLoadingMore, setJobSearchLoadingMore] = useState(false);
  const [jobSearchError, setJobSearchError] = useState(false);
  const [jobSearchAttempt, setJobSearchAttempt] = useState(0);
  const jobSearchVersion = useRef(0);

  useEffect(() => {
    const version = ++jobSearchVersion.current;
    const search = jobSearch.trim();
    if (!signedIn || !search) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      void listApplicationsStrict({ limit: JOB_SEARCH_PAGE_SIZE, offset: 0, search })
        .then((page) => {
          if (!alive || version !== jobSearchVersion.current) return;
          const seen = new Set<string>();
          setMatchedJobs(
            page.applications.flatMap((app) => {
              if (!app.job || seen.has(app.job.id)) return [];
              seen.add(app.job.id);
              return [app.job];
            }),
          );
          setJobSearchTotal(page.total);
          setJobSearchOffset(page.applications.length);
          setJobSearchError(false);
        })
        .catch(() => {
          if (alive && version === jobSearchVersion.current) setJobSearchError(true);
        })
        .finally(() => {
          if (alive && version === jobSearchVersion.current) setJobSearchLoading(false);
        });
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [signedIn, jobSearch, jobSearchAttempt]);

  const loadMoreJobs = async () => {
    if (jobSearchLoading || jobSearchLoadingMore || jobSearchOffset >= jobSearchTotal) return;
    const version = jobSearchVersion.current;
    setJobSearchLoadingMore(true);
    setJobSearchError(false);
    try {
      const page = await listApplicationsStrict({
        limit: JOB_SEARCH_PAGE_SIZE,
        offset: jobSearchOffset,
        search: jobSearch.trim(),
      });
      if (version !== jobSearchVersion.current) return;
      setMatchedJobs((previous) => {
        const seen = new Set(previous.map((job) => job.id));
        return [
          ...previous,
          ...page.applications.flatMap((app) => {
            if (!app.job || seen.has(app.job.id)) return [];
            seen.add(app.job.id);
            return [app.job];
          }),
        ];
      });
      setJobSearchTotal(page.total);
      setJobSearchOffset(
        page.applications.length === 0 ? page.total : jobSearchOffset + page.applications.length,
      );
      setJobSearchError(false);
    } catch {
      if (version === jobSearchVersion.current) setJobSearchError(true);
    } finally {
      if (version === jobSearchVersion.current) setJobSearchLoadingMore(false);
    }
  };

  const onJobSearchChange = (value: string) => {
    setJobSearch(value);
    setMatchedJobs([]);
    setJobSearchTotal(0);
    setJobSearchOffset(0);
    setJobSearchError(false);
    setJobSearchLoadingMore(false);
    jobSearchVersion.current += 1;
    setJobSearchLoading(Boolean(value.trim()) && signedIn);
  };

  const loadMoreOrRetryJobs = () => {
    if (jobSearchOffset > 0) void loadMoreJobs();
    else {
      setJobSearchError(false);
      setJobSearchLoading(true);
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
