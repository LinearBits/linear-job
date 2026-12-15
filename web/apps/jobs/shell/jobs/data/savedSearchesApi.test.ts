import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockPlatformFetch, mockPlatformFetchResult, realClient } = vi.hoisted(() => ({
  mockPlatformFetch: vi.fn(),
  mockPlatformFetchResult: vi.fn(),
  realClient: {} as { platformFetchResult?: (...args: never[]) => unknown },
}));
vi.mock('@jobs/platform/api/platformClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/platform/api/platformClient')>();
  realClient.platformFetchResult = actual.platformFetchResult as never;
  return {
    ...actual,
    platformFetch: mockPlatformFetch,
    platformFetchResult: mockPlatformFetchResult,
  };
});
// Writes (jobsRequest) go through the real client to the stubbed fetch unless a test mocks them.
beforeEach(() => {
  mockPlatformFetchResult.mockImplementation((...args: never[]) =>
    realClient.platformFetchResult!(...args),
  );
});
vi.mock('@linearbits/shared/api/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@linearbits/shared/api/config')>()),
  apiServerHttpBase: () => 'https://api.test',
}));

import {
  createSavedSearch,
  deleteSavedSearch,
  listSavedSearches,
  listSavedSearchSettings,
  updateSavedSearch,
} from './jobsApi';

describe('saved-search client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('listSavedSearches unwraps the savedSearches envelope', async () => {
    mockPlatformFetch.mockResolvedValue({ savedSearches: [{ id: 's1', name: 'Staff Go' }] });
    const rows = await listSavedSearches();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe('s1');
    expect(mockPlatformFetch.mock.calls[0]?.[0]).toBe('/api/jobs/saved-searches');
  });

  it('listSavedSearches degrades to [] when the endpoint is unavailable', async () => {
    mockPlatformFetch.mockResolvedValue(null);
    expect(await listSavedSearches()).toEqual([]);
  });

  it('exposes priority availability only when the account response explicitly enables it', async () => {
    const savedSearches = [{ id: 's1', priorityAlerts: true }];
    mockPlatformFetchResult.mockResolvedValueOnce({ ok: true, data: { savedSearches } });
    expect(await listSavedSearchSettings()).toEqual({
      savedSearches,
      priorityAlertsAvailable: false,
    });
    mockPlatformFetchResult.mockResolvedValueOnce({
      ok: true,
      data: { savedSearches, priorityAlertsAvailable: true },
    });
    expect(await listSavedSearchSettings()).toEqual({
      savedSearches,
      priorityAlertsAvailable: true,
    });
  });

  it('createSavedSearch posts the filter + cadence and unwraps savedSearch', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 201,
      ok: true,
      json: async () => ({ savedSearch: { id: 's2', name: 'go', cadence: 'hourly' } }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await createSavedSearch({
      name: 'go',
      filter: { q: 'go', remote: 'true' },
      cadence: 'hourly',
      channels: ['inbox', 'email'],
    });

    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.id).toBe('s2');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.test/api/jobs/saved-searches');
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body as string);
    expect(body.cadence).toBe('hourly');
    expect(body.filter.q).toBe('go');
    expect(body.channels).toContain('email');
  });

  it('createSavedSearch surfaces the plan-cap error instead of throwing', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 402,
      ok: false,
      json: async () => ({ error: 'saved search limit reached for your plan' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await createSavedSearch({ name: 'x' });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(402);
      expect(res.error).toMatch(/limit/);
    }
  });

  it('updateSavedSearch PATCHes and unwraps', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => ({ savedSearch: { id: 's1', active: false } }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await updateSavedSearch('s1', { active: false });
    expect(res.ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.test/api/jobs/saved-searches/s1');
    expect(init.method).toBe('PATCH');
  });

  it('deleteSavedSearch reports success', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ status: 200, ok: true, json: async () => ({ deleted: true }) }),
    );
    expect(await deleteSavedSearch('s1')).toBe(true);
  });
});
