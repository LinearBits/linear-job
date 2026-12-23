/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, renderHook, waitFor } from '@testing-library/react';
import type { ApplicationMailSummary } from '@jobs/shell/pipeline/inbox/mailActionsApi';

const api = vi.hoisted(() => ({ listApplicationMail: vi.fn() }));
vi.mock('@jobs/shell/pipeline/inbox/mailActionsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/pipeline/inbox/mailActionsApi')>()),
  listApplicationMail: api.listApplicationMail,
}));

import { mailBadgeKind } from './ApplicationMailBadge';
import { useApplicationMail } from './useApplicationMail';

const DAY = 86_400_000;

function summary(patch: Partial<ApplicationMailSummary>): ApplicationMailSummary {
  return {
    applicationId: 'a1',
    threads: 1,
    unread: 0,
    lastMessageAt: new Date().toISOString(),
    lastDirection: 'inbound',
    latestThreadId: 't1',
    ...patch,
  };
}

describe('useApplicationMail', () => {
  beforeEach(() => {
    api.listApplicationMail
      .mockReset()
      .mockImplementation(async (ids: string[]) =>
        ids.map((id) => summary({ applicationId: id, threads: id === 'a0' ? 0 : 2 })),
      );
  });
  afterEach(() => cleanup());

  it('reads the loaded ids in batches and indexes roles that have mail', async () => {
    const ids = Array.from({ length: 250 }, (_, index) => `a${index}`);
    const { result } = renderHook(() => useApplicationMail(ids, true));

    await waitFor(() => expect(result.current.size).toBe(249));
    expect(api.listApplicationMail).toHaveBeenCalledTimes(3);
    for (const [batch] of api.listApplicationMail.mock.calls as [string[]][]) {
      expect(batch.length).toBeLessThanOrEqual(100);
    }
    expect(result.current.has('a0')).toBe(false);
    expect(result.current.get('a7')?.threads).toBe(2);
  });

  it('reads mail beyond the first 500 applications in bounded batches', async () => {
    const ids = Array.from({ length: 640 }, (_, index) => `a${index}`);
    renderHook(() => useApplicationMail(ids, true));
    await waitFor(() => expect(api.listApplicationMail).toHaveBeenCalledTimes(7));
    const asked = (api.listApplicationMail.mock.calls as [string[]][]).flatMap(([batch]) => batch);
    expect(asked).toHaveLength(640);
    expect(asked).toContain('a639');
    expect(api.listApplicationMail.mock.calls.every(([batch]) => batch.length <= 100)).toBe(true);
  });

  it('keeps pending pages when more rows arrive and limits concurrent badge reads', async () => {
    const finish: (() => void)[] = [];
    api.listApplicationMail.mockImplementation(
      (ids: string[]) =>
        new Promise((resolve) => {
          finish.push(() => resolve(ids.map((applicationId) => summary({ applicationId }))));
        }),
    );
    const ids = Array.from({ length: 625 }, (_, i) => `a${i}`);
    const { result, rerender } = renderHook(({ ids }) => useApplicationMail(ids, true), {
      initialProps: { ids: ids.slice(0, 100) },
    });
    rerender({ ids });
    expect(api.listApplicationMail.mock.calls[0]?.[1].aborted).toBe(false);
    expect(finish).toHaveLength(3);
    while (finish.length) await act(async () => finish.shift()!());
    await waitFor(() => expect(result.current.size).toBe(625));
    expect(api.listApplicationMail).toHaveBeenCalledTimes(7);
    expect(api.listApplicationMail.mock.calls.flatMap(([batch]) => batch)).toHaveLength(625);
  });

  it('discards pending mail when private access ends', async () => {
    let resolve!: (value: ApplicationMailSummary[]) => void;
    api.listApplicationMail.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const { result, rerender } = renderHook((enabled) => useApplicationMail(['a1'], enabled), {
      initialProps: true,
    });
    rerender(false);
    expect(api.listApplicationMail.mock.calls[0]?.[1].aborted).toBe(true);
    await act(async () => resolve([summary({})]));
    expect(result.current.size).toBe(0);
  });

  it('refreshes badges on an explicit refresh, and on focus once they have aged', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const { rerender } = renderHook(({ revision }) => useApplicationMail(['a1'], true, revision), {
      initialProps: { revision: 0 },
    });
    await waitFor(() => expect(api.listApplicationMail).toHaveBeenCalledTimes(1));
    for (let i = 0; i < 5; i++) fireEvent.focus(window);
    now.mockReturnValue(1_059_000);
    fireEvent.focus(window);
    expect(api.listApplicationMail).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1_060_000);
    fireEvent.focus(window);
    await waitFor(() => expect(api.listApplicationMail).toHaveBeenCalledTimes(2));
    rerender({ revision: 1 });
    await waitFor(() => expect(api.listApplicationMail).toHaveBeenCalledTimes(3));
    now.mockRestore();
  });

  it('retries a failed read on the next focus', async () => {
    api.listApplicationMail.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useApplicationMail(['a1'], true));
    await waitFor(() => expect(api.listApplicationMail).toHaveBeenCalledTimes(1));
    await act(async () => {});
    fireEvent.focus(window);
    await waitFor(() => expect(result.current.size).toBe(1));
  });

  it('refetches only when the id set changes', async () => {
    const { result, rerender } = renderHook(({ ids }) => useApplicationMail(ids, true), {
      initialProps: { ids: ['a1', 'a2'] },
    });
    await waitFor(() => expect(result.current.size).toBe(2));

    rerender({ ids: ['a2', 'a1'] });
    expect(api.listApplicationMail).toHaveBeenCalledTimes(1);

    rerender({ ids: ['a1', 'a2', 'a3'] });
    await waitFor(() => expect(result.current.size).toBe(3));
    expect(api.listApplicationMail).toHaveBeenCalledTimes(2);
    expect(api.listApplicationMail.mock.calls.at(-1)?.[0]).toEqual(['a3']);
  });

  it('displays successful mail batches independently of an unavailable batch', async () => {
    const ids = Array.from({ length: 101 }, (_, index) => `role-${String(index).padStart(3, '0')}`);
    api.listApplicationMail.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useApplicationMail(ids, true));

    await waitFor(() => expect(result.current.size).toBe(1));
    expect(result.current.has('role-100')).toBe(true);
  });

  it('shows no badges when the read fails', async () => {
    api.listApplicationMail.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useApplicationMail(['a1'], true));
    await waitFor(() => expect(api.listApplicationMail).toHaveBeenCalled());
    await Promise.resolve();
    expect(result.current.size).toBe(0);
  });

  it('does not read private or signed-out mail', () => {
    const { result } = renderHook(() => useApplicationMail(['a1'], false));
    expect(api.listApplicationMail).not.toHaveBeenCalled();
    expect(result.current.size).toBe(0);
  });
});

describe('mailBadgeKind', () => {
  const now = Date.parse('2026-11-15T12:00:00Z');

  it('prefers unread, then a nudge after five quiet days, then the thread count', () => {
    expect(mailBadgeKind(undefined, now)).toBeNull();
    expect(mailBadgeKind(summary({ threads: 0 }), now)).toBeNull();
    expect(mailBadgeKind(summary({ unread: 2 }), now)).toBe('unread');
    expect(
      mailBadgeKind(
        summary({
          lastDirection: 'outbound',
          lastMessageAt: new Date(now - 5 * DAY).toISOString(),
        }),
        now,
      ),
    ).toBe('waiting');
    expect(
      mailBadgeKind(
        summary({
          lastDirection: 'outbound',
          lastMessageAt: new Date(now - 4 * DAY).toISOString(),
        }),
        now,
      ),
    ).toBe('threads');
    expect(mailBadgeKind(summary({ lastDirection: 'inbound' }), now)).toBe('threads');
  });
});

describe('useApplicationMail across reads', () => {
  afterEach(() => cleanup());

  it('keeps the badges while a refresh is read and when it fails', async () => {
    api.listApplicationMail.mockReset().mockResolvedValueOnce([summary({ threads: 2 })]);
    const { result, rerender } = renderHook(
      ({ revision }) => useApplicationMail(['a1'], true, revision),
      { initialProps: { revision: 0 } },
    );
    await waitFor(() => expect(result.current.get('a1')?.threads).toBe(2));

    let fail!: (reason: Error) => void;
    api.listApplicationMail.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    rerender({ revision: 1 });
    expect(result.current.get('a1')?.threads).toBe(2);
    await act(async () => fail(new Error('503')));
    expect(result.current.get('a1')?.threads).toBe(2);
  });

  it('reads the badges again when the board is reopened', async () => {
    api.listApplicationMail.mockReset().mockResolvedValueOnce([summary({ unread: 1 })]);
    const first = renderHook(() => useApplicationMail(['a1'], true));
    await waitFor(() => expect(first.result.current.get('a1')?.unread).toBe(1));
    first.unmount();
    await new Promise((resolve) => setTimeout(resolve, 5));

    api.listApplicationMail.mockResolvedValueOnce([summary({ unread: 0 })]);
    const second = renderHook(() => useApplicationMail(['a1'], true));
    await waitFor(() => expect(second.result.current.get('a1')?.unread).toBe(0));
  });
});
