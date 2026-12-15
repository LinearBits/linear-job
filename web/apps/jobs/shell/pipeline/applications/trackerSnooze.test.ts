/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { activeSnoozes, snoozeUntil, useApplicationSnooze } from './trackerSnooze';

const DAY_MS = 24 * 60 * 60 * 1000;
const PREFS_KEY = 'linearbits:jobs:ui-prefs:v1';

describe('tracker snooze', () => {
  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.removeItem(PREFS_KEY);
  });

  it('keeps only wake times still ahead', () => {
    const now = Date.parse('2026-11-15T12:00:00Z');
    expect(snoozeUntil(3, now)).toBe('2026-11-18T12:00:00.000Z');
    const active = activeSnoozes(
      { a: '2026-11-16T00:00:00Z', b: '2026-11-15T11:59:59Z', c: 'not a date' },
      now,
    );
    expect([...active.keys()]).toEqual(['a']);
  });

  it('stores a snooze in the UI prefs and wakes it when its time comes', () => {
    vi.useFakeTimers({ now: Date.parse('2026-11-15T12:00:00Z') });
    const { result } = renderHook(() => useApplicationSnooze());

    act(() => {
      result.current.snooze('app-1', 3);
    });
    expect(result.current.snoozed.get('app-1')).toBe('2026-11-18T12:00:00.000Z');
    expect(JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? '{}').snoozedApplications).toEqual({
      'app-1': '2026-11-18T12:00:00.000Z',
    });

    act(() => {
      vi.advanceTimersByTime(3 * DAY_MS + 1000);
    });
    expect(result.current.snoozed.size).toBe(0);
    expect(JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? '{}').snoozedApplications).toEqual(
      {},
    );
  });

  it('wakes one or all on demand', () => {
    const { result } = renderHook(() => useApplicationSnooze());
    act(() => {
      result.current.snooze('a', 7);
      result.current.snooze('b', 14);
    });
    act(() => result.current.wake('a'));
    expect([...result.current.snoozed.keys()]).toEqual(['b']);
    act(() => result.current.wakeAll());
    expect(result.current.snoozed.size).toBe(0);
  });
});
