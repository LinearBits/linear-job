/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import { PremiumUpgradeContext } from '@/store/billing/premiumUpgradeContext';
import {
  clearDailyJobLimit,
  noteDailyJobLimitResponse,
} from '@jobs/platform/api/dailyJobLimitSignal';
import { DailyJobLimitNotice } from './DailyJobLimitNotice';

const MESSAGE = 'You have added or applied to 20 jobs today, the most your plan allows.';

function refuse(extra: Record<string, unknown> = {}) {
  act(() =>
    noteDailyJobLimitResponse(402, {
      error: MESSAGE,
      key: 'tracked_jobs',
      min_plan: 'pro',
      ...extra,
    }),
  );
}

let runtime = createTestRuntime();

function renderNotice() {
  const open = vi.fn();
  render(
    <RuntimeProvider runtime={runtime}>
      <PremiumUpgradeContext.Provider value={{ open, close: vi.fn() }}>
        <DailyJobLimitNotice />
      </PremiumUpgradeContext.Provider>
    </RuntimeProvider>,
  );
  return open;
}

beforeEach(() => {
  runtime = createTestRuntime();
  vi.useFakeTimers({ now: new Date('2026-12-21T23:00:00Z') });
});

afterEach(() => {
  cleanup();
  clearDailyJobLimit(runtime);
  vi.useRealTimers();
});

describe('DailyJobLimitNotice', () => {
  it('appears on a refusal and opens the shared Pro dialog', () => {
    const open = renderNotice();
    expect(screen.queryByRole('status')).toBeNull();
    refuse();
    expect(screen.getByRole('status').textContent).toContain(MESSAGE);
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade to Pro' }));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ source: 'feature:tracked_jobs' }));
  });

  it('goes away when dismissed and when the day resets', () => {
    renderNotice();
    refuse();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss daily job limit' }));
    expect(screen.queryByText(MESSAGE)).toBeNull();

    refuse({ resets_at: '2026-12-22T00:00:00Z' });
    expect(screen.getByText(MESSAGE)).toBeTruthy();
    act(() => vi.advanceTimersByTime(60 * 60 * 1000));
    expect(screen.queryByText(MESSAGE)).toBeNull();
  });

  it('offers no upgrade when no plan allows more', () => {
    renderNotice();
    refuse({ min_plan: undefined });
    expect(screen.getByText(MESSAGE)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Upgrade to Pro' })).toBeNull();
  });
});
