import { beforeEach, describe, expect, it, vi } from 'vitest';

const platformFetchResult = vi.hoisted(() => vi.fn());
const apiRequestOrThrow = vi.hoisted(() => vi.fn());
vi.mock('@jobs/platform/api/platformClient', () => ({ platformFetchResult, apiRequestOrThrow }));

import { fetchApplicationCounts, listSentDates } from './applicationReads';
import { getFollowUpHistory, getOpenFollowUps } from './followUpsHistoryApi';

describe('small application reads', () => {
  beforeEach(() => {
    platformFetchResult.mockReset();
    apiRequestOrThrow.mockReset().mockResolvedValue({ due: [], upcoming: [], history: [] });
  });

  it('asks for the counts without any rows', async () => {
    platformFetchResult.mockResolvedValueOnce({ ok: true, data: { counts: { total: 4 } } });
    expect(await fetchApplicationCounts()).toEqual({ total: 4 });
    expect(platformFetchResult).toHaveBeenCalledWith('/api/jobs/applications?view=counts');
    platformFetchResult.mockResolvedValueOnce({ ok: false, error: 'offline' });
    expect(await fetchApplicationCounts()).toBeNull();
  });

  it('asks for sent dates since an instant, and reports a failed read', async () => {
    platformFetchResult.mockResolvedValueOnce({
      ok: true,
      data: { sentDates: ['2026-12-01T23:30:00-05:00'] },
    });
    const since = new Date('2026-09-28T00:00:00Z');
    expect(await listSentDates(since)).toEqual(['2026-12-01T23:30:00-05:00']);
    expect(platformFetchResult).toHaveBeenCalledWith(
      '/api/jobs/applications/sent-dates?since=2026-09-28T00%3A00%3A00.000Z',
    );
    platformFetchResult.mockResolvedValueOnce({ ok: false, error: 'offline' });
    await expect(listSentDates(since)).rejects.toThrow('offline');
  });

  it('leaves the record of past follow-ups out only when asked', async () => {
    await getOpenFollowUps(10);
    await getFollowUpHistory();
    expect(apiRequestOrThrow.mock.calls.map(([path]) => path)).toEqual([
      '/api/jobs/pipeline/follow-ups/history?limit=10&history=0',
      '/api/jobs/pipeline/follow-ups/history?limit=120',
    ]);
  });
});
