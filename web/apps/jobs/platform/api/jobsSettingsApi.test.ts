import { afterEach, describe, expect, it, vi } from 'vitest';

const platformFetchResult = vi.hoisted(() => vi.fn());

vi.mock('@/platform/api/platformClient', () => ({
  platformFetchResult,
  getPlatformFetchAudienceKey: () => 'account-a',
}));

import { invalidateUserSettingsCache } from '@/platform/api/userSettingsApi';
import { getJobsSettings, setRadarPin } from './jobsSettingsApi';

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
        radarWatchlist: ['other'],
        jobs: { radarWatchlist: ['stripe'] },
      },
    });

    await expect(getJobsSettings()).resolves.toEqual({
      radarWatchlist: ['stripe'],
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
      data: { jobs: { radarWatchlist: 'not-a-list' } },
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
