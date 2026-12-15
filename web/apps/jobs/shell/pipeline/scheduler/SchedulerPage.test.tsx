/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ flag: true, planOpen: true, signedIn: true }));
const prompt = vi.hoisted(() => vi.fn());

vi.mock('@/platform/config/useSiteConfigFeatures', () => ({
  useFeatureGate: () => () => state.flag,
}));
vi.mock('@/surfaces/learning/learn/premium/featurePlanLock', () => ({
  useFeaturePlanAccess: () => ({ open: state.planOpen, locked: !state.planOpen }),
}));
vi.mock('@/surfaces/learning/learn/premium/featurePlanAccess', () => ({
  useFeaturePlanPrompt: () => ({ locked: !state.planOpen, prompt, planName: 'Pro' }),
}));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => state.signedIn }));
vi.mock('@/surfaces/career/calendly/CalendlyPage', () => ({
  CalendlyPage: ({ embedded }: { embedded?: boolean }) => (
    <p>{embedded ? 'embedded scheduler' : 'standalone scheduler'}</p>
  ),
}));

import { SchedulerPage } from './SchedulerPage';

afterEach(() => {
  cleanup();
  prompt.mockReset();
  state.flag = true;
  state.planOpen = true;
  state.signedIn = true;
});

describe('SchedulerPage', () => {
  it('embeds the scheduler while the plan grants it, Free booking link included', async () => {
    render(<SchedulerPage />);
    expect(await screen.findByText('embedded scheduler')).toBeTruthy();
  });

  it('explains the plan wall and offers the upgrade', () => {
    state.planOpen = false;
    render(<SchedulerPage />);
    expect(screen.getByText('Scheduling isn’t open on your plan')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade to Pro' }));
    expect(prompt).toHaveBeenCalledOnce();
  });

  it('asks a guest to sign in rather than upgrade', () => {
    state.planOpen = false;
    state.signedIn = false;
    render(<SchedulerPage />);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  });

  it('says scheduling is off, not plan-locked, while the flag is off', () => {
    state.flag = false;
    render(<SchedulerPage />);
    expect(screen.queryByText('embedded scheduler')).toBeNull();
    expect(screen.getByText('Scheduling is turned off right now')).toBeTruthy();
    expect(screen.queryByText('Scheduling isn’t open on your plan')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
