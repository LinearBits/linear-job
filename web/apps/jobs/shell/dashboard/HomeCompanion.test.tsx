/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompanionBridgeState } from '@jobs/shell/hub/shared/companionBridgeState';

const env = vi.hoisted(() => ({
  state: {} as Partial<CompanionBridgeState>,
  browser: 'supported',
  impersonating: false,
  setCaptureMode: vi.fn(),
  pair: vi.fn(),
}));
vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => ({ impersonating: env.impersonating }),
}));
vi.mock('@/platform/config/useSiteConfigFeatures', () => ({ useFeatureFlag: () => true }));
vi.mock('@jobs/shell/hub/shared/extensionStoreLinks', () => ({
  useCompanionBrowser: () => env.browser,
  useExtensionStoreLinks: () => [],
  storeLinkForThisBrowser: () => ({ href: 'https://store.example/companion' }),
}));
vi.mock('@jobs/shell/hub/shared/quickPairCompanion', () => ({
  CONFIRM_IN_COMPANION: 'Confirm in the window',
  quickPairCompanion: env.pair,
}));
vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({
  useCompanionBridge: () => ({
    state: env.state,
    pairBrowser: vi.fn(),
    setCaptureMode: env.setCaptureMode,
  }),
}));

import { HomeCompanion } from './HomeCompanion';

const CONNECTED: Partial<CompanionBridgeState> = {
  installed: true,
  connected: true,
  appBase: 'https://linearbits.example',
  capabilities: ['captureMode'],
  captureMode: 'manual',
  pairingPending: false,
  accountMismatch: false,
  needsReconnect: false,
};
const tree = () => (
  <MemoryRouter>
    <HomeCompanion />
  </MemoryRouter>
);

beforeEach(() => {
  vi.clearAllMocks();
  env.state = CONNECTED;
  env.browser = 'supported';
  env.impersonating = false;
  env.setCaptureMode.mockResolvedValue({ finishInChrome: false });
  env.pair.mockResolvedValue({ ok: true, reply: {} });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('HomeCompanion', () => {
  it('switches how opened jobs are added', async () => {
    env.setCaptureMode.mockResolvedValue({ finishInChrome: true });
    const view = render(tree());
    expect(screen.getByText(/Choose what Companion does/)).toBeTruthy();
    expect(screen.queryByRole('radio', { checked: true })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Ask me' }).tabIndex).toBe(0);
    fireEvent.click(screen.getByRole('radio', { name: 'Ask me' }));
    expect(env.setCaptureMode).toHaveBeenCalledWith('ask');
    await screen.findByText(/Finish in the tab that just opened/);
    fireEvent.click(screen.getByRole('radio', { name: 'Automatic' }));
    expect(env.setCaptureMode).toHaveBeenCalledWith('automatic');
    expect(await screen.findByText(/Finish in the tab that just opened/)).toBeTruthy();

    env.state = { ...CONNECTED, captureMode: 'automatic' };
    view.rerender(tree());
    expect(screen.getByText(/never added twice/)).toBeTruthy();
    expect(screen.queryByText(/Finish in the tab/)).toBeNull();
  });

  it('says why the switch did not work', async () => {
    env.setCaptureMode.mockRejectedValue(new Error('Job Companion did not answer in time.'));
    render(tree());
    fireEvent.click(screen.getByRole('radio', { name: 'Automatic' }));
    expect(await screen.findByText('Job Companion did not answer in time.')).toBeTruthy();
  });

  it('offers the store when Companion is missing', () => {
    env.state = { ...CONNECTED, installed: false, connected: false };
    render(tree());
    expect(screen.getByRole('link', { name: 'Get Job Companion' }).getAttribute('href')).toBe(
      'https://store.example/companion',
    );
    expect(screen.getByRole('button', { name: /Already installed\? Reload/ })).toBeTruthy();
  });

  it('lets the member start a waiting pairing again', async () => {
    env.state = { ...CONNECTED, connected: false, pairingPending: true };
    render(tree());
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    await waitFor(() =>
      expect(env.pair).toHaveBeenCalledWith(expect.objectContaining({ restart: true })),
    );
  });

  it('waits for Companion’s first answer before offering to connect it', async () => {
    vi.useFakeTimers();
    env.state = { ...CONNECTED, connected: false, appBase: null, capabilities: [] };
    render(tree());
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
    act(() => vi.advanceTimersByTime(4_000));
    vi.useRealTimers();
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(env.pair).toHaveBeenCalledOnce());
  });

  it('asks an older Companion to update', () => {
    env.state = { ...CONNECTED, capabilities: [], captureMode: null };
    render(tree());
    expect(screen.getByRole('link', { name: 'How to update' })).toBeTruthy();
  });

  it.each([
    ['another browser', () => (env.browser = 'unsupported')],
    ['an impersonating admin', () => (env.impersonating = true)],
  ])('stays out of the way for %s', (_who, arrange) => {
    arrange();
    const { container } = render(tree());
    expect(container.textContent).toBe('');
  });
});
