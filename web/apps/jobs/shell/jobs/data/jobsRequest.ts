import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { NETWORK_ERROR_MESSAGE } from '@linearbits/shared/api/request';
import type { Application } from '@jobs/lib/types/jobTypes';

/** Error branch of a jobsRequest, plus structured fields some endpoints attach. */
export interface JobsRequestError {
  ok: false;
  status: number;
  error: string;
  /** Required screening questions still unanswered (first-party apply 400s). */
  missingQuestionIds?: string[];
  /** The application as saved elsewhere, when a PATCH's expectedUpdatedAt was stale (409). */
  conflict?: Application;
}

const JOBS_REQUEST_TIMEOUT_MS = 30_000;

/**
 * {@link platformFetchResult} for writes that show the server's refusal (403
 * upgrade hints, 409s): a 401 reaches the session signal, a 5xx reads as the
 * generic server message, and unanswered screening questions come through.
 */
export async function jobsRequest<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = JOBS_REQUEST_TIMEOUT_MS,
): Promise<{ ok: true; data: T } | JobsRequestError> {
  let missingQuestionIds: string[] = [];
  let conflict: Application | undefined;
  try {
    const outcome = await platformFetchResult<T>(path, {
      ...init,
      timeoutMs,
      onErrorBody: (body) => {
        const envelope = body as {
          code?: unknown;
          fields?: {
            missingQuestionIds?: unknown;
            application?: unknown;
          };
        };
        const ids = envelope?.fields?.missingQuestionIds;
        if (Array.isArray(ids)) missingQuestionIds = ids.filter((id) => typeof id === 'string');
        const current = envelope?.fields?.application as Partial<Application> | null | undefined;
        if (envelope?.code === 'conflict' && typeof current?.id === 'string') {
          conflict = current as Application;
        }
      },
    });
    if (outcome.ok) return { ok: true, data: outcome.data as T };
    return {
      ok: false,
      status: outcome.status,
      error: outcome.error,
      ...(missingQuestionIds.length > 0 ? { missingQuestionIds } : {}),
      ...(conflict && outcome.status === 409 ? { conflict } : {}),
    };
  } catch {
    // The caller cancelled the request.
    return { ok: false, status: 0, error: NETWORK_ERROR_MESSAGE };
  }
}
