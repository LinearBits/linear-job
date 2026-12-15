import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobBookmarkItem } from '@jobs/shell/jobs/data/featuresApi';

const api = vi.hoisted(() => ({
  listJobBookmarksPage: vi.fn(),
  listCompanyWatches: vi.fn(),
  listJobMutes: vi.fn(),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', () => api);

import { resetJobsAccountScopeForTests, setJobsAccountScope } from '@jobs/store/jobsAccountScope';
import {
  ensureSavedJobState,
  findBookmark,
  findMute,
  forgetBookmark,
  readSavedJobState as snap,
  rememberBookmark,
  resetSavedJobStateForTests,
  setCompanyWatched,
} from './savedJobState';

function bm(jobId: string, extra: Partial<JobBookmarkItem> = {}): JobBookmarkItem {
  return {
    id: `b-${jobId}`,
    jobId,
    collection: 'Shortlist',
    note: '',
    priority: 3,
    createdAt: '',
    updatedAt: '',
    ...extra,
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  resetJobsAccountScopeForTests();
  resetSavedJobStateForTests();
  api.listJobBookmarksPage.mockReset().mockResolvedValue([bm('j1')]);
  api.listCompanyWatches.mockReset().mockResolvedValue([
    { companyId: 'c1', active: true },
    { companyId: 'c2', active: false },
  ]);
  api.listJobMutes
    .mockReset()
    .mockResolvedValue([{ id: 'm1', kind: 'company', targetId: 'c9', createdAt: '' }]);
});
afterEach(() => resetJobsAccountScopeForTests());

describe('savedJobState', () => {
  it('loads each list once per account and answers lookups from the cache', async () => {
    ensureSavedJobState();
    ensureSavedJobState();
    await flush();
    ensureSavedJobState();
    expect(api.listJobBookmarksPage).toHaveBeenCalledTimes(1);
    expect(api.listCompanyWatches).toHaveBeenCalledTimes(1);
    expect(api.listJobMutes).toHaveBeenCalledTimes(1);

    const s = snap();
    expect(findBookmark(s, { id: 'j1' })).not.toBeNull();
    expect(findBookmark(s, { id: 'dup', canonicalJobId: 'j1' })).not.toBeNull();
    expect(findBookmark(s, { id: 'j2' })).toBeNull();
    expect(s.watchedCompanyIds?.has('c1')).toBe(true);
    expect(s.watchedCompanyIds?.has('c2')).toBe(false);
    expect(findMute(s, { id: 'j5', companyId: 'c9' })?.id).toBe('m1');
  });

  it('pages through long shortlists and retries a failed first read', async () => {
    api.listJobBookmarksPage
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(Array.from({ length: 200 }, (_, i) => bm(`p${i}`)))
      .mockResolvedValueOnce([bm('last')]);
    ensureSavedJobState();
    await flush();
    expect(snap().bookmarks).toBeNull();

    ensureSavedJobState();
    await flush();
    expect(api.listJobBookmarksPage).toHaveBeenLastCalledWith(200, 200);
    expect(snap().bookmarks).toHaveLength(201);
  });

  it('patches the cache on toggles, filling listing fields the upsert omits', async () => {
    ensureSavedJobState();
    await flush();
    rememberBookmark(bm('j2'), {
      id: 'j2',
      title: 'Staff Engineer',
      companyName: 'Acme',
      location: 'Berlin',
      remote: false,
    });
    expect(snap().bookmarks?.[0]).toMatchObject({ jobId: 'j2', title: 'Staff Engineer' });
    forgetBookmark({ id: 'j1' });
    expect(snap().bookmarks?.map((b) => b.jobId)).toEqual(['j2']);
    setCompanyWatched('c3', true);
    expect(snap().watchedCompanyIds?.has('c3')).toBe(true);
    expect(api.listJobBookmarksPage).toHaveBeenCalledTimes(1);
  });

  it('refetches when a toggle lands before the first read answers', async () => {
    let resolveFirst!: (rows: JobBookmarkItem[]) => void;
    api.listJobBookmarksPage
      .mockReturnValueOnce(new Promise((r) => (resolveFirst = r)))
      .mockResolvedValueOnce([bm('j1'), bm('j2')]);
    ensureSavedJobState();
    rememberBookmark(bm('j2'), {
      id: 'j2',
      title: 'T',
      companyName: 'A',
      location: '',
      remote: true,
    });
    await flush();
    resolveFirst([bm('j1')]);
    await flush();
    expect(snap().bookmarks?.map((b) => b.jobId)).toEqual(['j1', 'j2']);
  });

  it('starts over for another account', async () => {
    ensureSavedJobState();
    await flush();
    setJobsAccountScope({
      configured: true,
      loading: false,
      userId: 'u2',
      isAnonymous: false,
      impersonating: false,
    });
    expect(snap().bookmarks).toBeNull();
    api.listJobBookmarksPage.mockResolvedValue([]);
    ensureSavedJobState();
    await flush();
    expect(snap().bookmarks).toEqual([]);
    expect(api.listJobBookmarksPage).toHaveBeenCalledTimes(2);
  });
});
