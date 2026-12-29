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

  it('lets users remove an older shared password', async () => {
    const onReload = renderPanel(overview({ sharedPasswordWeak: true }));

    expect(screen.getByText(/Previous shared password/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear it' }));

    expect(await screen.findByText(/get their own random password/)).toBeTruthy();
    expect(updateAIApplyCredentials).toHaveBeenCalledWith({ clearPassword: true });
    expect(onReload).toHaveBeenCalled();
  });

  it('saves the username independently of site credentials', async () => {
    renderPanel(overview({ hasCustomPassword: false }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit username' }));
    const input = screen.getByLabelText('Preferred portal username');
    fireEvent.change(input, { target: { value: 'alex.new' } });
    fireEvent.submit(input.closest('form')!);
    await vi.waitFor(() =>
      expect(updateAIApplyCredentials).toHaveBeenCalledWith({ username: 'alex.new' }),
    );
    expect(screen.queryByLabelText(/portal password/)).toBeNull();
  });

  it('asks the member to wait after too many password reveals', async () => {
    revealAIApplyDefaultPassword.mockRejectedValue(new ApiRequestError('rate limited', 429));
    renderPanel(overview({ sharedPasswordWeak: false }));

    fireEvent.click(screen.getByRole('button', { name: 'Show shared portal password' }));

    expect(await screen.findByText('Too many reveals. Try again later.')).toBeTruthy();
  });

  it('uses a unique password for each new account', () => {
    renderPanel(overview({ hasCustomPassword: false }));

    expect(screen.queryByText(/too short or too common/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear it' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit username' })).toBeTruthy();
  });
});
