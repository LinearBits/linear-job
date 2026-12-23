/**
 * @vitest-environment happy-dom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const getResumeAiRoute = vi.hoisted(() => vi.fn());
const getResumeVectorStatus = vi.hoisted(() => vi.fn());
const syncResumeVectors = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({ userId: 'member-1', isAnonymous: false }));

vi.mock('../data/resumesApi', () => ({
  getResumeAiRoute,
  getResumeVectorStatus,
  syncResumeVectors,
}));
vi.mock('@/platform/session/authContext', () => ({ useAuthOptional: () => auth }));
vi.mock('../useAiResumeAccess', () => ({ resetAiResumeAccessCache: vi.fn() }));

import { useResumeAiRoute, useVectorIndex } from './useStudioServices';

const byok = { available: true, source: 'byok', provider: 'openai', model: 'gpt-4o', staff: false };

function backOnTab() {
  document.dispatchEvent(new Event('visibilitychange'));
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('useResumeAiRoute', () => {
  it('checks again for imports and closes access when the route cannot be confirmed', async () => {
    auth.userId = 'route-import';
    getResumeAiRoute.mockResolvedValueOnce({ ok: true, data: byok });
    const { result, rerender } = renderHook(
      ({ enabled }) => useResumeAiRoute({ enabled, fresh: true }),
      { initialProps: { enabled: false } },
    );
    expect(getResumeAiRoute).not.toHaveBeenCalled();
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.route?.source).toBe('byok'));

    getResumeAiRoute.mockResolvedValueOnce({ ok: false, error: 'offline' });
    await act(async () => backOnTab());
    await waitFor(() => expect(result.current.route).toBeNull());
    expect(result.current.loading).toBe(false);
    rerender({ enabled: false });
    expect(result.current.route).toBeNull();
  });

  it('holds an import until its own check answers, whatever was read before', async () => {
    auth.userId = 'route-cached';
    getResumeAiRoute.mockResolvedValueOnce({ ok: true, data: byok });
    const studio = renderHook(() => useResumeAiRoute());
    await waitFor(() => expect(studio.result.current.route?.source).toBe('byok'));

    getResumeAiRoute.mockResolvedValueOnce({
      ok: true,
      data: { ...byok, available: false, source: 'none' },
    });
    const gate = renderHook(() => useResumeAiRoute({ fresh: true }));
    expect(gate.result.current.loading).toBe(true);
    expect(gate.result.current.route).toBeNull();
    await waitFor(() => expect(gate.result.current.route?.source).toBe('none'));
  });

  it('keeps the known route when a re-check on tab return fails', async () => {
    auth.userId = 'route-recheck';
    getResumeAiRoute.mockResolvedValueOnce({ ok: true, status: 200, data: byok });
    const { result } = renderHook(() => useResumeAiRoute());
    await waitFor(() => expect(result.current.route?.source).toBe('byok'));

    getResumeAiRoute.mockResolvedValueOnce({ ok: false, status: 0, error: 'offline' });
    await act(async () => backOnTab());
    await waitFor(() => expect(getResumeAiRoute).toHaveBeenCalledTimes(2));
    expect(result.current.route?.source).toBe('byok');

    getResumeAiRoute.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: { available: false, source: 'none' },
    });
    await act(async () => backOnTab());
    await waitFor(() =>
      expect(result.current.route).toMatchObject({ available: false, source: 'none' }),
    );
  });

  it("never shows another account's route, even when the new account's read fails", async () => {
    auth.userId = 'route-first';
    getResumeAiRoute.mockResolvedValueOnce({ ok: true, status: 200, data: byok });
    const { result, rerender } = renderHook(() => useResumeAiRoute());
    await waitFor(() => expect(result.current.route?.source).toBe('byok'));

    let answer: (value: unknown) => void = () => undefined;
    getResumeAiRoute.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    auth.userId = 'route-second';
    rerender();
    expect(result.current.route).toBeNull();

    await act(async () => answer({ ok: false, status: 503, error: 'down' }));
    expect(result.current.route).toBeNull();
  });
});

describe('useVectorIndex', () => {
  it('ignores an index response after editing access disappears', async () => {
    let finishRead!: () => void;
    getResumeVectorStatus.mockReturnValueOnce(
      new Promise((resolve) => {
        finishRead = () => resolve({ ok: true, data: { status: 'indexed' } });
      }),
    );
    const { result, rerender } = renderHook(({ enabled }) => useVectorIndex('a', enabled, 'v1'), {
      initialProps: { enabled: true },
    });
    rerender({ enabled: false });
    await act(async () => finishRead());
    expect(result.current.status).toBeNull();
  });

  it('keeps rebuilding while a newer rebuild is still pending', async () => {
    getResumeVectorStatus.mockResolvedValueOnce({ ok: false });
    const replies: Array<(result: unknown) => void> = [];
    syncResumeVectors.mockImplementation(() => new Promise((resolve) => replies.push(resolve)));
    const { result } = renderHook(() => useVectorIndex('a', true, 'v1'));
    act(() => {
      void result.current.reindex();
      void result.current.reindex();
    });
    await act(async () => replies[0]!({ ok: true, data: { status: 'old' } }));
    expect(result.current.syncing).toBe(true);
    await act(async () => replies[1]!({ ok: true, data: { status: 'fresh' } }));
    expect(result.current.syncing).toBe(false);
    expect(result.current.status).toEqual({ status: 'fresh' });
  });
});
