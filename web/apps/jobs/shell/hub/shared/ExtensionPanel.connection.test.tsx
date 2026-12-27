/**
 * @vitest-environment happy-dom
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));

const api = vi.hoisted(() => ({
  listExtensionDevices: vi.fn(),
  createExtensionDevice: vi.fn(),
  revokeExtensionDevice: vi.fn(),
  revokeOtherExtensionDevices: vi.fn(),
  createPairingCode: vi.fn(),
}));
vi.mock('./extensionApi', () => api);

const getApplicantProfile = vi.hoisted(() => vi.fn());
vi.mock('../auto-apply/autoApplyApi', () => ({ getApplicantProfile }));

const siteConfig = vi.hoisted(() => ({ jobs: undefined as unknown }));
vi.mock('@/platform/config/siteConfigContext', () => ({
  useSiteConfig: () => ({ config: { jobs: siteConfig.jobs } }),
}));

import { AuthContext, type AuthApi } from '@/platform/session/authContext';
import { announceAccountStateCleared } from '@/lib/session/accountStateCleared';
import { ExtensionPanel } from './ExtensionPanel';
import { DEFAULT_CHROME_EXTENSION_STORE_URL } from './extensionStoreLinks';

const SAFARI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';

function makeDevice(id: string, name: string) {
  return {
    id,
    name,
    lastUsedAt: '2026-12-14T10:00:00Z',
    expiresAt: '2027-06-01T00:00:00Z',
    createdAt: '2026-12-01T00:00:00Z',
    clientVersion: '0.9.0',
    clientBuild: 'store' as const,
  };
}

type Command = {
  type: string;
  requestId: string;
  bridgeId?: string;
  payload?: Record<string, unknown>;
};

/** A Companion in this Chrome: answers each bridge command with `reply`'s data. */
function companion(reply: (msg: Command) => Record<string, unknown> | undefined) {
  document.documentElement.dataset.linearJobCompanion = '0.9.0';
  const seen: Command[] = [];
  const onMessage = (event: MessageEvent) => {
    const msg = event.data as Command & { source?: string; channel?: string };
    if (msg?.source !== 'linearbits-web' || msg.channel !== 'linear-job-companion') return;
    seen.push(msg);
    const data = reply(msg);
    if (!data) return;
    window.postMessage(
      {
        source: 'linearbits-extension',
        channel: 'linear-job-companion',
        requestId: msg.requestId,
        type: msg.type,
        ok: true,
        data,
      },
      window.location.origin,
    );
  };
  window.addEventListener('message', onMessage);
  stops.push(() => window.removeEventListener('message', onMessage));
  return seen;
}

const stops: Array<() => void> = [];

function renderPanel(auth?: Partial<AuthApi>) {
  const wrap = (children: ReactNode) =>
    auth ? (
      <AuthContext.Provider value={auth as AuthApi}>{children}</AuthContext.Provider>
    ) : (
      children
    );
  return render(wrap(<ExtensionPanel />), { wrapper: MemoryRouter });
}

const PAIRED_PING = {
  installed: true,
  version: '0.9.0',
  connected: true,
  connectionId: 'device-1',
  capabilities: ['openJob', 'pairing-codes', 'connectionInfo'],
};

describe('ExtensionPanel connection state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    announceAccountStateCleared();
    siteConfig.jobs = undefined;
    api.listExtensionDevices.mockResolvedValue([]);
    getApplicantProfile.mockResolvedValue({
      profileId: 'p1',
      fullName: 'Alex Kim',
      email: 'alex@example.com',
      phone: '+1 555 0100',
      location: 'Remote',
      address: '',
      workAuthorized: true,
      needsSponsorship: false,
      willingToRelocate: null,
      salaryExpectation: '',
      linkedinUrl: '',
      githubUrl: '',
      portfolioUrl: '',
      gender: '',
      veteranStatus: '',
      disabilityStatus: '',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    });
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
  });

  afterEach(() => {
    cleanup();
    stops.splice(0).forEach((stop) => stop());
    delete document.documentElement.dataset.linearJobCompanion;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('marks this Chrome in the list and revokes every other browser', async () => {
    companion((msg) => (msg.type === 'ping' ? PAIRED_PING : undefined));
    api.listExtensionDevices.mockResolvedValue([
      makeDevice('device-1', 'This Chrome'),
      makeDevice('device-2', 'Old laptop'),
    ]);
    api.revokeOtherExtensionDevices.mockResolvedValue(1);
    renderPanel();

    expect(await screen.findByText('This browser')).toBeTruthy();
    expect(screen.getAllByText(/v0\.9\.0 · Chrome Web Store/).length).toBe(2);
    fireEvent.click(await screen.findByRole('button', { name: /Revoke other browsers/ }));

    expect(window.confirm).toHaveBeenCalled();
    await waitFor(() => expect(api.revokeOtherExtensionDevices).toHaveBeenCalledWith('device-1'));
    expect(await screen.findByText('Revoked 1 other browser.')).toBeTruthy();
    expect(screen.queryByText('Old laptop')).toBeNull();
    expect(screen.getByText('This Chrome')).toBeTruthy();
  });

  it('offers no "Revoke other browsers" to an impersonating admin', async () => {
    companion((msg) => (msg.type === 'ping' ? PAIRED_PING : undefined));
    api.listExtensionDevices.mockResolvedValue([
      makeDevice('device-1', 'This Chrome'),
      makeDevice('device-2', 'Old laptop'),
    ]);
    renderPanel({ impersonating: true });

    expect(await screen.findByText('This browser')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Revoke other browsers/ })).toBeNull();
  });

  it('asks to reconnect a Companion whose key stopped working, with a one-time code', async () => {
    const seen = companion((msg) => {
      if (msg.type === 'ping') return { ...PAIRED_PING, needsReconnect: true };
      if (msg.type === 'pair') return { paired: false, pendingConfirmation: true };
      return undefined;
    });
    api.createPairingCode.mockResolvedValue({
      code: 'ABCD-EFGH',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    renderPanel();

    expect(await screen.findByText('Job Companion needs to reconnect')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));

    await waitFor(() => expect(seen.some((msg) => msg.type === 'pair')).toBe(true));
    const pair = seen.find((msg) => msg.type === 'pair')!;
    expect(pair.payload).toMatchObject({ pairingCode: 'ABCD-EFGH' });
    expect(JSON.stringify(pair.payload)).not.toMatch(/token/i);
    expect(api.createExtensionDevice).not.toHaveBeenCalled();
    expect(
      (await screen.findAllByText(/Confirm in the Job Companion window/)).length,
    ).toBeGreaterThan(0);
  });

  it('waits on a pending pairing without a second code, then lists the browsers once it is confirmed', async () => {
    const profileId = '0c8b1a52-5d1e-4b6f-9a3c-2e7d4f6a8b90';
    const fingerprint = createHash('sha256')
      .update(`linear-jobs-account:${profileId}`)
      .digest('hex')
      .slice(0, 32);
    let confirmed = false;
    const seen = companion((msg) => {
      if (msg.type === 'ping') {
        return confirmed
          ? { ...PAIRED_PING, accountFingerprint: fingerprint }
          : { ...PAIRED_PING, connected: false, connectionId: null };
      }
      if (msg.type === 'pair') return { paired: false, pendingConfirmation: true };
      return undefined;
    });
    api.createPairingCode.mockResolvedValue({
      code: 'ABCD-EFGH',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    renderPanel({ userId: profileId, isAnonymous: false });

    const connect = await screen.findByRole('button', { name: 'Connect this browser' });
    fireEvent.click(connect);
    expect(
      (await screen.findAllByText(/Confirm in the Job Companion window/)).length,
    ).toBeGreaterThan(0);
    await waitFor(() => expect((connect as HTMLButtonElement).disabled).toBe(true));
    fireEvent.click(connect);
    expect(api.createPairingCode).toHaveBeenCalledTimes(1);
    const listsBefore = api.listExtensionDevices.mock.calls.length;

    // The member confirms; the Companion says so and the next ping reports this account.
    api.listExtensionDevices.mockResolvedValue([makeDevice('device-1', 'This Chrome')]);
    confirmed = true;
    window.postMessage(
      {
        source: 'linearbits-extension',
        channel: 'linear-job-companion',
        type: 'connectionChanged',
        bridgeId: seen[0]?.bridgeId,
      },
      window.location.origin,
    );

    expect(await screen.findByText('This browser')).toBeTruthy();
    expect(api.listExtensionDevices.mock.calls.length).toBeGreaterThan(listsBefore);
    expect(screen.queryByText(/Confirm in the Job Companion window/)).toBeNull();
  });

  it('starts a pairing again while an earlier one still waits', async () => {
    const seen = companion((msg) => {
      if (msg.type === 'ping') return { ...PAIRED_PING, connected: false, pairingPending: true };
      if (msg.type === 'pair') {
        return { paired: false, pendingConfirmation: true, pairingPending: true };
      }
      return undefined;
    });
    api.createPairingCode.mockResolvedValue({
      code: 'WXYZ-1234',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    renderPanel();

    fireEvent.click(await screen.findByRole('button', { name: 'Start again' }));
    await waitFor(() =>
      expect(seen.find((msg) => msg.type === 'pair')?.payload).toMatchObject({
        pairingCode: 'WXYZ-1234',
      }),
    );
  });

  it('has the Companion check its key once this browser is revoked', async () => {
    let revoked = false;
    const seen = companion((msg) => {
      if (msg.type === 'ping') return { ...PAIRED_PING, needsReconnect: revoked };
      if (msg.type === 'getTelemetry') {
        revoked = true;
        return { telemetry: {} };
      }
      return undefined;
    });
    api.listExtensionDevices.mockResolvedValue([makeDevice('device-1', 'This Chrome')]);
    api.revokeExtensionDevice.mockResolvedValue(undefined);
    renderPanel();

    await screen.findByText('This browser');
    fireEvent.click(screen.getByRole('button', { name: /^Revoke This Chrome/ }));
    expect(await screen.findByText('Job Companion needs to reconnect')).toBeTruthy();
    expect(seen.find((msg) => msg.type === 'getTelemetry')?.payload).toMatchObject({
      refresh: true,
    });
    expect(screen.queryByText(/Connected in this browser/)).toBeNull();
  });

  it('offers a reload beside Install, for an extension this page opened before', async () => {
    delete document.documentElement.dataset.linearJobCompanion;
    siteConfig.jobs = { extensionStores: { chrome: DEFAULT_CHROME_EXTENSION_STORE_URL } };
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    renderPanel();
    expect(await screen.findByRole('link', { name: /Install for Chrome/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Already installed? Reload this page' }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it('warns when this Chrome is paired with another account and offers no Side Panel', async () => {
    companion((msg) =>
      msg.type === 'ping' ? { ...PAIRED_PING, accountFingerprint: 'a'.repeat(32) } : undefined,
    );
    renderPanel({ userId: '5b0c6c7e-1f43-4d1e-9f7a-0d6a0c9b1e21', isAnonymous: false });

    expect(
      await screen.findByText('Chrome is paired with another Linear Jobs account'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Open Side Panel/i })).toBeNull();
    expect(screen.queryByText('This browser')).toBeNull();
  });

  it('offers Safari the bookmarklet and Email Apply instead of the Chrome Web Store', async () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(SAFARI_UA);
    siteConfig.jobs = { extensionStores: { chrome: DEFAULT_CHROME_EXTENSION_STORE_URL } };
    renderPanel();

    expect(await screen.findByText('Job Companion isn’t available in Safari')).toBeTruthy();
    expect(screen.getByText(/Chrome or Edge on a computer/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Connect another browser' })).toBeTruthy();
    const bookmarklet = await screen.findByText('Autofill bookmarklet');
    expect(bookmarklet.closest('a')?.getAttribute('href')).toMatch(/^javascript:/);
    expect(screen.getByText(/Email Apply/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Install for Chrome/i })).toBeNull();
  });

  it('offers manual applications on a phone without desktop install links or bookmarklets', async () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone) Mobile Safari/605.1.15',
    );
    siteConfig.jobs = { extensionStores: { chrome: DEFAULT_CHROME_EXTENSION_STORE_URL } };
    renderPanel();
    expect(
      await screen.findByText(/Job Companion isn’t available on this phone or tablet/),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Find roles' }).getAttribute('href')).toBe(
      '/jobs/search',
    );
    expect(screen.queryByRole('link', { name: /Install for/ })).toBeNull();
    expect(screen.queryByText('Autofill bookmarklet')).toBeNull();
    expect(getApplicantProfile).not.toHaveBeenCalled();
  });
});
