import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NETWORK_ERROR_MESSAGE, SERVER_ERROR_MESSAGE } from '@linearbits/shared/api/request';

const publishSessionUnauthorized = vi.hoisted(() => vi.fn());

vi.mock('@/lib/session/sessionSignal', () => ({ publishSessionUnauthorized }));

import {
  apiRequest,
  ApiRequestError,
  apiRequestOrThrow,
  PLATFORM_FETCH_TIMEOUT_MS,
  platformFetch,
  platformFetchResult,
} from './platformClient';

function response(status: number, body?: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === undefined) throw new SyntaxError('Unexpected end of JSON input');
      return body;
    },
  };
}

function lastInit(fetchMock: { mock: { calls: readonly (readonly unknown[])[] } }): RequestInit {
  return (fetchMock.mock.calls.at(-1)?.[1] ?? {}) as RequestInit;
}

describe('jobs platformClient', () => {
  beforeEach(() => {
    publishSessionUnauthorized.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends the session cookie by default and omits it for auth:false', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(200, {}));
    vi.stubGlobal('fetch', fetchMock);

    await platformFetch('/api/jobs/stats');
    expect(lastInit(fetchMock).credentials).toBe('include');

    await platformFetch('/api/jobs/stats', { auth: false });
    expect(lastInit(fetchMock).credentials).toBe('omit');
    expect(lastInit(fetchMock)).not.toHaveProperty('auth');
  });

  it('resolves the path against the shared API base', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(200, {}));
    vi.stubGlobal('fetch', fetchMock);

    await platformFetch('/api/jobs/stats');

    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/api\/jobs\/stats$/);
  });

  it('declares a JSON body but leaves FormData to the browser', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(200, {}));
    vi.stubGlobal('fetch', fetchMock);

    await platformFetch('/api/jobs/applications', { method: 'POST', body: '{"a":1}' });
    expect(new Headers(lastInit(fetchMock).headers).get('Content-Type')).toBe('application/json');

    await platformFetch('/api/resumes', { method: 'POST', body: new FormData() });
    expect(new Headers(lastInit(fetchMock).headers).has('Content-Type')).toBe(false);
  });

  it('keeps a caller-supplied Content-Type', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(200, {}));
    vi.stubGlobal('fetch', fetchMock);

    await platformFetch('/api/jobs/x', {
      method: 'POST',
      body: 'plain',
      headers: { 'Content-Type': 'text/plain' },
    });

    expect(new Headers(lastInit(fetchMock).headers).get('Content-Type')).toBe('text/plain');
  });

  it('reports 204 as success with no data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(204)));

    await expect(platformFetchResult('/api/jobs/x')).resolves.toEqual({
      ok: true,
      status: 204,
      data: null,
    });
  });

  it('returns the parsed body with the success status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(201, { n: 1 })));

    await expect(platformFetchResult<{ n: number }>('/api/jobs/x')).resolves.toEqual({
      ok: true,
      status: 201,
      data: { n: 1 },
    });
  });

  it('maps a 4xx response to the server error text and status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(409, { error: 'Already applied' })));

    await expect(apiRequest('/api/jobs/x')).resolves.toEqual({
      ok: false,
      status: 409,
      error: 'Already applied',
    });
  });

  it('hides a 5xx response body behind the shared server line', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response(503, { error: 'database unavailable' })),
    );

    await expect(apiRequest('/api/jobs/x')).resolves.toEqual({
      ok: false,
      status: 503,
      error: SERVER_ERROR_MESSAGE,
    });
  });

  it('falls back to a status message when a 4xx body is unreadable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(404)));

    await expect(platformFetchResult('/api/jobs/x')).resolves.toEqual({
      ok: false,
      status: 404,
      error: 'Request failed (404)',
    });
  });

  it('publishes a credentialed 401 on the shared session signal', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(401, { error: 'sign in' })));

    await platformFetchResult('/api/jobs/applications');

    expect(publishSessionUnauthorized).toHaveBeenCalledWith('/api/jobs/applications');
  });

  it('does not publish a 401 from an anonymous request', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(401, { error: 'sign in' })));

    await platformFetchResult('/api/jobs/stats', { auth: false });

    expect(publishSessionUnauthorized).not.toHaveBeenCalled();
  });

  it('turns a network failure into the shared network message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    await expect(apiRequest('/api/jobs/x')).resolves.toEqual({
      ok: false,
      status: 0,
      error: NETWORK_ERROR_MESSAGE,
    });
    await expect(platformFetch('/api/jobs/x')).resolves.toBeNull();
  });

  it('rethrows when the caller aborts', async () => {
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('Aborted', 'AbortError')));

    await expect(
      platformFetchResult('/api/jobs/x', { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('times out at the default budget and reports it as a network failure', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          }),
      ),
    );

    const pending = apiRequest('/api/jobs/x', { signal: new AbortController().signal });
    await vi.advanceTimersByTimeAsync(PLATFORM_FETCH_TIMEOUT_MS);

    await expect(pending).resolves.toEqual({
      ok: false,
      status: 0,
      error: NETWORK_ERROR_MESSAGE,
    });
  });

  it('honours a caller-raised timeout and does not forward it to fetch', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise((resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          setTimeout(() => resolve(response(200, { ok: true })), PLATFORM_FETCH_TIMEOUT_MS + 1_000);
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const pending = apiRequest('/api/jobs/salary-insights', { timeoutMs: 40_000 });
    await vi.advanceTimersByTimeAsync(PLATFORM_FETCH_TIMEOUT_MS + 1_000);

    await expect(pending).resolves.toEqual({ ok: true, data: { ok: true } });
    expect(lastInit(fetchMock)).not.toHaveProperty('timeoutMs');
  });

  it('apiRequestOrThrow throws ApiRequestError carrying the status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(403, { error: 'Forbidden' })));

    const error = await apiRequestOrThrow('/api/jobs/x').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ message: 'Forbidden', status: 403 });
  });

  it('reads detail-only RFC 7807 Problem responses and admin-preview refusals', async () => {
    const dispatched: boolean[] = [];
    const onAccess = (event: Event) => dispatched.push(Boolean((event as CustomEvent).detail));
    const hasWindow = typeof window !== 'undefined';
    if (hasWindow) window.addEventListener('linear-jobs:access-denied', onAccess);
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          response(403, {
            type: 'https://linearbits.com/errors/forbidden',
            title: 'Forbidden',
            status: 403,
            detail: 'Jobs is in admin preview',
            code: 'forbidden',
          }),
        ),
      );

      await expect(apiRequest('/api/jobs/x')).resolves.toEqual({
        ok: false,
        status: 403,
        error: 'Jobs is in admin preview',
      });
      if (hasWindow) expect(dispatched).toEqual([true]);
    } finally {
      if (hasWindow) window.removeEventListener('linear-jobs:access-denied', onAccess);
    }
  });
});
