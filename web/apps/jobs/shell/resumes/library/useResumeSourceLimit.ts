import { useEffect, useState } from 'react';
import { MAX_SOURCE_RESUMES } from '@jobs/lib/resumeLimits';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import type { ResumesApiResult } from '../data/resumesApi';
import { LIMIT_REACHED_COPY } from './createOwnedResume';

export function useResumeSourceLimit(ownerProfileId: string | null): number {
  const [quota, setQuota] = useState<{ ownerId: string; limit: number } | null>(null);
  useEffect(() => {
    if (!ownerProfileId) return;
    const controller = new AbortController();
    void platformFetchResult<{ limit: number }>('/api/resumes/quota', {
      cache: 'no-store',
      signal: controller.signal,
    }).then((result) => {
      if (
        result.ok &&
        result.data !== null &&
        !controller.signal.aborted &&
        Number.isSafeInteger(result.data.limit) &&
        result.data.limit >= MAX_SOURCE_RESUMES
      ) {
        setQuota({ ownerId: ownerProfileId, limit: result.data.limit });
      }
    });
    return () => controller.abort();
  }, [ownerProfileId]);
  return quota && quota.ownerId === ownerProfileId ? quota.limit : MAX_SOURCE_RESUMES;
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
