import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from '@jobs/lib/types/jobTypes';

vi.mock('@jobs/platform/api/platformClient', () => ({
  platformFetchResult: vi.fn(),
}));

import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { listAllApplicationsStrict } from './jobsApi';

const mockFetch = vi.mocked(platformFetchResult);

function app(id: string): Application {
  return {
    id,
    jobId: `job-${id}`,
    status: 'applied',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Engineer',
    jobCompany: 'Acme',
    job: null,
    appliedAt: '2026-07-21T15:00:00.000Z',
    createdAt: '2026-07-20T12:00:00.000Z',
    updatedAt: '2026-07-21T15:00:00.000Z',
  };
}

function page(apps: Application[], total: number) {
  return {
    ok: true as const,
    status: 200,
    data: { applications: apps, total, limit: 100, offset: 0 },
  };
}

const ids = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => app(`a${from + i}`));

describe('listAllApplicationsStrict', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('walks every page and returns the complete list', async () => {
    mockFetch
      .mockResolvedValueOnce(page(ids(0, 100), 250))
      .mockResolvedValueOnce(page(ids(100, 100), 250))
      .mockResolvedValueOnce(page(ids(200, 50), 250));
    const res = await listAllApplicationsStrict();
    expect(res).toMatchObject({ ok: true, total: 250 });
    if (res.ok) expect(res.applications).toHaveLength(250);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('reports progress as pages arrive', async () => {
    mockFetch
      .mockResolvedValueOnce(page(ids(0, 100), 150))
      .mockResolvedValueOnce(page(ids(100, 50), 150));
    const progress: Array<[number, number]> = [];
    await listAllApplicationsStrict((loaded, total) => progress.push([loaded, total]));
    expect(progress).toEqual([
      [100, 150],
      [150, 150],
    ]);
  });

  it('fails closed when any page errors — never a partial result', async () => {
    mockFetch
      .mockResolvedValueOnce(page(ids(0, 100), 250))
      .mockResolvedValueOnce({ ok: false, status: 500, error: 'boom' });
    const res = await listAllApplicationsStrict();
    expect(res).toEqual({ ok: false, error: 'boom' });
  });

  it('fails when the server persistently stops short of its own total', async () => {
    // Both walks end with 100 collected vs total 250 — fail closed, never partial.
    mockFetch
      .mockResolvedValueOnce(page(ids(0, 100), 250))
      .mockResolvedValueOnce(page([], 250))
      .mockResolvedValueOnce(page(ids(0, 100), 250))
      .mockResolvedValueOnce(page([], 250));
    const res = await listAllApplicationsStrict();
    expect(res.ok).toBe(false);
    expect(mockFetch).toHaveBeenCalledTimes(4);
  });

  it('dedupes offset-shift duplicates and retries once on a count mismatch', async () => {
    // Walk 1: a row created mid-walk shifts offsets so one id repeats and the
    // final count (149 unique) disagrees with total (150).
    mockFetch
      .mockResolvedValueOnce(page(ids(0, 100), 150))
      .mockResolvedValueOnce(page([app('a99'), ...ids(100, 49)], 150))
      // Walk 2 (retry): clean pages.
      .mockResolvedValueOnce(page(ids(0, 100), 150))
      .mockResolvedValueOnce(page(ids(100, 50), 150));
    const res = await listAllApplicationsStrict();
    expect(res).toMatchObject({ ok: true, total: 150 });
    if (res.ok) {
      expect(res.applications).toHaveLength(150);
      const unique = new Set(res.applications.map((a) => a.id));
      expect(unique.size).toBe(150);
    }
    expect(mockFetch).toHaveBeenCalledTimes(4);
  });
});
