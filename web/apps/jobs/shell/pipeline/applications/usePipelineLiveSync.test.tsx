// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import type { ApplicationEventsMessage } from './applicationEvents';

const hoisted = vi.hoisted(() => ({
  fetchResult: vi.fn(),
  updateApplication: vi.fn(),
  events: null as null | ((message: ApplicationEventsMessage) => void),
  stream: true,
  companion: null as null | ((ids: readonly string[]) => void),
}));

vi.mock('@jobs/platform/api/platformClient', () => ({ platformFetchResult: hoisted.fetchResult }));
vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>()),
  updateApplication: hoisted.updateApplication,
  deleteApplicationResult: vi.fn().mockResolvedValue({ ok: true }),
}));
vi.mock('@jobs/hooks/useGuestMigrationRefresh', () => ({
  useGuestMigrationRefresh: () => undefined,
}));
vi.mock('./applicationEvents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./applicationEvents')>()),
  applicationEventsSupported: () => hoisted.stream,
  subscribeApplicationEvents: (listener: (message: ApplicationEventsMessage) => void) => {
    hoisted.events = listener;
    return () => {
      hoisted.events = null;
    };
  },
}));
vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({
  onCompanionApplicationsChanged: (listener: (ids: readonly string[]) => void) => {
    hoisted.companion = listener;
    return () => {
      hoisted.companion = null;
    };
  },
}));

import { usePipelineApplications } from './usePipelineApplications';
import { alreadyShown, isNewerRow, readChangedApplications } from './usePipelineLiveSync';

const EARLY = '2026-12-15T09:00:00Z';
const LATER = '2026-12-15T10:00:00Z';

function row(id: string, status: Application['status'], updatedAt = EARLY): Application {
  return { id, jobId: `job-${id}`, status, notes: '', updatedAt, createdAt: EARLY } as Application;
}

const COUNTS = { total: 2, tentative: 0, saved: 2, applied: 0, interviewing: 0, offer: 0 };

/** The board lists `rows`; single reads answer from `server` (missing ids are 404). */
function serve(rows: Application[], server: Record<string, Application>) {
  hoisted.fetchResult.mockImplementation(async (path: string) => {
    const ids = new URL(path, 'http://localhost').searchParams.get('applicationIds');
    if (ids) {
      const byId = Object.fromEntries(ids.split(',').map((id) => [id, server[id] ?? null]));
      return { ok: true, status: 200, data: { byId } };
    }
    const single = /^\/api\/jobs\/applications\/([^?/]+)$/.exec(path);
    if (single) {
      const found = server[decodeURIComponent(single[1]!)];
      return found
        ? { ok: true, status: 200, data: { application: found } }
        : { ok: false, status: 404, error: 'not found' };
    }
    return {
      ok: true,
      status: 200,
      data: { applications: rows, total: rows.length, limit: 100, offset: 0, counts: COUNTS },
    };
  });
}

const singleReads = () =>
  hoisted.fetchResult.mock.calls.filter(([path]) =>
    /^\/api\/jobs\/applications\/[^?]+$/.test(path),
  );
const listReads = () =>
  hoisted.fetchResult.mock.calls.filter(([path]) => String(path).includes('?'));

async function board(rows: Application[], server: Record<string, Application>) {
  serve(rows, server);
  const hook = renderHook(() => usePipelineApplications(true));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  await waitFor(() => expect(hoisted.events).not.toBeNull());
  return hook;
}

function change(applicationId: string, status: string, updatedAt = LATER) {
  act(() =>
    hoisted.events?.({
      kind: 'change',
      change: { applicationId, status, updatedAt, source: 'extension' },
    }),
  );
}

describe('usePipelineApplications live sync', () => {
  beforeEach(() => {
    hoisted.fetchResult.mockReset();
    hoisted.updateApplication.mockReset();
    hoisted.stream = true;
  });

  it('reads a row another surface changed and moves it on the board', async () => {
    const { result } = await board([row('a', 'saved'), row('b', 'saved')], {
      a: row('a', 'applied', LATER),
    });
    change('a', 'applied');

    await waitFor(() =>
      expect(result.current.applications[0]).toMatchObject({ id: 'a', status: 'applied' }),
    );
    expect(result.current.counts).toMatchObject({ saved: 1, applied: 1 });
    expect(singleReads()).toHaveLength(1);
  });

  it('reads changes arriving together once', async () => {
    const { result } = await board([row('a', 'saved'), row('b', 'saved')], {
      a: row('a', 'applied', LATER),
      b: row('b', 'interviewing', LATER),
    });
    change('a', 'applied');
    act(() => hoisted.companion?.(['a', 'b']));

    await waitFor(() =>
      expect(result.current.applications.map((app) => app.status)).toEqual([
        'applied',
        'interviewing',
      ]),
    );
    expect(singleReads()).toHaveLength(0);
    expect(hoisted.fetchResult).toHaveBeenLastCalledWith(
      '/api/jobs/applications?view=summary&applicationIds=a,b',
    );
  });

  it('refreshes every changed id beyond the first hundred without a request per role', async () => {
    const ids = Array.from({ length: 235 }, (_, index) => `role-${index}`);
    serve([], Object.fromEntries(ids.map((id) => [id, row(id, 'offer', LATER)])));
    const found = await readChangedApplications(ids);
    expect(found.size).toBe(ids.length);
    expect(found.get('role-234')?.status).toBe('offer');
    expect(hoisted.fetchResult).toHaveBeenCalledTimes(3);
  });

  it('never interprets a missing batch response as deletion', async () => {
    hoisted.fetchResult.mockResolvedValueOnce({ ok: true, data: { applications: [] } });
    expect((await readChangedApplications(['a', 'b'])).size).toBe(0);
    hoisted.fetchResult.mockResolvedValueOnce({ ok: true, data: { byId: { a: null } } });
    expect(await readChangedApplications(['a', 'b'])).toEqual(new Map([['a', null]]));
  });

  it('skips a change this board already shows', async () => {
    await board([row('a', 'applied', LATER)], {});
    change('a', 'applied', EARLY);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(singleReads()).toHaveLength(0);
  });

  it('drops a deleted row and adds one created elsewhere', async () => {
    const { result } = await board([row('a', 'saved'), row('b', 'saved')], {
      b: row('b', 'saved'),
      c: row('c', 'applied', LATER),
    });
    change('a', 'withdrawn');
    change('c', 'applied');

    await waitFor(() =>
      expect(result.current.applications.map((app) => app.id).sort()).toEqual(['b', 'c']),
    );
    expect(result.current.total).toBe(2);
  });

  it('rejects a live snapshot that predates a confirmed local deletion', async () => {
    const { result } = await board([row('a', 'saved')], {});
    let finish!: (value: unknown) => void;
    hoisted.fetchResult.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    change('a', 'applied');
    await waitFor(() => expect(singleReads()).toHaveLength(1));
    await act(async () => result.current.remove('a'));
    await act(async () => finish({ ok: true, data: { application: row('a', 'applied', LATER) } }));
    expect(result.current.applications).toHaveLength(0);
    await waitFor(() => expect(singleReads()).toHaveLength(2));
    expect(result.current.applications).toHaveLength(0);
  });

  it('leaves a row alone while this tab is still saving it', async () => {
    let finish!: (value: unknown) => void;
    hoisted.updateApplication.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { result } = await board([row('a', 'saved')], { a: row('a', 'interviewing', LATER) });
    let moving!: Promise<unknown>;
    act(() => {
      moving = result.current.move('a', 'applied');
    });
    change('a', 'interviewing');
    await waitFor(() => expect(singleReads()).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current.applications[0]?.status).toBe('applied');

    await act(async () => {
      finish({ ok: true, data: row('a', 'applied', '2026-12-15T11:00:00Z') });
      await moving;
    });
    await waitFor(() => expect(singleReads()).toHaveLength(2));
    expect(result.current.applications[0]?.status).toBe('applied');
  });

  it('reconciles a newer remote move that arrives while the local save is pending', async () => {
    const { result } = await board([row('a', 'saved')], { a: row('a', 'interviewing', LATER) });
    const save = Promise.withResolvers<unknown>();
    hoisted.updateApplication.mockReturnValueOnce(save.promise);
    let moving!: Promise<unknown>;
    act(() => {
      moving = result.current.move('a', 'applied');
    });
    change('a', 'interviewing');
    await waitFor(() => expect(singleReads()).toHaveLength(1));
    expect(result.current.applications[0]?.status).toBe('applied');
    await act(async () => {
      save.resolve({ ok: true, data: row('a', 'applied', '2026-12-15T09:45:00Z') });
      await moving;
    });
    await waitFor(() => expect(result.current.applications[0]?.status).toBe('interviewing'));
    expect(singleReads()).toHaveLength(2);
    expect(listReads()).toHaveLength(1);
  });

  it('reloads the board when the stream may have missed changes', async () => {
    await board([row('a', 'saved')], {});
    expect(listReads()).toHaveLength(1);
    act(() => hoisted.events?.({ kind: 'resync' }));
    await waitFor(() => expect(listReads()).toHaveLength(2));
  });

  it('reads a change again once a reload that overtook it has settled', async () => {
    const { result } = await board([row('a', 'saved')], {});
    let releaseList!: () => void;
    const listed = new Promise<void>((resolve) => {
      releaseList = resolve;
    });
    let server: Record<string, Application> = {};
    hoisted.fetchResult.mockImplementation(async (path: string) => {
      const single = /^\/api\/jobs\/applications\/([^?/]+)$/.exec(path);
      if (single) {
        const found = server[single[1]!];
        return found
          ? { ok: true, status: 200, data: { application: found } }
          : { ok: false, status: 404, error: 'not found' };
      }
      await listed;
      return {
        ok: true,
        status: 200,
        data: {
          applications: [row('a', 'saved')],
          total: 1,
          limit: 100,
          offset: 0,
          counts: COUNTS,
        },
      };
    });

    act(() => hoisted.events?.({ kind: 'resync' }));
    await waitFor(() => expect(result.current.loading).toBe(true));
    server = { a: row('a', 'offer', LATER) };
    change('a', 'offer');
    await waitFor(() => expect(singleReads()).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current.applications[0]?.status).toBe('saved');

    // The reload answers with the row as it was before the change.
    await act(async () => releaseList());
    await waitFor(() => expect(result.current.applications[0]?.status).toBe('offer'));
    expect(singleReads()).toHaveLength(2);
  });

  it('stops listening for a guest board', async () => {
    serve([], {});
    renderHook(() => usePipelineApplications(false));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hoisted.events).toBeNull();
    expect(hoisted.companion).toBeNull();
  });

  it.each([
    ['with the live stream', true, 5 * 60_000],
    ['without one', false, 15_000],
  ])('reloads on tab return only once the board has aged, %s', async (_name, stream, staleMs) => {
    hoisted.stream = stream;
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      await board([row('a', 'saved')], {});
      const comeBack = async () =>
        act(async () => {
          document.dispatchEvent(new Event('visibilitychange'));
          window.dispatchEvent(new Event('focus'));
        });
      const before = listReads().length;
      now.mockReturnValue(1_000_000 + staleMs - 1);
      await comeBack();
      expect(listReads()).toHaveLength(before);
      now.mockReturnValue(1_000_000 + staleMs);
      await comeBack();
      await waitFor(() => expect(listReads()).toHaveLength(before + 1));
      await comeBack();
      expect(listReads()).toHaveLength(before + 1);
    } finally {
      now.mockRestore();
    }
  });

  it('tries a failed read again on the next return, with the stream connected', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      const { result } = await board([row('a', 'saved')], {});
      hoisted.fetchResult.mockResolvedValue({ ok: false, status: 0, error: 'offline' });
      act(() => result.current.reload());
      await waitFor(() => expect(result.current.error).toBe('offline'));
      serve([row('a', 'applied', LATER)], {});
      now.mockReturnValue(1_000_000 + 15_000);
      await act(async () => void window.dispatchEvent(new Event('focus')));
      await waitFor(() => expect(result.current.applications[0]?.status).toBe('applied'));
      expect(result.current.error).toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it('reads the board once when a dropped stream and the tab return ask together', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      await board([row('a', 'saved')], {});
      const before = listReads().length;
      now.mockReturnValue(2_000_000);
      await act(async () => hoisted.events?.({ kind: 'resync' }));
      await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
      await waitFor(() => expect(listReads()).toHaveLength(before + 1));
    } finally {
      now.mockRestore();
    }
  });

  it('compares saves by the server’s updatedAt including sub-millisecond precision', () => {
    expect(isNewerRow(row('a', 'applied', LATER), row('a', 'saved', EARLY))).toBe(true);
    expect(isNewerRow(row('a', 'applied', EARLY), row('a', 'saved', LATER))).toBe(false);
    expect(
      isNewerRow(
        row('a', 'applied', '2026-12-15T10:00:00.123456Z'),
        row('a', 'saved', '2026-12-15T10:00:00.123100Z'),
      ),
    ).toBe(true);
    expect(
      isNewerRow(
        row('a', 'applied', '2026-12-15T10:00:00.123100Z'),
        row('a', 'saved', '2026-12-15T10:00:00.123456Z'),
      ),
    ).toBe(false);
  });

  it('knows an echo of this tab’s own write', () => {
    const shown = row('a', 'applied', LATER);
    const echo = { applicationId: 'a', status: 'applied', updatedAt: EARLY, source: 'web' };
    expect(alreadyShown(echo, shown)).toBe(true);
    expect(alreadyShown({ ...echo, status: 'offer' }, shown)).toBe(false);
    expect(alreadyShown(echo, undefined)).toBe(false);
    expect(
      alreadyShown(
        {
          applicationId: 'a',
          status: 'applied',
          updatedAt: '2026-12-15T10:00:00.500900Z',
          source: 'extension',
        },
        row('a', 'applied', '2026-12-15T10:00:00.500100Z'),
      ),
    ).toBe(false);
  });
});
