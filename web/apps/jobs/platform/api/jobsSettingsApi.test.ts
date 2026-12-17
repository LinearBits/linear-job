import { afterEach, describe, expect, it, vi } from 'vitest';

const platformFetchResult = vi.hoisted(() => vi.fn());

vi.mock('@/platform/api/platformClient', () => ({
  platformFetchResult,
  getPlatformFetchAudienceKey: () => 'account-a',
}));

import { invalidateUserSettingsCache } from '@/platform/api/userSettingsApi';
import {
  getJobsSettings,
  JOBS_SETTINGS_KEY,
  mergeJobsSettings,
  removeJobsSavedSearches,
  setRadarPin,
} from './jobsSettingsApi';

const LEARN_BLOB = { theme: 'dark', learnProfile: { role: 'backend' } };

function putBody(call: number): unknown {
  const init = platformFetchResult.mock.calls[call]?.[1] as RequestInit | undefined;
  return JSON.parse(String(init?.body));
}

describe('jobsSettingsApi', () => {
  afterEach(() => {
    platformFetchResult.mockReset();
    invalidateUserSettingsCache();
  });

  it('reads only the jobs namespace of the shared settings blob', async () => {
    platformFetchResult.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: {
        ...LEARN_BLOB,
        savedSearches: ['other'],
        jobs: { savedSearches: [{ id: 's1' }] },
      },
    });

    await expect(getJobsSettings()).resolves.toEqual({
      savedSearches: [{ id: 's1' }],
    });
  });

  it('treats a missing or malformed namespace as empty settings', async () => {
    platformFetchResult.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: LEARN_BLOB,
    });
    await expect(getJobsSettings()).resolves.toEqual({});

    invalidateUserSettingsCache();
    platformFetchResult.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: { jobs: { savedSearches: 'not-a-list' } },
    });
    await expect(getJobsSettings()).resolves.toEqual({});
  });

  it('returns null when the blob cannot be read', async () => {
    platformFetchResult.mockResolvedValueOnce({
      ok: false,
      status: 500,
      error: 'boom',
    });

    await expect(getJobsSettings()).resolves.toBeNull();
  });

  it('writes the merged namespace and never another top-level key', async () => {
    platformFetchResult
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: {
          ...LEARN_BLOB,
          jobs: { savedSearches: [{ id: 'old' }], other: true },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: {
          ...LEARN_BLOB,
          jobs: { savedSearches: [{ id: 'new' }], other: true },
        },
      });

    await expect(mergeJobsSettings({ savedSearches: [{ id: 'new' }] })).resolves.toEqual({
      savedSearches: [{ id: 'new' }],
    });

    const init = platformFetchResult.mock.calls[1]?.[1] as RequestInit;
    expect(init.method).toBe('PUT');
    expect(Object.keys(putBody(1) as object)).toEqual([JOBS_SETTINGS_KEY]);
    expect(putBody(1)).toEqual({
      jobs: { savedSearches: [{ id: 'new' }], other: true },
    });
  });

  it('drops presets that became account saved searches and keeps the rest', async () => {
    platformFetchResult.mockImplementation(async (_path: string, init?: RequestInit) => ({
      ok: true,
      status: 200,
      data: init?.method
        ? {
            ...LEARN_BLOB,
            ...(JSON.parse(String(init.body)) as Record<string, unknown>),
          }
        : {
            ...LEARN_BLOB,
            jobs: { savedSearches: [{ id: 'a' }, { id: 'b' }], other: true },
          },
    }));

    await expect(removeJobsSavedSearches(new Set(['a']))).resolves.toBe(true);

    expect(putBody(1)).toEqual({
      jobs: { savedSearches: [{ id: 'b' }], other: true },
    });
  });

  it('aborts the write when the current namespace cannot be read', async () => {
    platformFetchResult.mockResolvedValueOnce({
      ok: false,
      status: 503,
      error: 'down',
    });

    await expect(mergeJobsSettings({ savedSearches: [] })).resolves.toBeNull();
    expect(platformFetchResult).toHaveBeenCalledTimes(1);
  });

  it('serializes writes so each merges into the previous result', async () => {
    let stored: Record<string, unknown> = { ...LEARN_BLOB };
    platformFetchResult.mockImplementation(async (_path: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        stored = {
          ...stored,
          ...(JSON.parse(String(init.body)) as Record<string, unknown>),
        };
      }
      return { ok: true, status: 200, data: stored };
    });

    await Promise.all([
      mergeJobsSettings({ savedSearches: [{ id: 'a' }] }),
      mergeJobsSettings({ savedSearches: [{ id: 'b' }] }),
    ]);

    const methods = platformFetchResult.mock.calls.map(
      ([, init]) => (init as RequestInit | undefined)?.method ?? 'GET',
    );
    expect(methods).toEqual(['GET', 'PUT', 'GET', 'PUT']);
    expect(stored).toEqual({
      ...LEARN_BLOB,
      jobs: { savedSearches: [{ id: 'b' }] },
    });
  });
});

describe('Radar watchlist sync', () => {
  afterEach(() => {
    platformFetchResult.mockReset();
    invalidateUserSettingsCache();
  });

  it('replays one pin on a revision conflict without dropping other devices or jobs settings', async () => {
    const read = (revision: number, radarWatchlist: string[]) => ({
      ok: true,
      status: 200,
      data: {
        settingsRevisions: { jobs: revision },
        jobs: { radarWatchlist, savedSearches: [{ id: 'saved' }], other: true },
      },
    });
    platformFetchResult
      .mockResolvedValueOnce(read(1, ['stripe']))
      .mockResolvedValueOnce({ ok: false, status: 409 })
      .mockResolvedValueOnce(read(2, ['stripe', 'linear']))
      .mockResolvedValueOnce(read(3, ['stripe', 'linear', 'anthropic']));
    await expect(setRadarPin('anthropic', true, ['stale'])).resolves.toEqual([
      'stripe',
      'linear',
      'anthropic',
    ]);
    expect(putBody(3)).toMatchObject({
      jobs: {
        radarWatchlist: ['stripe', 'linear', 'anthropic'],
        savedSearches: [{ id: 'saved' }],
        other: true,
      },
    });
  });

  it('keeps an intentional empty list authoritative and treats unpin as idempotent', async () => {
    platformFetchResult.mockResolvedValue({
      ok: true,
      status: 200,
      data: { jobs: { radarWatchlist: [] } },
    });
    await expect(setRadarPin('stripe', false, ['stripe', 'linear'])).resolves.toEqual([]);
    expect(putBody(1)).toMatchObject({ jobs: { radarWatchlist: [] } });
  });

  it('migrates the signed-in device list on the first edit only', async () => {
    platformFetchResult
      .mockResolvedValueOnce({ ok: true, status: 200, data: { jobs: {} } })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { jobs: { radarWatchlist: ['stripe', 'linear'] } },
      });
    await setRadarPin('linear', true, ['stripe', 'stripe']);
    expect(putBody(1)).toEqual({ jobs: { radarWatchlist: ['stripe', 'linear'] } });
  });

  it('does not send an update after a failed settings read', async () => {
    platformFetchResult.mockResolvedValueOnce({ ok: false, status: 503 });
    await expect(setRadarPin('linear', true, [])).resolves.toBeNull();
    expect(platformFetchResult).toHaveBeenCalledTimes(1);
  });
});
