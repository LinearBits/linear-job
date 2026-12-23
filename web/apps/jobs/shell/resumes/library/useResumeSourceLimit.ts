import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { MAX_SOURCE_RESUMES } from '@jobs/lib/resumeLimits';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import type { ResumesApiResult } from '../data/resumesApi';
import { LIMIT_REACHED_COPY } from './createOwnedResume';

export function useResumeSourceLimit(ownerProfileId: string | null): number {
  const runtime = useAppRuntime();
  const query = useQuery(
    {
      queryKey: ['resumes', 'quota', ownerProfileId],
      queryFn: ({ signal }) =>
        platformFetchResult<{ limit: number }>('/api/resumes/quota', {
          cache: 'no-store',
          signal,
        }),
      enabled: Boolean(ownerProfileId),
      staleTime: 0,
      gcTime: 0,
    },
    runtime.queryClient,
  );
  const data = query.data;
  if (
    ownerProfileId &&
    data?.ok &&
    data.data !== null &&
    Number.isSafeInteger(data.data.limit) &&
    data.data.limit >= MAX_SOURCE_RESUMES
  ) {
    return data.data.limit;
  }
  return MAX_SOURCE_RESUMES;
}

export function sourceLimitReachedCopy(sourceLimit: number): string {
  return sourceLimit === MAX_SOURCE_RESUMES
    ? LIMIT_REACHED_COPY
    : `Delete one of your ${sourceLimit} résumés before adding another.`;
}

/** What to say when a deleted résumé cannot come back. */
export function restoreErrorCopy(
  res: Extract<ResumesApiResult<unknown>, { ok: false }>,
  title: string,
  sourceLimit: number,
) {
  if (res.code === 'resume_limit_reached') {
    return `You already have ${sourceLimit} résumés. Delete one, then restore “${title}”.`;
  }
  if (res.status === 404) return `“${title}” can no longer be restored.`;
  return `Could not restore “${title}” — please try again.`;
}
