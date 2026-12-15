/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AIApplyPacingPanel } from './AIApplyControlCard';
import { formatHoldTime, queuedRunDetail } from './aiApplyHelpers';
import type { AIApplyPacing } from './aiApplyApi';

afterEach(cleanup);

const NOW = Date.parse('2026-11-16T12:00:00Z');

describe('AI Apply pacing copy', () => {
  it('words queued runs with and without a pacing hold', () => {
    expect(queuedRunDetail({}, NOW)).toBe('Waiting for the extension.');
    expect(queuedRunDetail({ channel: 'email' }, NOW)).toBe('Sending by email shortly.');
    expect(
      queuedRunDetail({ holdReason: 'site_cooldown', holdUntil: '2026-11-16T12:20:00Z' }, NOW),
    ).toBe('Employer site asked for a break. Next try in 20 min.');
    expect(queuedRunDetail({ holdReason: 'gap', holdUntil: '2026-11-16T11:59:00Z' }, NOW)).toBe(
      'Spacing applications out.',
    );
  });

  it('formats hold times relative to now', () => {
    expect(formatHoldTime(NOW + 20_000, NOW)).toBe('in under a minute');
    expect(formatHoldTime(NOW + 45 * 60_000, NOW)).toBe('in 45 min');
    expect(formatHoldTime(NOW + 3 * 3_600_000, NOW)).toMatch(/^(at|tomorrow at) /);
    expect(formatHoldTime(NOW + 3 * 86_400_000, NOW)).toMatch(/^on /);
  });
});

describe('AIApplyPacingPanel', () => {
  const pacing: AIApplyPacing = {
    mode: 'auto',
    limits: {
      mode: 'auto',
      dailyMax: 25,
      hourlyMax: 6,
      perSiteDailyMax: 2,
      minGapSeconds: 90,
      queueMax: 100,
    },
    dailyLimit: 25,
    maxDailyLimit: 50,
    usedToday: 7,
    usedThisHour: 2,
    usedTodayTotal: 7,
  };

  it('shows usage and limits, and saves a personal daily limit', () => {
    const onSettings = vi.fn();
    render(<AIApplyPacingPanel pacing={pacing} busy={false} onSettings={onSettings} />);
    expect(screen.getByText('7 of 25 today')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('7');
    expect(
      screen.getByText(/at most 6 an hour, 2 a day at one employer, and 90 s between/),
    ).toBeTruthy();
    const select = screen.getByLabelText('My daily limit') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).not.toContain('50');
    fireEvent.change(select, { target: { value: '10' } });
    expect(onSettings).toHaveBeenCalledWith({ dailyLimit: 10 });
  });

  it('counts every mode against a personal limit and keeps an odd saved value', () => {
    render(
      <AIApplyPacingPanel
        pacing={{ ...pacing, personalDaily: 12, dailyLimit: 12, usedToday: 5, usedTodayTotal: 11 }}
        busy={false}
        onSettings={vi.fn()}
      />,
    );
    expect(screen.getByText('11 of 12 today')).toBeTruthy();
    const select = screen.getByLabelText('My daily limit') as HTMLSelectElement;
    expect(select.value).toBe('12');
  });
});
