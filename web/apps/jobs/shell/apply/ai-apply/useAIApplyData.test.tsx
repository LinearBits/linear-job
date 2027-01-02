/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getAIApplyOverview: vi.fn(),
  getAIApplyActivity: vi.fn(),
  getAIApplyHistory: vi.fn(),
  getAIApplyRun: vi.fn(),
}));
vi.mock('./aiApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./aiApplyApi')>()),
  ...api,
}));
vi.mock('@jobs/shell/pipeline/applications/applicationEvents', () => ({
  subscribeApplicationEvents: () => () => {},
}));

import { useAIApplyData } from './useAIApplyData';

const showTab = () => act(async () => void fireEvent(document, new Event('visibilitychange')));

describe('coming back to AI Apply', () => {
  let now: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    api.getAIApplyOverview
      .mockReset()
      .mockResolvedValue({ runs: [], counts: {}, credits: { balance: 3 } });
    api.getAIApplyActivity.mockReset().mockResolvedValue({ runs: [], counts: {} });
  });
  afterEach(() => {
    cleanup();
    now.mockRestore();
  });

  it('re-reads only the runs while the overview is fresh, and all of it once it has aged', async () => {
    const { result } = renderHook(() => useAIApplyData('activity'));
    await waitFor(() => expect(result.current.overview).not.toBeNull());

    await showTab();
    await showTab();
    expect(api.getAIApplyOverview).toHaveBeenCalledTimes(1);
    expect(api.getAIApplyActivity).toHaveBeenCalledTimes(2);

    now.mockReturnValue(1_060_000);
    await showTab();
    expect(api.getAIApplyOverview).toHaveBeenCalledTimes(2);
    expect(api.getAIApplyActivity).toHaveBeenCalledTimes(2);
  });

  it('retries the overview when the last read of it failed', async () => {
    api.getAIApplyOverview.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useAIApplyData('activity'));
    await waitFor(() => expect(result.current.error).toBeTruthy());
    await showTab();
    expect(api.getAIApplyOverview).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBeNull();
  });

  it('loads older activity from the listed runs, not from an older run opened by link', async () => {
    const run = (id: string, finishedAt: string) => ({
      id,
      status: 'submitted',
      steps: [],
      queuedAt: finishedAt,
      updatedAt: finishedAt,
      finishedAt,
    });
    api.getAIApplyOverview.mockResolvedValue({
      runs: [run('recent', '2026-12-01T00:00:00Z')],
      counts: { submitted: 40 },
      credits: { balance: 3 },
    });
    api.getAIApplyRun.mockResolvedValue(run('linked', '2026-01-01T00:00:00Z'));
    api.getAIApplyHistory.mockResolvedValue({ runs: [], hasMore: false });
    const { result } = renderHook(() => useAIApplyData('activity', 'linked'));
    await waitFor(() => expect(result.current.activityRuns).toHaveLength(2));

    await act(async () => result.current.loadHistory());
    expect(api.getAIApplyHistory).toHaveBeenCalledWith({
      at: '2026-12-01T00:00:00Z',
      id: 'recent',
    });
  });

  it('continues from the last history page after a completion outside the live window', async () => {
    const live = { id: 'live', status: 'failed', queuedAt: '2026-10-01T00:00:00Z' };
    const newer = { ...live, id: 'newer', queuedAt: '2026-11-01T00:00:00Z' };
    api.getAIApplyOverview.mockResolvedValue({
      runs: [live],
      counts: { failed: 2 },
      credits: { balance: 3 },
    });
    api.getAIApplyActivity.mockResolvedValue({ runs: [live], counts: { failed: 3 } });
    api.getAIApplyHistory
      .mockReset()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ runs: [newer], hasMore: true })
      .mockResolvedValueOnce({ runs: [live], hasMore: false });
    const { result } = renderHook(() => useAIApplyData('activity'));
    await waitFor(() => expect(result.current.completedLoaded).toBe(1));
    await showTab();
    await act(async () => result.current.loadHistory());
    expect(result.current.historyError).toBeTruthy();
    await act(async () => result.current.loadHistory());
    await act(async () => result.current.loadHistory());
    expect(api.getAIApplyHistory.mock.calls).toEqual([
      [undefined],
      [undefined],
      [{ at: newer.queuedAt, id: newer.id }],
    ]);
    expect(result.current.completedLoaded).toBe(2);
  });
});
