/**
 * @vitest-environment happy-dom
 */
import { createHash } from 'node:crypto';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthApi } from '@/platform/session/authContext';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { computeAccountFingerprint } from './accountFingerprint';
import {
  COMPANION_ACCOUNT_UNCHECKED,
  COMPANION_CHANNEL,
  COMPANION_OTHER_ACCOUNT,
  PAIRING_CONFIRM_TTL_MS,
  companionPairingPending,
  onCompanionApplicationsChanged,
  useCompanionBridge,
} from './useCompanionBridge';

const PROFILE_ID = '5b0c6c7e-1f43-4d1e-9f7a-0d6a0c9b1e21';
const FINGERPRINT = createHash('sha256')
  .update(`linear-jobs-account:${PROFILE_ID}`)
  .digest('hex')
  .slice(0, 32);
const OTHER_FINGERPRINT = 'a'.repeat(32);

afterEach(() => {
  delete document.documentElement.dataset.linearJobCompanion;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function signedInAs(userId: string) {
  return function SignedIn({ children }: { children: ReactNode }) {
    return (
      <AuthContext.Provider value={{ userId, isAnonymous: false } as AuthApi}>
        {children}
      </AuthContext.Provider>
    );
  };
}
const signedIn = signedInAs(PROFILE_ID);

function fromExtension(body: Record<string, unknown>) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: window.location.origin,
        data: { source: 'linearbits-extension', channel: COMPANION_CHANNEL, ...body },
      }),
    );
  });
}

type Posted = { type: string; requestId: string; payload: Record<string, unknown> };

function posted(post: { mock: { calls: unknown[][] } }, type: string): Posted[] {
  return post.mock.calls.map((call) => call[0] as Posted).filter((msg) => msg.type === type);
}

function answer(
  post: { mock: { calls: unknown[][] } },
  type: string,
  data: Record<string, unknown>,
) {
  const request = posted(post, type).at(-1);
  if (!request) throw new Error(`no ${type} command was posted`);
  fromExtension({ requestId: request.requestId, type, ok: true, data });
}

/** Lets the WebCrypto digest and the commands waiting on it settle. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

describe('account fingerprint', () => {
  it('matches the server: the first 32 hex characters of SHA-256 over the profile id', async () => {
    await expect(computeAccountFingerprint(PROFILE_ID)).resolves.toBe(FINGERPRINT);
    await expect(computeAccountFingerprint('')).resolves.toBeNull();
  });
});

describe('useCompanionBridge account binding', () => {
  it('sends the signed-in account’s fingerprint with every runner command, and only those', async () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge(), { wrapper: signedIn });
    answer(post, 'ping', { connected: true, accountFingerprint: FINGERPRINT });
    await settle();

    const pending = [
      result.current.runAiApplyNow(),
      result.current.setAiApplyRunner(true),
      result.current.focusRunTab('run-1'),
      result.current.getTelemetry(),
      result.current.getRunSnapshot('run-1'),
      result.current.openJob('https://jobs.example.com/1'),
    ].map((command) => Promise.resolve(command).catch(() => undefined));
    await settle();

    for (const type of [
      'runAiApplyNow',
      'setAiApplyRunner',
      'focusRunTab',
      'getTelemetry',
      'getRunSnapshot',
    ]) {
      expect(posted(post, type).at(-1)?.payload.accountFingerprint).toBe(FINGERPRINT);
    }
    expect(posted(post, 'openJob').at(-1)?.payload).not.toHaveProperty('accountFingerprint');
    expect(result.current.state.accountMismatch).toBe(false);
    unmount();
    await Promise.all(pending);
  });

  it('marks a Companion paired with another account and sends it nothing but ping and pair', async () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge(), { wrapper: signedIn });
    answer(post, 'ping', { connected: true, accountFingerprint: OTHER_FINGERPRINT });
    await settle();

    expect(result.current.state.accountMismatch).toBe(true);
    await expect(result.current.runAiApplyNow()).rejects.toThrow(COMPANION_OTHER_ACCOUNT);
    await expect(result.current.openJob('https://jobs.example.com/1')).resolves.toBe(false);
    await expect(result.current.listJobTabs()).rejects.toThrow(COMPANION_OTHER_ACCOUNT);
    expect(posted(post, 'runAiApplyNow')).toHaveLength(0);
    expect(posted(post, 'openJob')).toHaveLength(0);

    const pairing = result.current.pairBrowser({ pairingCode: 'ABCD-EFGH' });
    answer(post, 'pair', { paired: true, connected: true, accountFingerprint: FINGERPRINT });
    await act(async () => pairing);
    expect(result.current.state.accountMismatch).toBe(false);
    unmount();
  });

  it('sends nothing but ping and pair when this browser cannot compute the account fingerprint', async () => {
    vi.stubGlobal('crypto', {});
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const listener = vi.fn();
    const stop = onCompanionApplicationsChanged(listener);
    const { result, unmount } = renderHook(() => useCompanionBridge(), {
      wrapper: signedInAs('7d1f0c1e-2b4a-4c5d-8e6f-1a2b3c4d5e6f'),
    });
    answer(post, 'ping', {
      connected: true,
      accountFingerprint: OTHER_FINGERPRINT,
      capabilities: ['openJob', 'fastTrack', 'applicationsChanged', 'scanTabJobs', 'importJobs'],
    });
    await settle();

    await expect(
      result.current.importJobs([{ url: 'https://jobs.example.com/1' }]),
    ).rejects.toThrow(COMPANION_ACCOUNT_UNCHECKED);
    await expect(result.current.scanTabJobs(3)).rejects.toThrow(COMPANION_ACCOUNT_UNCHECKED);
    await expect(result.current.runAiApplyNow()).rejects.toThrow(COMPANION_ACCOUNT_UNCHECKED);
    vi.spyOn(window, 'open').mockImplementation(() => null);
    await expect(
      result.current.openJob('https://jobs.example.com/1', {
        applicationId: 'app-1',
        title: 'Engineer',
        company: 'Acme',
      }),
    ).resolves.toBe(false);
    act(() => notifyApplicationsChanged(['app-1']));
    fromExtension({ type: 'applicationsChanged', ids: ['app-2'] });
    await settle();
    expect(listener).not.toHaveBeenCalled();
    expect(new Set(post.mock.calls.map((call) => (call[0] as Posted).type))).toEqual(
      new Set(['ping']),
    );

    const pairing = result.current.pairBrowser({ pairingCode: 'ABCD-EFGH' });
    expect(posted(post, 'pair')).toHaveLength(1);
    answer(post, 'pair', { paired: true, connected: true });
    await act(async () => pairing);
    stop();
    unmount();
  });

  it('pairs with a code, waits for confirmation in the Companion, then takes a ping for this account as paired', async () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge(), { wrapper: signedIn });
    answer(post, 'ping', { connected: false, capabilities: ['pairing-codes'] });
    await settle();

    const pairing = result.current.pairBrowser({ pairingCode: 'ABCD-EFGH', deviceName: 'Work' });
    const request = posted(post, 'pair').at(-1)!;
    expect(request.payload).toEqual({
      pairingCode: 'ABCD-EFGH',
      apiBase: expect.any(String),
      appBase: window.location.origin + '/jobs',
      deviceName: 'Work',
    });
    expect(JSON.stringify(request.payload)).not.toMatch(/token/i);
    answer(post, 'pair', { ok: true, paired: false, pendingConfirmation: true, connected: false });
    await act(async () => pairing);
    expect(result.current.state).toMatchObject({ pairingPending: true, connected: false });

    // The Companion says the member decided; the page checks again.
    fromExtension({ type: 'connectionChanged' });
    answer(post, 'ping', { connected: true, accountFingerprint: FINGERPRINT });
    await settle();
    expect(result.current.state).toMatchObject({
      pairingPending: false,
      connected: true,
      accountMismatch: false,
    });
    unmount();
  });

  it('stops waiting for a confirmation the Companion has dropped', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge(), { wrapper: signedIn });
    const pairing = result.current.pairBrowser({ pairingCode: 'ABCD-EFGH' });
    answer(post, 'pair', { paired: false, pendingConfirmation: true });
    await act(async () => pairing);
    expect(result.current.state.pairingPending).toBe(true);

    await act(async () => vi.advanceTimersByTimeAsync(PAIRING_CONFIRM_TTL_MS + 15_000));
    answer(post, 'ping', { connected: false });
    await settle();
    expect(result.current.state.pairingPending).toBe(false);
    unmount();
  });

  it('takes the Companion’s word on whether a pairing still waits', async () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge(), { wrapper: signedIn });
    const connected = { connected: true, accountFingerprint: FINGERPRINT };
    answer(post, 'ping', { ...connected, pairingPending: false });
    await settle();
    expect(companionPairingPending()).toBe(false);

    // Confirming a new key on a Chrome that already works for this account.
    const pairing = result.current.pairBrowser({ pairingCode: 'ABCD-EFGH' });
    answer(post, 'pair', { paired: false, pendingConfirmation: true, pairingPending: true });
    await act(async () => pairing);
    expect(result.current.state).toMatchObject({ pairingPending: true, connected: true });
    expect(companionPairingPending()).toBe(true);

    // The member closed the window: the Companion says so and its next answer ends the wait.
    fromExtension({ type: 'connectionChanged' });
    answer(post, 'ping', { ...connected, pairingPending: false });
    await settle();
    expect(result.current.state).toMatchObject({ pairingPending: false, connected: true });
    unmount();
  });

  it('keeps listening on a page that stays mounted while the account changes', async () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());
    answer(post, 'ping', { connected: false });
    await settle();
    const before = posted(post, 'ping').length;

    act(() => currentAppRuntime().resetAccountState());
    expect(posted(post, 'ping').length).toBe(before + 1);
    answer(post, 'ping', { connected: true });
    await settle();
    expect(result.current.state).toMatchObject({ installed: true, connected: true });
    unmount();
  });

  it('never posts a token to a Companion that pairs with codes', async () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());
    answer(post, 'ping', { capabilities: ['openJob', 'pairing-codes'] });

    await expect(result.current.pairBrowser({ token: 'ljx_secret' })).rejects.toThrow(
      /one-time code/,
    );
    expect(posted(post, 'pair')).toHaveLength(0);
    unmount();
  });

  it('reads this Chrome’s connection id and a lost connection from the ping', () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useCompanionBridge());
    answer(post, 'ping', {
      connected: true,
      connectionId: 'conn-1',
      needsReconnect: true,
      accountFingerprint: 'not-hex',
      version: '0.9.0',
    });
    expect(result.current.state).toMatchObject({
      connectionId: 'conn-1',
      needsReconnect: true,
      accountFingerprint: null,
    });
    unmount();
  });
});

describe('useCompanionBridge application changes', () => {
  it('hands the Companion’s changed application ids to subscribers', () => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const listener = vi.fn();
    const runtime = createTestRuntime();
    const stop = onCompanionApplicationsChanged(listener, runtime);
    fromExtension({ type: 'applicationsChanged', ids: ['app-1', 'app-2', 'app-1', 7, ''] });
    expect(listener).toHaveBeenCalledWith(['app-1', 'app-2']);
    stop();
    fromExtension({ type: 'applicationsChanged', ids: ['app-3'] });
    expect(listener).toHaveBeenCalledOnce();
  });

  it('tells a Companion that tracks changes which applications the web changed', () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { unmount } = renderHook(() => useCompanionBridge());
    answer(post, 'ping', { connected: true, capabilities: ['applicationsChanged'] });

    act(() => notifyApplicationsChanged(['app-9']));
    act(() => notifyApplicationsChanged());
    expect(posted(post, 'applicationsChanged').map((msg) => msg.payload)).toEqual([
      { ids: ['app-9'] },
    ]);
    unmount();
  });

  it('sends nothing to a Companion that predates change tracking', () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { unmount } = renderHook(() => useCompanionBridge());
    answer(post, 'ping', { connected: true, capabilities: ['openJob'] });

    act(() => notifyApplicationsChanged(['app-9']));
    expect(posted(post, 'applicationsChanged')).toHaveLength(0);
    unmount();
  });
});
