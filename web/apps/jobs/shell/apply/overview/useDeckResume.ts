import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { listResumesResult, type ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';
import {
  setHubActiveResume,
  useHubActiveResume,
} from '@jobs/shell/hub/resume-lab/hubActiveResumeStore';

/**
 * The résumé the deck scores against, defaulting to the newest one.
 */
export function useDeckResume(): {
  resumes: ResumeSummary[];
  resumeId: string | null;
  setResumeId: (id: string) => void;
  loading: boolean;
  error: string | null;
  retry: () => void;
} {
  const active = useHubActiveResume();
  const { queryClient } = useAppRuntime();
  const {
    data,
    error: queryError,
    isFetching,
    refetch,
  } = useQuery(
    {
      queryKey: ['jobs', 'apply', 'deck-resumes'],
      staleTime: 0,
      queryFn: async () => {
        const result = await listResumesResult();
        if (!result.ok) {
          throw new Error(result.error || 'Could not load your résumés');
        }
        return result.data;
      },
    },
    queryClient,
  );

  const resumes = data ?? [];
  const loading = isFetching;
  const error = isFetching
    ? null
    : queryError
      ? queryError instanceof Error
        ? queryError.message
        : 'Could not load your résumés'
      : null;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const known = resumes.some((resume) => resume.id === active);
  // `/api/resumes` lists newest first — the same résumé autopilot matches against.
  const resumeId = known ? active : (resumes[0]?.id ?? null);
  return { resumes, resumeId, setResumeId: setHubActiveResume, loading, error, retry };
}
