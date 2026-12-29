/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@jobs/hooks/useSignedIn', () => ({
  useSignedIn: () => true,
}));

const mockGetCredits = vi.fn();

vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  getCredits: (...args: unknown[]) => mockGetCredits(...args),
}));

import { CreditsMenuItem, CreditsWidget } from './CreditsWidget';
import { notifyCreditsChanged } from './creditsSignal';

function credits(overrides: Record<string, unknown> = {}) {
  return { balance: 5, unlimited: false, monthlyAllowance: 10, ledger: [], ...overrides };
}

describe('CreditsWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCredits.mockResolvedValue(credits());
  });

  afterEach(() => cleanup());

  it('shows the one-time AI Apply trial separately from email credits', async () => {
    mockGetCredits.mockResolvedValue(
      credits({
        aiApplyTrial: { limit: 5, balance: 3, reserved: 1, availableBalance: 2 },
      }),
    );
    render(<CreditsWidget />);
    fireEvent.click(await screen.findByRole('button', { name: 'Application credits: 5 left' }));
    expect(screen.getByText(/AI Apply trial · 2 of 5 left · 1 held/)).toBeTruthy();
    expect(screen.getByText(/One credit per email application/)).toBeTruthy();
  });

  it('shows the Jobs ledger balance and explains it, with nothing to buy', async () => {
    render(<CreditsWidget />);

    const badge = await screen.findByRole('button', { name: 'Application credits: 5 left' });
    fireEvent.click(badge);

    expect(screen.getByText('5 application credits left')).toBeTruthy();
    expect(screen.getByText(/Your plan adds 10 each month, next on/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Compare plans' }).getAttribute('href')).toBe(
      '/pricing',
    );
    expect(screen.queryByRole('button', { name: /buy|purchase|checkout/i })).toBeNull();
  });

  it('shows ∞ for unlimited accounts', async () => {
    mockGetCredits.mockResolvedValue(
      credits({ unlimited: true, balance: Number.POSITIVE_INFINITY, monthlyAllowance: null }),
    );
    render(<CreditsWidget />);

    const badge = await screen.findByRole('button', { name: 'Application credits: unlimited' });
    expect(badge.textContent).toContain('∞');
    fireEvent.click(badge);
    expect(screen.getByText('Unlimited application credits')).toBeTruthy();
  });

  it('lists recent ledger activity with readable reasons', async () => {
    mockGetCredits.mockResolvedValue(
      credits({
        balance: 4,
        ledger: [
          { id: 1, delta: -1, reason: 'assisted_apply', createdAt: new Date().toISOString() },
        ],
      }),
    );
    render(<CreditsWidget />);
    fireEvent.click(await screen.findByRole('button', { name: 'Application credits: 4 left' }));

    expect(screen.getByText('Assisted apply')).toBeTruthy();
    // A real minus sign, in tabular figures.
    expect(screen.getByText('−1')).toBeTruthy();
  });

  it('formats large balances and gives ledger amounts room to render', async () => {
    mockGetCredits.mockResolvedValue(
      credits({
        balance: 2_000_003,
        ledger: [
          { id: 1, delta: 999_999, reason: 'monthly_grant', createdAt: new Date().toISOString() },
        ],
      }),
    );
    render(<CreditsWidget />);
    const balance = (2_000_003).toLocaleString();
    fireEvent.click(
      await screen.findByRole('button', { name: `Application credits: ${balance} left` }),
    );
    expect(screen.getByText(`${balance} application credits left`)).toBeTruthy();
    const amount = screen.getByText(`+${(999_999).toLocaleString()}`);
    expect(amount.classList.contains('shrink-0')).toBe(true);
    expect(amount.classList.contains('w-8')).toBe(false);
  });

  it('shows a dash and a retry when the balance cannot be read', async () => {
    mockGetCredits.mockRejectedValueOnce(new Error('down'));
    render(<CreditsWidget />);

    const badge = await screen.findByRole('button', {
      name: 'Application credits: could not load',
    });
    expect(badge.textContent).toContain('—');
    fireEvent.click(badge);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('button', { name: 'Application credits: 5 left' })).toBeTruthy();
  });

  it('re-reads the balance after a credit-spending action', async () => {
    render(<CreditsWidget />);
    await screen.findByRole('button', { name: 'Application credits: 5 left' });

    mockGetCredits.mockResolvedValue(credits({ balance: 4 }));
    act(() => notifyCreditsChanged());

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Application credits: 4 left' })).toBeTruthy(),
    );
    expect(mockGetCredits).toHaveBeenCalledTimes(2);
  });

  it('names AI Apply spends and never echoes an unknown reason', async () => {
    mockGetCredits.mockResolvedValue(
      credits({
        balance: 4,
        ledger: [
          { id: 1, delta: -1, reason: 'ai_apply', createdAt: new Date().toISOString() },
          {
            id: 2,
            delta: 2,
            reason: 'admin_adjustment',
            createdAt: new Date().toISOString(),
          },
        ],
      }),
    );
    render(<CreditsWidget />);
    fireEvent.click(await screen.findByRole('button', { name: 'Application credits: 4 left' }));
    expect(screen.getByText('AI Apply sent an application')).toBeTruthy();
    expect(screen.getByText('Added by support')).toBeTruthy();
    expect(screen.queryByText(/admin_adjustment/)).toBeNull();
  });

  it('spells the balance out next to the count', async () => {
    render(<CreditsWidget />);
    const badge = await screen.findByRole('button', { name: 'Application credits: 5 left' });
    expect(badge.textContent).toBe('5credits');
    expect(badge.getAttribute('title')).toMatch(/AI Apply or email/);
  });

  it('shows available credits and keeps the balance visible if activity is unavailable', async () => {
    mockGetCredits.mockResolvedValue(
      credits({ availableBalance: 0, reserved: 5, ledgerUnavailable: true, monthlyAllowance: 0 }),
    );
    render(<CreditsWidget />);
    fireEvent.click(await screen.findByRole('button', { name: 'Application credits: 0 left' }));
    expect(screen.getByText('AI Apply runs in progress are holding 5 of your 5.')).toBeTruthy();
    expect(screen.getByText('Your plan has no monthly refill.')).toBeTruthy();
    expect(screen.getByText('Recent activity could not be loaded.')).toBeTruthy();
    expect(screen.queryByText(/next on/)).toBeNull();
  });

  it('refreshes on tab focus and changes from another tab', async () => {
    render(<CreditsWidget />);
    await screen.findByRole('button', { name: 'Application credits: 5 left' });
    mockGetCredits.mockResolvedValue(credits({ balance: 4 }));
    fireEvent(window, new Event('focus'));
    await screen.findByRole('button', { name: 'Application credits: 4 left' });
    mockGetCredits.mockResolvedValue(credits({ balance: 3 }));
    fireEvent(window, new StorageEvent('storage', { key: 'linearbits:jobs:credits-changed' }));
    await screen.findByRole('button', { name: 'Application credits: 3 left' });
  });

  it('refreshes a mounted badge at the UTC refill boundary', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-11-30T23:59:55Z'));
      mockGetCredits.mockResolvedValue(credits({ balance: 0 }));
      await act(async () => {
        render(<CreditsWidget />);
      });
      expect(screen.getByRole('button', { name: 'Application credits: 0 left' })).toBeTruthy();
      mockGetCredits.mockResolvedValue(credits({ balance: 10 }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(screen.getByRole('button', { name: 'Application credits: 10 left' })).toBeTruthy();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it('shows the spendable balance as a menu row that leads to the plans', async () => {
    mockGetCredits.mockResolvedValue(credits({ balance: 9, availableBalance: 4 }));
    render(<CreditsMenuItem close={() => {}} />);

    expect(await screen.findByText('4 left · one per application sent')).toBeTruthy();
    expect(screen.getByRole('link').getAttribute('href')).toBe('/pricing');
  });
});
