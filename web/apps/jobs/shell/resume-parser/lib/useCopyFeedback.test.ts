// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCopyFeedback } from './useCopyFeedback';

const writeText = vi.fn<(text: string) => Promise<void>>();

beforeEach(() => {
  vi.useFakeTimers();
  writeText.mockReset();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('useCopyFeedback', () => {
  it('reports a copy, then settles back to idle', async () => {
    writeText.mockResolvedValue(undefined);
    const { result } = renderHook(() => useCopyFeedback(1000));
    let copied = false;
    await act(async () => {
      copied = await result.current[1]('hello');
    });
    expect(copied).toBe(true);
    expect(writeText).toHaveBeenCalledWith('hello');
    expect(result.current[0]).toBe('copied');
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current[0]).toBe('idle');
  });

  it('reports a refused clipboard and can be reset', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    const { result } = renderHook(() => useCopyFeedback());
    let copied = true;
    await act(async () => {
      copied = await result.current[1]('hello');
    });
    expect(copied).toBe(false);
    expect(result.current[0]).toBe('error');
    act(() => result.current[2]());
    expect(result.current[0]).toBe('idle');
  });

  it('keeps one reset timer when copies overlap', async () => {
    writeText.mockResolvedValue(undefined);
    const { result, unmount } = renderHook(() => useCopyFeedback(1000));
    await act(() => Promise.all([result.current[1]('a'), result.current[1]('b')]));
    expect(result.current[0]).toBe('copied');
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('drops the pending reset when unmounted', async () => {
    writeText.mockResolvedValue(undefined);
    const { result, unmount } = renderHook(() => useCopyFeedback(1000));
    await act(() => result.current[1]('hello'));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
