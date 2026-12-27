/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { announceAccountStateCleared } from '@/lib/session/accountStateCleared';

const createExtensionDevice = vi.fn();
const revokeExtensionDevice = vi.fn();
const createPairingCode = vi.fn();

vi.mock('./extensionApi', () => ({
  createExtensionDevice: (...args: unknown[]) => createExtensionDevice(...args),
  revokeExtensionDevice: (...args: unknown[]) => revokeExtensionDevice(...args),
  createPairingCode: (...args: unknown[]) => createPairingCode(...args),
}));

import * as bridgeModule from './useCompanionBridge';
import {
  CLICK_AGAIN_TO_PAIR,
  CONFIRM_IN_COMPANION,
  allowAiApplyOnThisChrome,
  forgetHeldKey,
  quickPairCompanion,
} from './quickPairCompanion';
import { COMPANION_BRIDGE_CLOSED, COMPANION_NO_REPLY } from './useCompanionBridge';

const device = {
  id: 'device-1',
  name: 'This Chrome',
  lastUsedAt: null,
  expiresAt: '2027-06-01T00:00:00Z',
  createdAt: '2026-12-01T00:00:00Z',
};

function clickActive(isActive: boolean) {
  vi.stubGlobal('navigator', { userActivation: { isActive } });
}

let runtime = createTestRuntime();

afterEach(() => {
  vi.unstubAllGlobals();
  announceAccountStateCleared();
  runtime.resetAccountState();
  runtime = createTestRuntime();
});

describe('quickPairCompanion', () => {
  beforeEach(() => {
    createExtensionDevice.mockReset().mockResolvedValue({ device, token: 'ljx_secret' });
    revokeExtensionDevice.mockReset().mockResolvedValue(undefined);
  });

  it('mints an AI Apply key only when asked', async () => {
    const pairBrowser = vi.fn().mockResolvedValue({});

    await quickPairCompanion({ pairBrowser, runtime });
    await quickPairCompanion({ pairBrowser, aiApply: true, runtime });

    expect(createExtensionDevice.mock.calls).toEqual([
      ['This Chrome'],
      ['This Chrome', { aiApply: true }],
    ]);
    expect(pairBrowser).toHaveBeenLastCalledWith({
      token: 'ljx_secret',
      deviceName: 'This Chrome',
    });
  });

  it('keeps the key for the next click when Chrome asks for a real click', async () => {
    const pairBrowser = vi
      .fn()
      .mockRejectedValueOnce(new Error('Click the button again to confirm.'))
      .mockResolvedValue({ connected: true });

    await expect(quickPairCompanion({ pairBrowser, aiApply: true, runtime })).resolves.toEqual({
      ok: false,
      error: 'Click the button again to confirm.',
      clickAgain: true,
      device,
    });
    await expect(quickPairCompanion({ pairBrowser, aiApply: true, runtime })).resolves.toEqual({
      ok: true,
      device,
      reply: { connected: true },
    });
    expect(createExtensionDevice).toHaveBeenCalledOnce();
    expect(pairBrowser).toHaveBeenCalledTimes(2);
    expect(revokeExtensionDevice).not.toHaveBeenCalled();
  });

  it('does not post a pairing the click no longer covers, and sends it on the next click', async () => {
    const pairBrowser = vi.fn().mockResolvedValue({});
    createExtensionDevice.mockImplementationOnce(async () => {
      clickActive(false);
      return { device, token: 'ljx_secret' };
    });

    await expect(quickPairCompanion({ pairBrowser, runtime })).resolves.toEqual({
      ok: false,
      error: CLICK_AGAIN_TO_PAIR,
      clickAgain: true,
      device,
    });
    expect(pairBrowser).not.toHaveBeenCalled();

    clickActive(true);
    await expect(quickPairCompanion({ pairBrowser, runtime })).resolves.toMatchObject({ ok: true });
    expect(createExtensionDevice).toHaveBeenCalledOnce();
    expect(pairBrowser).toHaveBeenCalledWith({ token: 'ljx_secret', deviceName: 'This Chrome' });
  });

  it('sends the same key again after Chrome did not answer, since it may have saved it', async () => {
    const pairBrowser = vi
      .fn()
      .mockRejectedValueOnce(new Error(COMPANION_NO_REPLY))
      .mockRejectedValueOnce(new Error('Companion is already connected to another workspace.'));

    await expect(quickPairCompanion({ pairBrowser, runtime })).resolves.toMatchObject({
      ok: false,
      clickAgain: true,
    });
    await quickPairCompanion({ pairBrowser, runtime });
    expect(createExtensionDevice).toHaveBeenCalledOnce();
    expect(pairBrowser.mock.calls.map(([arg]) => arg.token)).toEqual(['ljx_secret', 'ljx_secret']);
    expect(revokeExtensionDevice).not.toHaveBeenCalled();
  });

  it('keeps the key, unrevoked, when the page stopped listening before Chrome answered', async () => {
    const pairBrowser = vi
      .fn()
      .mockRejectedValueOnce(new Error(COMPANION_BRIDGE_CLOSED))
      .mockRejectedValueOnce(new Error('Unknown command'));

    await expect(quickPairCompanion({ pairBrowser, runtime })).resolves.toMatchObject({
      ok: false,
      clickAgain: true,
      device,
    });
    expect(revokeExtensionDevice).not.toHaveBeenCalled();
    // Chrome may have saved it: even a later refusal does not revoke it.
    await quickPairCompanion({ pairBrowser, runtime });
    expect(pairBrowser.mock.calls.map(([arg]) => arg.token)).toEqual(['ljx_secret', 'ljx_secret']);
    expect(revokeExtensionDevice).not.toHaveBeenCalled();
  });

  it('mints a new key once the held key was revoked', async () => {
    clickActive(false);
    await expect(quickPairCompanion({ pairBrowser: vi.fn(), runtime })).resolves.toMatchObject({
      clickAgain: true,
    });

    forgetHeldKey('device-1', runtime);
    clickActive(true);
    createExtensionDevice.mockResolvedValueOnce({ device, token: 'ljx_fresh' });
    const pairBrowser = vi.fn().mockResolvedValue({});
    await quickPairCompanion({ pairBrowser, runtime });

    expect(createExtensionDevice).toHaveBeenCalledTimes(2);
    expect(pairBrowser).toHaveBeenCalledWith({ token: 'ljx_fresh', deviceName: 'This Chrome' });
  });

  it('revokes a key nobody saved when Chrome refuses it outright', async () => {
    const pairBrowser = vi.fn().mockRejectedValue(new Error('Unknown command'));

    await expect(quickPairCompanion({ pairBrowser })).resolves.toEqual({
      ok: false,
      error: 'Unknown command',
    });
    expect(revokeExtensionDevice).toHaveBeenCalledWith('device-1');
  });

  it('does not hand a held key to another scope or another account', async () => {
    const pairBrowser = vi
      .fn()
      .mockRejectedValueOnce(new Error('Click the button again to confirm.'));
    await quickPairCompanion({ pairBrowser, runtime });
    pairBrowser.mockResolvedValue({});
    await quickPairCompanion({ pairBrowser, aiApply: true, runtime });
    expect(revokeExtensionDevice).toHaveBeenCalledWith('device-1');
    expect(createExtensionDevice).toHaveBeenCalledTimes(2);

    pairBrowser.mockRejectedValueOnce(new Error('Click the button again to confirm.'));
    await quickPairCompanion({ pairBrowser, runtime });
    announceAccountStateCleared();
    await quickPairCompanion({ pairBrowser, runtime });
    expect(createExtensionDevice).toHaveBeenCalledTimes(4);
  });
});

describe('allowAiApplyOnThisChrome', () => {
  beforeEach(() => {
    createExtensionDevice.mockReset().mockResolvedValue({ device, token: 'ljx_secret' });
    revokeExtensionDevice.mockReset().mockResolvedValue(undefined);
  });

  it('re-pairs with an AI Apply key, then turns the runner on', async () => {
    const order: string[] = [];
    const pairBrowser = vi.fn(async () => void order.push('pair'));
    const setAiApplyRunner = vi.fn(async (on: boolean) => void order.push(`runner:${on}`));

    await expect(allowAiApplyOnThisChrome({ pairBrowser, setAiApplyRunner })).resolves.toEqual({
      ok: true,
    });
    expect(createExtensionDevice).toHaveBeenCalledWith('This Chrome', { aiApply: true });
    expect(order).toEqual(['pair', 'runner:true']);
  });

  it('keeps the new key when Chrome refuses to turn the runner on, so the next click only retries that', async () => {
    const pairBrowser = vi.fn().mockResolvedValue({});
    const setAiApplyRunner = vi
      .fn()
      .mockRejectedValueOnce(new Error('Click the button again to confirm'))
      .mockResolvedValue({});

    await expect(allowAiApplyOnThisChrome({ pairBrowser, setAiApplyRunner })).resolves.toEqual({
      ok: false,
      paired: true,
      error: 'Click the button again to confirm',
    });
    await expect(
      allowAiApplyOnThisChrome({ pairBrowser, setAiApplyRunner, paired: true }),
    ).resolves.toEqual({ ok: true });
    expect(createExtensionDevice).toHaveBeenCalledOnce();
    expect(revokeExtensionDevice).not.toHaveBeenCalled();
  });

  it('does not turn the runner on when pairing fails, and the next click sends the same key', async () => {
    const pairBrowser = vi
      .fn()
      .mockRejectedValueOnce(new Error(COMPANION_NO_REPLY))
      .mockResolvedValue({});
    const setAiApplyRunner = vi.fn().mockResolvedValue({});

    await expect(
      allowAiApplyOnThisChrome({ pairBrowser, setAiApplyRunner, runtime }),
    ).resolves.toEqual({
      ok: false,
      paired: false,
      error: 'Chrome did not answer in time. Click again to finish connecting it.',
    });
    expect(setAiApplyRunner).not.toHaveBeenCalled();
    await expect(
      allowAiApplyOnThisChrome({ pairBrowser, setAiApplyRunner, runtime }),
    ).resolves.toEqual({
      ok: true,
    });
    expect(createExtensionDevice).toHaveBeenCalledOnce();
  });

  it('skips turning the runner on when pairing already turned it on', async () => {
    const pairBrowser = vi.fn().mockResolvedValue({ connected: true, aiApplyEnabled: true });
    const setAiApplyRunner = vi.fn();

    await expect(allowAiApplyOnThisChrome({ pairBrowser, setAiApplyRunner })).resolves.toEqual({
      ok: true,
    });
    expect(setAiApplyRunner).not.toHaveBeenCalled();
  });
});

describe('quickPairCompanion while a pairing waits for the member', () => {
  it('reports a key the Companion asks the member to confirm as pending', async () => {
    createExtensionDevice.mockReset().mockResolvedValue({
      token: 'ljx_fresh',
      device: { id: 'device-9', name: 'This Chrome' },
    });
    const pairBrowser = vi.fn().mockResolvedValue({ paired: false, pendingConfirmation: true });
    await expect(quickPairCompanion({ pairBrowser })).resolves.toMatchObject({
      ok: true,
      pending: true,
    });
  });

  it('starts no second pairing while the Companion window is still asking', async () => {
    const pending = vi.spyOn(bridgeModule, 'companionPairingPending').mockReturnValue(true);
    createExtensionDevice.mockClear();
    createPairingCode.mockClear();
    const pairBrowser = vi.fn();
    await expect(quickPairCompanion({ pairBrowser })).resolves.toEqual({
      ok: true,
      pending: true,
      reply: null,
    });
    expect(pairBrowser).not.toHaveBeenCalled();
    expect(createExtensionDevice).not.toHaveBeenCalled();
    expect(createPairingCode).not.toHaveBeenCalled();

    // "Start again" replaces the one that waits.
    createExtensionDevice.mockResolvedValue({
      token: 'ljx_again',
      device: { id: 'device-10', name: 'This Chrome' },
    });
    pairBrowser.mockResolvedValue({ paired: false, pendingConfirmation: true });
    await quickPairCompanion({ pairBrowser, restart: true });
    expect(pairBrowser).toHaveBeenCalledOnce();
    pending.mockRestore();
  });
});

describe('quickPairCompanion with a Companion that takes pairing codes', () => {
  const inAMinute = () => new Date(Date.now() + 60_000).toISOString();

  beforeEach(() => {
    // 0.9.0 announces pairing codes; before its first ping the version says so.
    document.documentElement.dataset.linearJobCompanion = '0.9.0';
    createExtensionDevice.mockReset();
    revokeExtensionDevice.mockReset();
    createPairingCode
      .mockReset()
      .mockImplementation(async () => ({ code: 'ABCD-EFGH', expiresAt: inAMinute() }));
  });

  afterEach(() => {
    delete document.documentElement.dataset.linearJobCompanion;
  });

  it('sends a one-time code and never a token', async () => {
    const pairBrowser = vi.fn().mockResolvedValue({ paired: true, connected: true });

    await expect(quickPairCompanion({ pairBrowser, aiApply: true })).resolves.toEqual({
      ok: true,
      reply: { paired: true, connected: true },
    });

    expect(createPairingCode).toHaveBeenCalledWith('This Chrome', { aiApply: true });
    expect(createExtensionDevice).not.toHaveBeenCalled();
    expect(pairBrowser).toHaveBeenCalledWith({
      pairingCode: 'ABCD-EFGH',
      deviceName: 'This Chrome',
    });
  });

  it('reports a pairing that waits for the member to confirm it in the Companion', async () => {
    const pairBrowser = vi.fn().mockResolvedValue({ paired: false, pendingConfirmation: true });

    const out = await quickPairCompanion({ pairBrowser });

    expect(out).toEqual({
      ok: true,
      pending: true,
      reply: { paired: false, pendingConfirmation: true },
    });
    expect(CONFIRM_IN_COMPANION).toMatch(/Confirm in the Job Companion window/);
    await expect(
      allowAiApplyOnThisChrome({ pairBrowser, setAiApplyRunner: vi.fn() }),
    ).resolves.toEqual({ ok: true, pending: true });
  });

  it('keeps a code minted after the click ran out for the next click', async () => {
    clickActive(false);
    const pairBrowser = vi.fn().mockResolvedValue({ paired: true });

    await expect(quickPairCompanion({ pairBrowser, runtime })).resolves.toEqual({
      ok: false,
      error: CLICK_AGAIN_TO_PAIR,
      clickAgain: true,
    });
    expect(pairBrowser).not.toHaveBeenCalled();

    clickActive(true);
    await expect(quickPairCompanion({ pairBrowser, runtime })).resolves.toMatchObject({ ok: true });
    expect(createPairingCode).toHaveBeenCalledOnce();
    expect(pairBrowser).toHaveBeenCalledWith({
      pairingCode: 'ABCD-EFGH',
      deviceName: 'This Chrome',
    });
  });

  it('mints a fresh code when the kept one is about to expire or Chrome may have used it', async () => {
    createPairingCode
      .mockResolvedValueOnce({
        code: 'OLDC-ODE1',
        expiresAt: new Date(Date.now() + 5_000).toISOString(),
      })
      .mockResolvedValueOnce({ code: 'SENT-ONCE', expiresAt: inAMinute() })
      .mockResolvedValue({ code: 'NEWC-ODE2', expiresAt: inAMinute() });
    clickActive(false);
    const pairBrowser = vi
      .fn()
      .mockRejectedValueOnce(new Error(COMPANION_NO_REPLY))
      .mockResolvedValue({ paired: true });

    await quickPairCompanion({ pairBrowser });
    clickActive(true);
    await expect(quickPairCompanion({ pairBrowser })).resolves.toEqual({
      ok: false,
      error: 'Chrome did not answer in time. Click again to finish connecting it.',
      clickAgain: true,
    });
    await quickPairCompanion({ pairBrowser });

    expect(
      pairBrowser.mock.calls.map(([arg]) => (arg as { pairingCode: string }).pairingCode),
    ).toEqual(['SENT-ONCE', 'NEWC-ODE2']);
  });

  it('keeps the code when Chrome asks for a real click, and keeps scopes apart', async () => {
    const pairBrowser = vi
      .fn()
      .mockRejectedValueOnce(new Error('Click the button again to confirm.'))
      .mockResolvedValue({ paired: true });

    await expect(quickPairCompanion({ pairBrowser })).resolves.toMatchObject({ clickAgain: true });
    // An AI Apply pairing never reuses a code minted without the runner scope.
    await quickPairCompanion({ pairBrowser, aiApply: true });

    expect(createPairingCode.mock.calls).toEqual([
      ['This Chrome', {}],
      ['This Chrome', { aiApply: true }],
    ]);
  });
});
