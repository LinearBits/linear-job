// @vitest-environment happy-dom

import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApplicationsPage } from '@jobs/shell/jobs/data/jobsApi';
import { usePipelineApplications } from './usePipelineApplications';
import { NOT_SAVED_CHANGED_ELSEWHERE } from './applicationConflict';

const {
  fetchResult,
  createApplicationMock,
  fetchJobMock,
  updateApplicationMock,
  deleteApplicationMock,
} = vi.hoisted(() => ({
  fetchResult: vi.fn(),
  createApplicationMock: vi.fn(),
  fetchJobMock: vi.fn(),
  updateApplicationMock: vi.fn(),
  deleteApplicationMock: vi.fn(),
}));

vi.mock('@jobs/platform/api/platformClient', () => ({ platformFetchResult: fetchResult }));
vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>()),
  createApplication: createApplicationMock,
  fetchJob: fetchJobMock,
  updateApplication: updateApplicationMock,
  deleteApplicationResult: deleteApplicationMock,
}));
vi.mock('@jobs/hooks/useGuestMigrationRefresh', () => ({
  useGuestMigrationRefresh: () => undefined,
}));

const page = (ids: string[], total: number, offset = 0): { ok: true; data: ApplicationsPage } => ({
  ok: true,
  data: {
    applications: ids.map((id) => ({ id, status: 'saved' })) as ApplicationsPage['applications'],
    total,
    limit: 100,
    offset,
  },
});

describe('usePipelineApplications', () => {
  beforeEach(() => {
    fetchResult.mockReset();
    createApplicationMock.mockReset();
    updateApplicationMock.mockReset();
    deleteApplicationMock.mockReset();
  });

  it.each(['conflict', 'network failure'])(
    'restores a rejected deletion and reports %s',
    async (failure) => {
      const message = 'Stop active AI Apply runs and resolve pending email delivery first.';
      fetchResult.mockResolvedValue(page(['retained'], 1));
      if (failure === 'conflict')
        deleteApplicationMock.mockResolvedValue({ ok: false, status: 409, error: message });
      else deleteApplicationMock.mockRejectedValue(new Error('offline'));
      const { result } = renderHook(() => usePipelineApplications(true));
      await waitFor(() => expect(result.current.loading).toBe(false));
      await act(async () => {
        expect(await result.current.remove('retained')).toEqual({
          ok: false,
          error: failure === 'conflict' ? message : 'Could not remove this application. Try again.',
        });
      });
      expect(result.current.applications.map((row) => row.id)).toEqual(['retained']);
      expect(result.current.total).toBe(1);
      expect(result.current.loading).toBe(false);
    },
  );

  it('serializes changes to the same application so a late notes save and stage move both survive', async () => {
    const before = { id: 'a', status: 'saved', notes: 'Original' };
    fetchResult.mockResolvedValue({
      ok: true,
      data: { ...page([], 1).data, applications: [before] },
    });
    let releaseNotes!: () => void;
    let stored = before;
    updateApplicationMock.mockImplementation(async (_id, patch) => {
      if (patch.notes)
        await new Promise<void>((resolve) => {
          releaseNotes = resolve;
        });
      stored = { ...stored, ...patch };
      return { ok: true, data: stored };
    });
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    let note!: Promise<unknown>;
    let move!: Promise<unknown>;
    act(() => {
      note = result.current.patch('a', { notes: 'Saved note' });
    });
    await waitFor(() => expect(updateApplicationMock).toHaveBeenCalledTimes(1));
    act(() => {
      move = result.current.move('a', 'interviewing');
    });
    expect(updateApplicationMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      releaseNotes();
      await Promise.all([note, move]);
    });
    expect(result.current.applications[0]).toMatchObject({
      notes: 'Saved note',
      status: 'interviewing',
    });
  });

  it('saves over the version it was made on, and asks when that version is gone', async () => {
    const server = {
      id: 'a',
      status: 'applied',
      notes: 'Original',
      updatedAt: '2026-12-14T09:00:00.123456Z',
    };
    fetchResult.mockResolvedValue({
      ok: true,
      data: { ...page([], 1).data, applications: [server] },
    });
    const theirs = { ...server, notes: 'From the Companion', updatedAt: '2026-12-14T09:01:00Z' };
    updateApplicationMock
      .mockResolvedValueOnce({ ok: false, status: 409, error: 'conflict', conflict: theirs })
      .mockImplementationOnce(async (_id, patch) => ({
        ok: true,
        data: { ...theirs, ...patch, updatedAt: '2026-12-14T09:02:00Z' },
      }));
    const resolveConflict = vi.fn().mockResolvedValue('mine');
    const { result } = renderHook(() => usePipelineApplications(true, resolveConflict));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      expect(await result.current.patch('a', { notes: 'From the web' })).toMatchObject({
        ok: true,
        application: { notes: 'From the web' },
      });
    });
    expect(updateApplicationMock.mock.calls).toEqual([
      ['a', { notes: 'From the web', expectedUpdatedAt: '2026-12-14T09:00:00.123456Z' }],
      ['a', { notes: 'From the web', expectedUpdatedAt: '2026-12-14T09:01:00Z' }],
    ]);
    expect(resolveConflict).toHaveBeenCalledWith(
      expect.objectContaining({ mine: { notes: 'From the web' }, theirs, fields: ['notes'] }),
    );
    expect(result.current.applications[0]).toMatchObject({ notes: 'From the web' });

    updateApplicationMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      error: 'conflict',
      conflict: { ...theirs, notes: 'Newer elsewhere', updatedAt: '2026-12-14T09:03:00Z' },
    });
    resolveConflict.mockResolvedValueOnce('theirs');
    await act(async () => {
      expect(await result.current.patch('a', { notes: 'Again' })).toMatchObject({
        ok: true,
        resolution: 'theirs',
      });
    });
    expect(result.current.applications[0]).toMatchObject({ notes: 'Newer elsewhere' });
  });

  it('saves over the row an edit started from, so notes saved elsewhere meanwhile are not overwritten', async () => {
    let server = { id: 'a', status: 'saved', notes: '', updatedAt: '2026-12-14T09:00:00.1Z' };
    fetchResult.mockImplementation(async () => ({
      ok: true,
      data: { ...page([], 1).data, applications: [server] },
    }));
    updateApplicationMock.mockImplementation(
      async (_id: string, { expectedUpdatedAt, ...change }: Record<string, unknown>) => {
        if (expectedUpdatedAt !== server.updatedAt) {
          return { ok: false, status: 409, error: 'conflict', conflict: server };
        }
        server = { ...server, ...change, updatedAt: '2026-12-14T09:05:00Z' };
        return { ok: true, data: server };
      },
    );
    const resolveConflict = vi.fn().mockResolvedValue('cancel');
    const { result } = renderHook(() => usePipelineApplications(true, resolveConflict));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const editStartedOn = result.current.applications[0]!;

    // The Companion saves notes, and a reload brings them in while the edit is open.
    server = { ...server, notes: 'From the Companion', updatedAt: '2026-12-14T09:01:00Z' };
    act(() => result.current.reload());
    await waitFor(() =>
      expect(result.current.applications[0]).toMatchObject({ notes: 'From the Companion' }),
    );

    await act(async () => {
      expect(await result.current.patch('a', { notes: 'Typed earlier' }, editStartedOn)).toEqual({
        ok: false,
        error: NOT_SAVED_CHANGED_ELSEWHERE,
      });
    });
    expect(resolveConflict).toHaveBeenCalledWith(
      expect.objectContaining({ fields: ['notes'], theirs: server }),
    );
    expect(server.notes).toBe('From the Companion');
    expect(result.current.applications[0]).toMatchObject({ notes: 'From the Companion' });
  });

  it('does not reinsert a removed application when its earlier PATCH returns', async () => {
    fetchResult.mockResolvedValue(page(['a'], 1));
    let releaseMove!: (response: unknown) => void;
    updateApplicationMock.mockReturnValueOnce(
      new Promise((resolve) => {
        releaseMove = resolve;
      }),
    );
    deleteApplicationMock.mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    let move!: Promise<unknown>;
    let remove!: Promise<unknown>;
    act(() => {
      move = result.current.move('a', 'interviewing');
    });
    await waitFor(() => expect(updateApplicationMock).toHaveBeenCalledOnce());
    act(() => {
      remove = result.current.remove('a');
    });
    await act(async () => Promise.resolve());
    await act(async () => {
      releaseMove({ ok: true, data: { id: 'a', status: 'interviewing' } });
      await Promise.all([move, remove]);
    });
    expect(result.current.applications).toEqual([]);
    expect(result.current.total).toBe(0);
  });

  it('rolls back a rejected PATCH and can refresh once the connection comes back', async () => {
    fetchResult.mockResolvedValueOnce(page(['a'], 1)).mockResolvedValueOnce(page(['fresh'], 1));
    updateApplicationMock.mockRejectedValueOnce(new Error('connection lost'));
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      expect(await result.current.move('a', 'interviewing')).toMatchObject({ ok: false });
    });
    expect(result.current.applications[0]?.status).toBe('saved');
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.applications.map((row) => row.id)).toEqual(['fresh']);
  });

  it('attaches the selected résumé to a catalog role using the saved row version', async () => {
    const row = { id: 'a', status: 'saved', updatedAt: '2026-12-15T10:00:00Z' };
    fetchResult.mockResolvedValue(page([], 0));
    createApplicationMock.mockResolvedValue({ ok: true, data: row, created: true });
    updateApplicationMock.mockResolvedValue({ ok: true, data: { ...row, resumeId: 'chosen' } });
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      expect(await result.current.addJob('job', { resumeId: 'chosen' })).toMatchObject({
        ok: true,
      });
    });
    expect(updateApplicationMock).toHaveBeenCalledWith('a', {
      resumeId: 'chosen',
      expectedUpdatedAt: row.updatedAt,
    });
    expect(result.current.applications[0]?.resumeId).toBe('chosen');
  });

  it('reports a partial save when the selected résumé could not be attached', async () => {
    fetchResult.mockResolvedValue(page([], 0));
    createApplicationMock.mockResolvedValue({
      ok: true,
      data: { id: 'a', status: 'saved' },
      created: true,
    });
    updateApplicationMock.mockResolvedValue({ ok: false, status: 400, error: 'Résumé missing.' });
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      expect(await result.current.addJob('job', { resumeId: 'gone' })).toMatchObject({
        ok: false,
        error: expect.stringContaining('Résumé missing.'),
      });
    });
    expect(result.current.applications).toEqual([{ id: 'a', status: 'saved' }]);
  });

  it('ignores a pre-create snapshot that returns after Quick Add', async () => {
    let finish!: (value: ReturnType<typeof page>) => void;
    fetchResult
      .mockResolvedValueOnce(page([], 0))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce(page(['added'], 1));
    createApplicationMock.mockResolvedValueOnce({
      ok: true,
      data: { id: 'added', status: 'saved' },
      created: true,
    });
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.reload());
    await act(async () => result.current.addJob('job'));
    await act(async () => finish(page([], 0)));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.applications.map((app) => app.id)).toEqual(['added']);
    expect(result.current.total).toBe(1);
  });

  it('never restores a deleted linked row when an older page returns', async () => {
    let finish!: (value: ReturnType<typeof page>) => void;
    fetchResult.mockResolvedValueOnce(page(['first'], 3)).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const linked = page(['linked'], 3).data.applications[0];
    deleteApplicationMock.mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() => usePipelineApplications(true, undefined, linked));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.loadMore());
    await act(async () => result.current.remove('linked'));
    await act(async () => finish(page(['linked', 'other'], 3, 1)));
    expect(result.current.applications.map((app) => app.id)).toEqual(['first', 'other']);
    expect(result.current.total).toBe(2);
    expect(result.current.hasMore).toBe(false);
  });

  it('keeps totals stable when an older saved job is added again', async () => {
    fetchResult
      .mockResolvedValueOnce(page(['newest'], 101))
      .mockResolvedValueOnce(page(['older'], 101));
    createApplicationMock.mockResolvedValueOnce({
      ok: true,
      data: { id: 'older', status: 'saved' },
      created: false,
    });
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => result.current.addJob('job-older'));
    expect(result.current.applications.map((row) => row.id)).toEqual(['older', 'newest']);
    expect(result.current.total).toBe(101);
    expect(fetchResult).toHaveBeenLastCalledWith('/api/jobs/applications?view=counts');
  });

  it('reconciles stage totals when an existing card changes status', async () => {
    const before = {
      total: 1,
      saved: 1,
      applied: 0,
      interviewing: 0,
      offer: 0,
      rejected: 0,
      withdrawn: 0,
      appliedLast7: 0,
      appliedLast30: 0,
    };
    fetchResult
      .mockResolvedValueOnce({
        ...page(['older'], 1),
        data: { ...page(['older'], 1).data, counts: before },
      })
      .mockResolvedValueOnce({
        ...page(['older'], 1),
        data: { ...page(['older'], 1).data, counts: { ...before, saved: 0, applied: 1 } },
      });
    createApplicationMock.mockResolvedValueOnce({
      ok: true,
      data: { id: 'older', status: 'applied' },
      created: false,
    });
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => result.current.addJob('job-older'));
    await waitFor(() => expect(result.current.counts?.applied).toBe(1));
    expect(result.current.counts?.saved).toBe(0);
    expect(result.current.total).toBe(1);
  });

  it('keeps the newer stage totals when an upsert count request comes back out of order', async () => {
    const counts = {
      total: 1,
      saved: 1,
      applied: 0,
      interviewing: 0,
      offer: 0,
      rejected: 0,
      withdrawn: 0,
      appliedLast7: 0,
      appliedLast30: 0,
    };
    const before = { ...page(['a'], 1), data: { ...page(['a'], 1).data, counts } };
    let finishCount!: (value: typeof before) => void;
    fetchResult.mockResolvedValueOnce(before).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishCount = resolve;
        }),
    );
    createApplicationMock.mockResolvedValueOnce({
      ok: true,
      created: false,
      data: { id: 'a', status: 'saved' },
    });
    updateApplicationMock.mockResolvedValueOnce({
      ok: true,
      data: { id: 'a', status: 'interviewing' },
    });
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.addJob('already-saved');
    });
    await act(async () => {
      await result.current.move('a', 'interviewing');
    });
    await act(async () => finishCount(before));

    expect(result.current.counts).toMatchObject({ saved: 0, interviewing: 1 });
  });

  it('looks tracked stages up once per hundred jobs, not once per row', async () => {
    fetchResult.mockResolvedValueOnce(page(['newest'], 1));
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    fetchResult.mockReset();
    fetchResult.mockImplementation(async (url: string) => ({
      ok: true,
      data: {
        applications: decodeURIComponent(url).includes('job-0,')
          ? [{ id: 'a0', jobId: 'job-0', status: 'offer' }]
          : [],
        total: 0,
        limit: 100,
        offset: 0,
      },
    }));
    const ids = Array.from({ length: 150 }, (_, index) => `job-${index}`);
    const map = await result.current.trackedStatuses(ids);
    expect(fetchResult).toHaveBeenCalledTimes(2);
    expect(map?.get('job-0')).toBe('offer');
    expect(map?.has('job-1')).toBe(false);

    fetchResult.mockResolvedValueOnce({ ok: false, error: 'down' });
    expect(await result.current.trackedStatuses(['job-0'])).toBeNull();
  });

  it('never sends an imported stage that would move a tracked job back', async () => {
    fetchResult.mockResolvedValueOnce({
      ok: true,
      data: {
        applications: [{ id: 'stale', jobId: 'job-stale', status: 'interviewing' }],
        total: 1,
        limit: 100,
        offset: 0,
      },
    });
    createApplicationMock.mockResolvedValue({
      ok: true,
      data: { id: 'x', jobId: 'job-x', status: 'applied' },
      created: true,
    });
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const calls = fetchResult.mock.calls.length;
    const applied = { status: 'applied' as const, appliedAt: '2026-10-01T12:00:00.000Z' };

    // The server says Offer: the stage is not sent.
    await act(async () => result.current.addJob('job-offer', { ...applied, tracked: 'offer' }));
    expect(createApplicationMock).toHaveBeenLastCalledWith('job-offer', undefined, undefined);

    // The server says untracked: a stale board row does not overrule it.
    await act(async () => result.current.addJob('job-stale', { ...applied, tracked: null }));
    expect(createApplicationMock).toHaveBeenLastCalledWith(
      'job-stale',
      'applied',
      '2026-10-01T12:00:00.000Z',
    );

    // The lookup failed: the board row is the fallback.
    createApplicationMock.mockClear();
    await act(async () => result.current.addJob('job-stale', applied));
    expect(createApplicationMock).toHaveBeenLastCalledWith('job-stale', undefined, undefined);

    // Saved is what a new row starts as: it is never sent.
    await act(async () => result.current.addJob('job-new', { status: 'saved' }));
    expect(createApplicationMock).toHaveBeenLastCalledWith('job-new', undefined, undefined);
    // No per-row reads.
    expect(fetchResult.mock.calls.length).toBe(calls);
  });

  it('keeps an imported stage and applied date for a guest', async () => {
    localStorage.clear();
    fetchJobMock.mockResolvedValue({ ok: true, job: { title: 'Engineer', companyName: 'Acme' } });
    const { result } = renderHook(() => usePipelineApplications(false));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () =>
      result.current.addJob('job-guest', {
        status: 'applied',
        appliedAt: '2026-10-01T12:00:00.000Z',
      }),
    );
    await act(async () =>
      result.current.addUrl({
        url: 'https://acme.example/jobs/9',
        title: 'Platform',
        company: 'Acme',
        status: 'applied',
        appliedAt: '2026-10-02T12:00:00.000Z',
      }),
    );
    expect(
      result.current.applications.map((row) => [row.jobTitle, row.status, row.appliedAt]),
    ).toEqual([
      ['Platform', 'applied', '2026-10-02T12:00:00.000Z'],
      ['Engineer', 'applied', '2026-10-01T12:00:00.000Z'],
    ]);
    expect(createApplicationMock).not.toHaveBeenCalled();
  });

  it('advances past duplicate pages and offers a refresh for a changed list', async () => {
    const first = Array.from({ length: 100 }, (_, index) => `job-${index}`);
    const overlapping = Array.from({ length: 100 }, (_, index) => `job-${index + 99}`);
    fetchResult
      .mockResolvedValueOnce(page(first, 200))
      .mockResolvedValueOnce(page(overlapping, 201, 100))
      .mockResolvedValueOnce(page(['job-199'], 201, 200));
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.loadingMore).toBe(false));
    expect(result.current.hasMore).toBe(true);
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.loadingMore).toBe(false));
    expect(fetchResult).toHaveBeenNthCalledWith(
      2,
      '/api/jobs/applications?view=summary&limit=100&offset=100',
    );
    expect(fetchResult).toHaveBeenNthCalledWith(
      3,
      '/api/jobs/applications?view=summary&limit=100&offset=200',
    );
    expect(result.current.hasMore).toBe(false);
    expect(result.current.needsRefresh).toBe(true);
  });

  it('keeps every row up while a refresh reads the loaded pages again', async () => {
    const ids = (from: number, to: number) =>
      Array.from({ length: to - from }, (_, index) => `job-${from + index}`);
    const answers: ((value: ReturnType<typeof page>) => void)[] = [];
    fetchResult
      .mockResolvedValueOnce(page(ids(0, 100), 250))
      .mockResolvedValueOnce(page(ids(100, 200), 250, 100))
      .mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.applications).toHaveLength(200));

    act(() => result.current.reload());
    expect(result.current.applications).toHaveLength(200);
    // job-0 was deleted elsewhere and job-new added; job-150 is gone too.
    await act(async () => answers.shift()!(page(['job-new', ...ids(1, 100)], 249)));
    expect(result.current.applications).toHaveLength(201);
    expect(result.current.applications[0]?.id).toBe('job-new');
    expect(result.current.loading).toBe(true);

    const second = ids(100, 201).filter((id) => id !== 'job-150');
    await act(async () => answers.shift()!(page(second, 249, 100)));
    expect(result.current.loading).toBe(false);
    expect(result.current.applications.map((row) => row.id)).toEqual([
      'job-new',
      ...ids(1, 100),
      ...second,
    ]);
    expect(result.current.hasMore).toBe(true);
    expect(fetchResult).toHaveBeenCalledTimes(4);
  });

  it('keeps the rows and offers a refresh when a later page of a refresh fails', async () => {
    const ids = Array.from({ length: 200 }, (_, index) => `job-${index}`);
    fetchResult
      .mockResolvedValueOnce(page(ids.slice(0, 100), 200))
      .mockResolvedValueOnce(page(ids.slice(100), 200, 100))
      .mockResolvedValueOnce(page(ids.slice(0, 100), 200))
      .mockResolvedValueOnce({ ok: false, error: 'offline' })
      .mockResolvedValueOnce(page(ids.slice(100), 200, 100));
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.applications).toHaveLength(200));

    act(() => result.current.reload());
    await waitFor(() => expect(result.current.error).toBe('offline'));
    expect(result.current.loading).toBe(false);
    expect(result.current.applications).toHaveLength(200);
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.error).toBeNull());
    expect(result.current.applications).toHaveLength(200);
    expect(result.current.needsRefresh).toBe(true);
  });

  it('ends loading when the initial request rejects', async () => {
    fetchResult.mockRejectedValueOnce(new Error('network error'));
    const { result } = renderHook(() => usePipelineApplications(true));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('Could not load applications. Try again.');
  });

  it('resets Load more on refresh and ignores the old page', async () => {
    let resolveMore!: (value: ReturnType<typeof page>) => void;
    const more = new Promise<ReturnType<typeof page>>((resolve) => {
      resolveMore = resolve;
    });
    fetchResult
      .mockResolvedValueOnce(page(['old'], 2))
      .mockReturnValueOnce(more)
      .mockResolvedValueOnce(page(['fresh'], 1));
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.loadMore());
    expect(result.current.loadingMore).toBe(true);
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.applications[0]?.id).toBe('fresh'));
    expect(result.current.loadingMore).toBe(false);

    await act(async () => resolveMore(page(['stale'], 2)));
    expect(result.current.applications.map((row) => row.id)).toEqual(['fresh']);
  });

  it('keeps current stage counts when a page from before a move arrives', async () => {
    const counts = {
      total: 2,
      saved: 1,
      applied: 1,
      interviewing: 0,
      offer: 0,
      rejected: 0,
      withdrawn: 0,
      appliedLast7: 0,
      appliedLast30: 0,
    };
    let finish!: (value: ReturnType<typeof page>) => void;
    fetchResult
      .mockResolvedValueOnce({
        ok: true,
        data: {
          applications: [{ id: 'a', status: 'applied' }],
          counts,
          total: 2,
          limit: 100,
          offset: 0,
        },
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    updateApplicationMock.mockResolvedValueOnce({
      ok: true,
      data: { id: 'a', status: 'interviewing' },
    });
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.loadMore());
    await act(async () => {
      await result.current.move('a', 'interviewing');
    });
    await act(async () =>
      finish({
        ok: true,
        data: {
          applications: [{ id: 'b', status: 'saved' }] as ApplicationsPage['applications'],
          counts,
          total: 2,
          limit: 100,
          offset: 1,
        },
      }),
    );
    expect(result.current.applications.map((row) => row.id)).toEqual(['a', 'b']);
    expect(result.current.counts).toMatchObject({ applied: 0, interviewing: 1 });
  });

  it('keeps a moved card when a refresh started mid-move is answered before the move lands', async () => {
    const board = (status: string): ReturnType<typeof page> => ({
      ok: true,
      data: {
        applications: [{ id: 'a', status }] as ApplicationsPage['applications'],
        total: 1,
        limit: 100,
        offset: 0,
      },
    });
    let resolveMove!: (value: unknown) => void;
    let resolveRefresh!: (value: ReturnType<typeof page>) => void;
    updateApplicationMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveMove = resolve;
      }),
    );
    fetchResult
      .mockResolvedValueOnce(board('applied'))
      .mockReturnValueOnce(
        new Promise<ReturnType<typeof page>>((resolve) => {
          resolveRefresh = resolve;
        }),
      )
      .mockResolvedValueOnce(board('interviewing'));
    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    // Drag Applied → Interviewing, then Refresh before the PATCH returns.
    let moved!: Promise<unknown>;
    act(() => {
      moved = result.current.move('a', 'interviewing');
    });
    act(() => result.current.reload());
    // The PATCH settles first; the refresh was answered before the write committed.
    await act(async () => {
      resolveMove({ ok: true, data: { id: 'a', status: 'interviewing' } });
      await moved;
    });
    await act(async () => resolveRefresh(board('applied')));
    expect(result.current.applications[0]?.status).toBe('interviewing');

    // The owed read follows and agrees.
    await waitFor(() => expect(fetchResult).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.applications[0]?.status).toBe('interviewing');
  });

  it('ignores a signed-in response after switching to guest data', async () => {
    let resolveCloud!: (value: ReturnType<typeof page>) => void;
    fetchResult.mockReturnValueOnce(
      new Promise<ReturnType<typeof page>>((resolve) => {
        resolveCloud = resolve;
      }),
    );
    const { result, rerender } = renderHook(({ signedIn }) => usePipelineApplications(signedIn), {
      initialProps: { signedIn: true },
    });

    rerender({ signedIn: false });
    const guestIds = result.current.applications.map((row) => row.id);
    expect(result.current.loading).toBe(false);
    await act(async () => resolveCloud(page(['cloud'], 1)));
    expect(result.current.applications.map((row) => row.id)).toEqual(guestIds);
  });

  it('persists imported leadFields on catalog jobs and retries failed metadata patches without recreating the application', async () => {
    fetchResult.mockResolvedValue(page([], 0));
    const created = { id: 'app-cat-1', jobId: 'job-cat-1', status: 'saved', notes: '' };
    createApplicationMock.mockResolvedValue({ ok: true, data: created, created: true });
    updateApplicationMock
      .mockResolvedValueOnce({ ok: false, status: 500, error: 'Temporary metadata failure' })
      .mockResolvedValueOnce({
        ok: true,
        data: { ...created, notes: 'Contact back', priority: 'high', nextAction: 'Call' },
      });

    const { result } = renderHook(() => usePipelineApplications(true));
    await waitFor(() => expect(result.current.loading).toBe(false));

    const leadFields = {
      notes: 'Contact back',
      priority: 'high' as const,
      nextAction: 'Call',
      nextFollowUpAt: '2027-01-05T15:00:00.000Z',
      compMin: 120_000,
      compCurrency: 'USD',
      compUnit: 'year' as const,
    };

    let first!: Awaited<ReturnType<typeof result.current.addJob>>;
    await act(async () => {
      first = await result.current.addJob('job-cat-1', { status: 'saved', leadFields });
    });
    expect(createApplicationMock).toHaveBeenCalledTimes(1);
    expect(updateApplicationMock).toHaveBeenCalledTimes(1);
    expect(first).toMatchObject({ ok: false, application: created });

    let retry!: Awaited<ReturnType<typeof result.current.addJob>>;
    await act(async () => {
      retry = await result.current.addJob('job-cat-1', {
        status: 'saved',
        leadFields,
        existingApplicationId: first.ok ? undefined : first.application?.id,
      });
    });
    expect(createApplicationMock).toHaveBeenCalledTimes(1);
    expect(updateApplicationMock).toHaveBeenCalledTimes(2);
    expect(retry.ok).toBe(true);
    expect(result.current.applications[0]).toMatchObject({
      id: 'app-cat-1',
      priority: 'high',
      nextAction: 'Call',
      notes: 'Contact back',
    });
  });
});
