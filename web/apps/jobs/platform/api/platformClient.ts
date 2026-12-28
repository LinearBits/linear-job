import {
  NETWORK_ERROR_MESSAGE,
  REQUEST_TIMEOUT_MS,
  SERVER_ERROR_MESSAGE,
  apiUrl,
  isServerFailureStatus,
  requestAbortScope,
} from '@linearbits/shared/api/request';
import { publishSessionUnauthorized } from '@/lib/session/sessionSignal';
import { noteDailyJobLimitResponse } from './dailyJobLimitSignal';
import { noteJobsAccessResponse } from './jobsAccessSignal';

/**
 * Jobs REST client for the same-origin Pad API (`/api/jobs/*`, `/api/resumes/*`,
 * `/api/employer/*`, …). URL resolution and the request deadline come from the
 * shared request primitives Learn's own client uses; a 401 on a credentialed
 * call is published on the shared session signal so Learn's session integrity
 * check reacts to it exactly as it does for its own requests.
 */

/** Default request budget; endpoints that legitimately run longer pass `timeoutMs`. */
export const PLATFORM_FETCH_TIMEOUT_MS = REQUEST_TIMEOUT_MS;

type JobsFetchInit = RequestInit & {
  /** `false` sends the request without the session cookie. */
  auth?: boolean | undefined;
  /** Overrides {@link PLATFORM_FETCH_TIMEOUT_MS} for this call. */
  timeoutMs?: number | undefined;
  /** Receives a failed response's parsed JSON body, for structured error fields. */
  onErrorBody?: ((body: unknown) => void) | undefined;
};

/** Result shape for API modules that need explicit error states. */
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number };

/** Like {@link ApiResult}, keeping the success status (204 → `data: null`). */
export type PlatformFetchResult<T> =
  | { ok: true; status: number; data: T | null }
  | { ok: false; status: number; error: string };

export class ApiRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
  }
}

async function readJsonBody<T>(res: Response): Promise<T | null> {
  return (await res.json().catch(() => null)) as T | null;
}

function sendsJson(body: BodyInit | null | undefined): boolean {
  if (!body) return false;
  return !(
    (typeof FormData !== 'undefined' && body instanceof FormData) ||
    (typeof Blob !== 'undefined' && body instanceof Blob) ||
    (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams)
  );
}

type JobsErrorBody = { detail?: unknown; error?: unknown; title?: unknown };

function problemMessage(body: JobsErrorBody | null): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  for (const candidate of [body.detail, body.error, body.title]) {
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate;
  }
  return undefined;
}

/**
 * Sends one request. A caller-initiated abort rethrows so callers can tell
 * cancellation apart from failure; every other failure resolves to `ok: false`.
 */
export async function platformFetchResult<T>(
  path: string,
  init: JobsFetchInit = {},
): Promise<PlatformFetchResult<T>> {
  const { auth, timeoutMs, onErrorBody, ...requestInit } = init;
  const headers = new Headers(requestInit.headers);
  if (!headers.has('Content-Type') && sendsJson(requestInit.body)) {
    headers.set('Content-Type', 'application/json');
  }
  const credentials = requestInit.credentials ?? (auth === false ? 'omit' : 'include');
  const callerSignal = requestInit.signal;
  const scope = requestAbortScope(callerSignal, timeoutMs ?? PLATFORM_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(apiUrl(path), {
      ...requestInit,
      headers,
      credentials,
      signal: scope.signal,
    });
    if (res.status === 204) return { ok: true, status: 204, data: null };
    if (!res.ok) {
      const body = await readJsonBody<JobsErrorBody>(res);
      const message = problemMessage(body);
      if (res.status === 401 && credentials !== 'omit') publishSessionUnauthorized(path);
      noteJobsAccessResponse(res.status, message);
      noteDailyJobLimitResponse(res.status, body);
      onErrorBody?.(body);
      return {
        ok: false,
        status: res.status,
        error: isServerFailureStatus(res.status)
          ? SERVER_ERROR_MESSAGE
          : (message ?? `Request failed (${res.status})`),
      };
    }
    return { ok: true, status: res.status, data: await readJsonBody<T>(res) };
  } catch (err) {
    if (callerSignal?.aborted) throw err;
    return { ok: false, status: 0, error: NETWORK_ERROR_MESSAGE };
  } finally {
    scope.cleanup();
  }
}

/** Preserves the HTTP status and server error text on failure. */
export async function apiRequest<T>(
  path: string,
  init: JobsFetchInit = {},
): Promise<ApiResult<T | null>> {
  const outcome = await platformFetchResult<T>(path, init);
  if (!outcome.ok) return { ok: false, status: outcome.status, error: outcome.error };
  return { ok: true, data: outcome.data };
}

/** Throwing wrapper for modules that surface errors via exceptions (hub data APIs). */
export async function apiRequestOrThrow<T>(path: string, init: JobsFetchInit = {}): Promise<T> {
  const result = await apiRequest<T>(path, init);
  if (!result.ok) throw new ApiRequestError(result.error, result.status);
  return result.data as T;
}

/**
 * Optional reads that treat any failure as empty (`null`). Surfaces that must
 * tell an error from empty data use {@link platformFetchResult} instead.
 */
export async function platformFetch<T>(path: string, init: JobsFetchInit = {}): Promise<T | null> {
  const outcome = await platformFetchResult<T>(path, init);
  return outcome.ok ? outcome.data : null;
}
