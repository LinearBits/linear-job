/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { AIApplyOverview } from './aiApplyApi';

const updateAIApplyCredentials = vi.fn();
const revealAIApplyDefaultPassword = vi.fn();

vi.mock('./aiApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./aiApplyApi')>()),
  updateAIApplyCredentials: (...args: unknown[]) => updateAIApplyCredentials(...args),
  revealAIApplyDefaultPassword: () => revealAIApplyDefaultPassword(),
}));
vi.mock('./RejectionPatternsCard', () => ({ RejectionPatternsCard: () => null }));
vi.mock('./AIApplyBlockedMutesCard', () => ({ BlockedMutesCard: () => null }));
vi.mock('./AIApplyProvidersCard', () => ({ AIApplyProvidersCard: () => null }));

import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { AIApplySetupPanel } from './AIApplySetupPanel';

function overview(identity: Partial<AIApplyOverview['identity']>): AIApplyOverview {
  return {
    settings: {} as AIApplyOverview['settings'],
    identity: {
      email: 'alex@apply.example.test',
      username: 'alex.dev',
      inboxStatus: 'active',
      secretsReady: true,
      hasCustomPassword: true,
      ...identity,
    },
    runner: { connected: false },
    counts: {},
    runs: [],
    accounts: [],
    credits: { balance: 0, monthly: 0 },
    entitled: true,
    accountSites: ['Workday'],
  };
}

function renderPanel(data: AIApplyOverview, onReload = vi.fn()) {
  render(
    <MemoryRouter>
      <AIApplySetupPanel overview={data} onReload={onReload} />
    </MemoryRouter>,
  );
  return onReload;
}

describe('AI Apply shared portal password', () => {
  beforeEach(() => {
    updateAIApplyCredentials.mockReset().mockResolvedValue({});
  });

  it('asks for a stronger password or clearing a weak one', async () => {
    const onReload = renderPanel(overview({ sharedPasswordWeak: true }));

    expect(screen.getByText(/too short or too common/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear it' }));

    expect(await screen.findByText(/new random password for each site/)).toBeTruthy();
    expect(updateAIApplyCredentials).toHaveBeenCalledWith({ clearPassword: true });
    expect(onReload).toHaveBeenCalled();
  });

  it('refuses a password under 12 characters before it reaches the server', async () => {
    renderPanel(overview({ sharedPasswordWeak: true }));

    fireEvent.click(screen.getByRole('button', { name: 'Set a stronger password' }));
    const input = screen.getByPlaceholderText('At least 12 characters');
    expect(input.getAttribute('minLength')).toBe('12');
    fireEvent.change(input, { target: { value: 'hunter2hunt' } });
    fireEvent.submit(input.closest('form')!);

    expect(await screen.findByText('Password must be 12–200 characters.')).toBeTruthy();
    expect(updateAIApplyCredentials).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'Bluebird+Kettle+Orbit7' } });
    fireEvent.submit(input.closest('form')!);
    await vi.waitFor(() =>
      expect(updateAIApplyCredentials).toHaveBeenCalledWith({ password: 'Bluebird+Kettle+Orbit7' }),
    );
  });

  it('asks the member to wait after too many password reveals', async () => {
    revealAIApplyDefaultPassword.mockRejectedValue(new ApiRequestError('rate limited', 429));
    renderPanel(overview({ sharedPasswordWeak: false }));

    fireEvent.click(screen.getByRole('button', { name: 'Show shared portal password' }));

    expect(await screen.findByText('Too many reveals. Try again later.')).toBeTruthy();
  });

  it('says nothing about strength for a strong password', () => {
    renderPanel(overview({ sharedPasswordWeak: false }));

    expect(screen.queryByText(/too short or too common/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear it' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit username & password' })).toBeTruthy();
  });
});
