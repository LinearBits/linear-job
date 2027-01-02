import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { listResumesResult, type ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';
import { fetchApplicationsPage } from '@jobs/shell/jobs/data/jobsApi';
import { trackedLetterJobs, type LetterJob } from './cover-letters/coverLetterHelpers';
import { useSignedIn } from '@jobs/hooks/useSignedIn';

interface ApplyKitSourcesData {
  resumes: ResumeSummary[];
  jobs: LetterJob[];
  error: string | null;
}

/**
 * The résumés and pipeline jobs a cover letter can be written from. Jobs come
 * from the candidate's own pipeline: those are the roles they are applying to.
 */
export function useApplyKitSources(): {
  resumes: ResumeSummary[];
  jobs: LetterJob[];
  loading: boolean;
  /** Set when the résumés or the tracked jobs could not be read. */
  error: string | null;
  retry: () => void;
} {
  const signedIn = useSignedIn();
  const { queryClient } = useAppRuntime();
  const { data, isPending, refetch } = useQuery<ApplyKitSourcesData>(
    {
      queryKey: ['jobs', 'apply', 'kit-sources'],
      enabled: signedIn,
      staleTime: 0,
      queryFn: async () => {
        const [resumeResult, page] = await Promise.all([
          listResumesResult().catch(() => null),
          fetchApplicationsPage(100).catch(() => null),
        ]);
        const failed: string[] = [];
        let resumes: ResumeSummary[] = [];
        if (resumeResult?.ok) resumes = resumeResult.data;
        else failed.push('your résumés');
        let jobs: LetterJob[] = [];
        if (page) {
          jobs = trackedLetterJobs(page.applications);
        } else {
          failed.push('your tracked jobs');
        }
        return {
          resumes,
          jobs,
          error: failed.length > 0 ? `Could not load ${failed.join(' or ')}.` : null,
        };
      },
    },
    queryClient,
  );

  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  if (!signedIn) {
    return { resumes: [], jobs: [], loading: false, error: null, retry };
  }

  return {
    resumes: data?.resumes ?? [],
    jobs: data?.jobs ?? [],
    loading: isPending,
    error: data?.error ?? null,
    retry,
  };
}
