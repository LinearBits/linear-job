/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getAIApplyOverview: vi.fn(), getAIApplyActivity: vi.fn() }));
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
});
