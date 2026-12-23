// @vitest-environment happy-dom

import { notifyManager } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobSummary, JobsPage } from '@jobs/shell/jobs/data/jobsApi';
import type { JobsFilterState } from './JobsBoard';
import { MAX_REACHABLE_PAGES, useJobsCatalog } from './useJobsCatalog';

type CatalogHookProps = {
  initialFilter: JobsFilterState;
  initialFilterPatch?: Partial<JobsFilterState> | undefined;
};

const { getJobStatsMock, listJobsMock } = vi.hoisted(() => ({
  getJobStatsMock: vi.fn(),
  listJobsMock: vi.fn(),
}));

vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  getJobStats: getJobStatsMock,
  listJobs: listJobsMock,
}));

const EMPTY_FILTER: JobsFilterState = {
  query: '',
  roles: [],
  country: '',
  company: '',
  remoteOnly: false,
  source: '',
  location: '',
  department: '',
  workMode: '',
  employmentType: '',
  seniority: '',
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: '',
  sponsorship: '',
  benefits: [],
  industry: '',
  companySize: '',
  applicationChannel: '',
  postedWithinDays: 'any',
  skills: [],
  excludedCompanies: [],
  excludedSkills: [],
  freshness: 'any',
  ghostRisk: 'any',
  matchFloor: 'any',
  sort: 'fresh',
  nearLat: null,
  nearLng: null,
  radiusMi: 50,
};

function job(id: string): JobSummary {
  return {
    id,
    source: 'test',
    department: 'Engineering',
  } as JobSummary;
}

function page(jobs: JobSummary[], total = jobs.length, offset = 0): JobsPage {
  return {
    jobs,
    total,
    limit: 30,
    offset,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function renderCatalog(enabled = true) {
  return renderHook(() =>
    useJobsCatalog({
      enabled,
      country: 'United States',
      initialFilter: EMPTY_FILTER,
      matchedResumeId: null,
      matchSelectionResolved: true,
    }),
  );
}

type SelectionProps = { matchedResumeId: string | null; matchSelectionResolved: boolean };

function renderWithSelection(initialProps: SelectionProps) {
  return renderHook(
    ({ matchedResumeId, matchSelectionResolved }: SelectionProps) =>
      useJobsCatalog({
        enabled: true,
        country: 'United States',
        initialFilter: EMPTY_FILTER,
        matchedResumeId,
        matchSelectionResolved,
      }),
    { initialProps },
  );
}

async function advance(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
    await Promise.resolve();
  });
}

async function settle<T>(request: ReturnType<typeof deferred<T>>, value: T) {
  await act(async () => {
    request.resolve(value);
    await request.promise;
    await Promise.resolve();
  });
}

describe('useJobsCatalog', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    notifyManager.setScheduler((cb) => cb());
    listJobsMock.mockReset();
    getJobStatsMock.mockReset();
    getJobStatsMock.mockResolvedValue(null);
  });

  afterEach(() => {
    notifyManager.setScheduler((cb) => setTimeout(cb, 0));
    vi.useRealTimers();
  });

  it('keeps the most recently hidden companies when they pass the server cap', async () => {
    listJobsMock.mockResolvedValue(page([]));
    const hidden = Array.from({ length: 60 }, (_, index) => `company-${index}`);
    renderHook(() =>
      useJobsCatalog({
        enabled: true,
        country: 'United States',
        initialFilter: { ...EMPTY_FILTER, excludedCompanies: ['explicit'] },
        matchedResumeId: null,
        matchSelectionResolved: true,
        hiddenCompanies: hidden,
      }),
    );
    await advance(0);
    const sent = listJobsMock.mock.calls[0]?.[0]?.excludedCompanies as string[];
    expect(sent).toHaveLength(50);
    expect(sent[0]).toBe('explicit');
    // The newest hide (the end of the list) is always sent; the oldest drop first.
    expect(sent).toContain('company-59');
    expect(sent).not.toContain('company-0');
  });

  it('ignores a stale response after a newer request wins', async () => {
    const first = deferred<JobsPage>();
    const second = deferred<JobsPage>();
    listJobsMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = renderCatalog();

    await advance(0);
    const firstSignal = listJobsMock.mock.calls[0]?.[1]?.signal as AbortSignal;

    act(() => {
      result.current.updateFilter({ ...result.current.filter, sort: 'salary' });
    });
    await advance(0);
    expect(firstSignal.aborted).toBe(true);

    await settle(second, page([job('newer')]));
    expect(result.current.jobs.map(({ id }) => id)).toEqual(['newer']);

    await settle(first, page([job('stale')]));
    expect(result.current.jobs.map(({ id }) => id)).toEqual(['newer']);
  });

  it('aborts the active request and debounces rapidly changing text filters', async () => {
    const active = deferred<JobsPage>();
    listJobsMock.mockReturnValueOnce(active.promise).mockResolvedValue(page([job('filtered')]));
    const { result } = renderCatalog();

    await advance(0);
    const activeSignal = listJobsMock.mock.calls[0]?.[1]?.signal as AbortSignal;

    act(() => {
      result.current.updateFilter({ ...result.current.filter, query: 'data' });
    });
    expect(activeSignal.aborted).toBe(true);
    await advance(200);

    act(() => {
      result.current.updateFilter({ ...result.current.filter, query: 'data engineer' });
    });
    await advance(449);
    expect(listJobsMock).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(listJobsMock).toHaveBeenCalledTimes(2);
    expect(listJobsMock.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({ q: 'data engineer', offset: 0 }),
    );
  });

  it('ranks a typed name search by relevance and returns to Freshest when it is cleared', async () => {
    listJobsMock.mockResolvedValue(page([job('first')]));
    const { result } = renderCatalog();
    await advance(0);

    act(() => {
      result.current.updateFilter({ ...result.current.filter, query: 'stripe' });
    });
    expect(result.current.filter.sort).toBe('relevance');
    await advance(450);
    expect(listJobsMock.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ q: 'stripe', sort: 'relevance' }),
    );

    act(() => {
      result.current.updateFilter({ ...result.current.filter, sort: 'salary' });
    });
    act(() => {
      result.current.updateFilter({ ...result.current.filter, query: '' });
    });
    expect(result.current.filter.sort).toBe('salary');
  });

  it('marks the results as updating while a typed query waits out its debounce', async () => {
    listJobsMock.mockResolvedValue(page([job('first')]));
    const { result } = renderCatalog();
    await advance(0);
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.loading).toBe(false);

    act(() => {
      result.current.updateFilter({ ...result.current.filter, query: 'rust' });
    });
    expect(result.current.loading).toBe(true);
    expect(listJobsMock).toHaveBeenCalledTimes(1);

    await advance(450);
    await act(async () => {
      await Promise.resolve();
    });
    expect(listJobsMock).toHaveBeenCalledTimes(2);
    expect(result.current.loading).toBe(false);
  });

  it('clamps an invalid page and refetches the last valid page', async () => {
    listJobsMock.mockImplementation((request: { offset?: number }) => {
      if (request.offset === 90) return Promise.resolve(page([], 31, 90));
      if (request.offset === 30) return Promise.resolve(page([job('last-page')], 31, 30));
      return Promise.resolve(page([job('first-page')], 100, 0));
    });
    const { result } = renderCatalog();

    await advance(0);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    act(() => result.current.changePage(4));
    await advance(0);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    await advance(0);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(listJobsMock.mock.calls.map(([request]) => request.offset)).toEqual([0, 90, 30]);
    expect(result.current.page).toBe(2);
    expect(result.current.totalPages).toBe(2);
    expect(result.current.jobs.map(({ id }) => id)).toEqual(['last-page']);
  });

  it('stops the page count where the server stops paging', async () => {
    listJobsMock.mockResolvedValue(page([job('first-page')], 25_301, 0));
    const { result } = renderCatalog();

    await advance(0);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.total).toBe(25_301);
    // 334 pages of 30 reach offset 9,990; deeper pages would come back empty.
    expect(result.current.totalPages).toBe(MAX_REACHABLE_PAGES);
    expect(MAX_REACHABLE_PAGES).toBe(334);
  });

  it('clears results from the previous filter when the new filter fails', async () => {
    listJobsMock
      .mockResolvedValueOnce({
        ...page([job('visible')], 1),
        facets: { industries: ['Software'], counts: { industries: { Software: 1 } } },
      })
      .mockResolvedValueOnce({ ...page([], 0), error: 'Catalog unavailable' });
    const { result } = renderCatalog();

    await advance(0);
    await act(async () => {
      await Promise.resolve();
    });
    act(() => result.current.updateFilter({ ...result.current.filter, query: 'rust' }));
    expect(result.current.facets.industries).toEqual(['Software']);
    expect(result.current.facets.counts).toEqual({});
    await advance(450);
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.jobs).toEqual([]);
    expect(result.current.total).toBe(0);
    expect(result.current.error).toBe('Catalog unavailable');
  });

  it('keeps a linked page when it fails before any page has loaded', async () => {
    const onPageSnap = vi.fn();
    listJobsMock
      .mockRejectedValueOnce(new Error('Network down'))
      .mockImplementation((request: { offset?: number }) =>
        Promise.resolve(page([job(`page-at-${request.offset}`)], 200, request.offset)),
      );
    const { result } = renderHook(() =>
      useJobsCatalog({
        enabled: true,
        country: 'United States',
        initialFilter: EMPTY_FILTER,
        initialPage: 5,
        onPageSnap,
        matchedResumeId: null,
        matchSelectionResolved: true,
      }),
    );

    await advance(0);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    // Nothing loaded yet: no page 1 to fall back to, and the URL is left alone.
    expect(result.current.error).toBe('Network down');
    expect(result.current.page).toBe(5);
    expect(onPageSnap).not.toHaveBeenCalled();

    act(() => result.current.retry());
    await advance(0);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(listJobsMock.mock.calls.map(([request]) => request.offset)).toEqual([120, 120]);
    expect(result.current.jobs.map(({ id }) => id)).toEqual(['page-at-120']);
    expect(result.current.error).toBeNull();
  });

  it('starts a changed filter on page 1 even when its first request fails', async () => {
    listJobsMock.mockImplementation((request: { offset?: number; sort?: string }) => {
      if (request.sort === 'salary') return Promise.reject(new Error('Network down'));
      return Promise.resolve(page([job(`fresh-${request.offset}`)], 100, request.offset));
    });
    const { result } = renderCatalog();

    await advance(0);
    await act(async () => {
      await Promise.resolve();
    });
    act(() => result.current.changePage(3));
    await advance(0);
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.page).toBe(3);

    act(() => result.current.updateFilter({ ...result.current.filter, sort: 'salary' }));
    await advance(0);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    await advance(0);

    // The old filter's page 3 must not be re-requested for the new filter.
    expect(listJobsMock.mock.calls.map(([request]) => [request.sort, request.offset])).toEqual([
      ['fresh', 0],
      ['fresh', 60],
      ['salary', 0],
    ]);
    expect(result.current.page).toBe(1);
    expect(result.current.error).toBe('Network down');
  });

  it('keeps the error on screen after going back to the last good page', async () => {
    listJobsMock
      .mockResolvedValueOnce(page([job('one')], 100))
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValue(page([job('one')], 100));
    const { result, rerender } = renderCatalog();
    await advance(0);
    await advance(0);
    act(() => result.current.changePage(2));
    await advance(0);
    await advance(0);
    expect(result.current.error).toBe('Network down');

    rerender();
    await advance(0);
    await advance(0);
    expect(result.current.page).toBe(1);
    expect(result.current.error).toBe('Network down');
    expect(listJobsMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the explicit URL order and page on Back even if the new search fails', async () => {
    listJobsMock
      .mockResolvedValueOnce(page([job('old')]))
      .mockRejectedValueOnce(new Error('offline'));
    const { result } = renderCatalog();
    await advance(0);
    act(() => {
      result.current.updateFilter(
        { ...EMPTY_FILTER, query: 'Stripe', sort: 'fresh' },
        { fromUrl: true },
      );
      result.current.changePage(4);
    });
    await advance(450);
    expect(result.current.filter.sort).toBe('fresh');
    expect(result.current.page).toBe(4);
    expect(result.current.error).toBe('offline');
    expect(result.current.jobs).toEqual([]);
  });

  it('does not fetch the same listing again for an equivalent filter', async () => {
    listJobsMock.mockResolvedValue(page([job('one')]));
    const { result } = renderCatalog();
    await advance(0);
    act(() => result.current.updateFilter({ ...EMPTY_FILTER, roles: [] }));
    await advance(500);
    expect(listJobsMock).toHaveBeenCalledTimes(1);
  });

  it('does not attach an old listing or coverage to a different résumé', async () => {
    listJobsMock
      .mockResolvedValueOnce({
        ...page([{ ...job('same'), matchScore: 90 }]),
        matchCoverage: { resumeId: 'one', scored: 1, total: 2 },
      })
      .mockResolvedValueOnce(page([{ ...job('same'), matchScore: 40 }]));
    const { result, rerender } = renderWithSelection({
      matchedResumeId: 'one',
      matchSelectionResolved: true,
    });
    await advance(0);
    expect(result.current.jobs[0]?.matchScore).toBe(90);
    rerender({ matchedResumeId: 'two', matchSelectionResolved: true });
    expect(result.current.jobs).toEqual([]);
    expect(result.current.matchCoverage).toBeNull();
    await advance(0);
    expect(result.current.jobs[0]?.matchScore).toBe(40);
  });

  it('holds the first listing until résumé selection settles, then asks once with it', async () => {
    listJobsMock.mockResolvedValue(page([job('scored')]));
    const { rerender } = renderWithSelection({
      matchedResumeId: null,
      matchSelectionResolved: false,
    });

    await advance(500);
    expect(listJobsMock).not.toHaveBeenCalled();

    rerender({ matchedResumeId: 'resume-1', matchSelectionResolved: true });
    await advance(0);
    expect(listJobsMock).toHaveBeenCalledTimes(1);
    expect(listJobsMock.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ resumeId: 'resume-1' }),
    );

    // A later reload of the résumé list does not hold or repeat the listing.
    rerender({ matchedResumeId: 'resume-1', matchSelectionResolved: false });
    await advance(2_000);
    expect(listJobsMock).toHaveBeenCalledTimes(1);
  });

  it('lists without a résumé when its selection is slow to settle', async () => {
    listJobsMock.mockResolvedValue(page([job('unscored')]));
    renderWithSelection({ matchedResumeId: null, matchSelectionResolved: false });

    await advance(1_499);
    expect(listJobsMock).not.toHaveBeenCalled();
    await advance(1);
    await advance(0);
    expect(listJobsMock).toHaveBeenCalledTimes(1);
  });

  it('does not fetch the catalog or stats while disabled', async () => {
    renderCatalog(false);
    await advance(1_000);

    expect(listJobsMock).not.toHaveBeenCalled();
    expect(getJobStatsMock).not.toHaveBeenCalled();
  });

  it('replaces stale constraints when a saved-search filter arrives', () => {
    const staleFilter = {
      ...EMPTY_FILTER,
      remoteOnly: true,
      source: 'greenhouse',
    };
    const savedFilter = {
      ...EMPTY_FILTER,
      query: 'rust',
    };
    const { result, rerender } = renderHook(
      ({ initialFilter, initialFilterPatch }: CatalogHookProps) =>
        useJobsCatalog({
          enabled: false,
          country: 'United States',
          initialFilter,
          initialFilterPatch,
          matchedResumeId: null,
          matchSelectionResolved: false,
        }),
      { initialProps: { initialFilter: staleFilter } as CatalogHookProps },
    );

    rerender({
      initialFilter: savedFilter,
      initialFilterPatch: { query: 'rust' },
    });

    expect(result.current.filter).toMatchObject({
      query: 'rust',
      remoteOnly: false,
      source: '',
    });
  });

  it('resets saved constraints when the saved-search filter becomes empty', () => {
    const savedFilter = {
      ...EMPTY_FILTER,
      query: 'rust',
      remoteOnly: true,
    };
    const { result, rerender } = renderHook(
      ({ initialFilter, initialFilterPatch }: CatalogHookProps) =>
        useJobsCatalog({
          enabled: false,
          country: 'United States',
          initialFilter,
          initialFilterPatch,
          matchedResumeId: null,
          matchSelectionResolved: false,
        }),
      {
        initialProps: {
          initialFilter: savedFilter,
          initialFilterPatch: { query: 'rust', remoteOnly: true },
        } as CatalogHookProps,
      },
    );

    rerender({
      initialFilter: EMPTY_FILTER,
      initialFilterPatch: {},
    });

    expect(result.current.filter).toEqual(EMPTY_FILTER);
  });
});
