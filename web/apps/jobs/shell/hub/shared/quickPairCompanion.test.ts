/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announceAccountStateCleared } from '@/lib/session/accountStateCleared';

const createExtensionDevice = vi.fn();
const revokeExtensionDevice = vi.fn();

vi.mock('./extensionApi', () => ({
  createExtensionDevice: (...args: unknown[]) => createExtensionDevice(...args),
  revokeExtensionDevice: (...args: unknown[]) => revokeExtensionDevice(...args),
}));

import {
  CLICK_AGAIN_TO_PAIR,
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

afterEach(() => {
  vi.unstubAllGlobals();
  announceAccountStateCleared();
});

describe('quickPairCompanion', () => {
  beforeEach(() => {
    createExtensionDevice.mockReset().mockResolvedValue({ device, token: 'ljx_secret' });
    revokeExtensionDevice.mockReset().mockResolvedValue(undefined);
  });

  it('mints an AI Apply key only when asked', async () => {
    const pairBrowser = vi.fn().mockResolvedValue({});

    await quickPairCompanion({ pairBrowser });
    await quickPairCompanion({ pairBrowser, aiApply: true });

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

    await expect(quickPairCompanion({ pairBrowser, aiApply: true })).resolves.toEqual({
      ok: false,
      error: 'Click the button again to confirm.',
      clickAgain: true,
      device,
    });
    await expect(quickPairCompanion({ pairBrowser, aiApply: true })).resolves.toEqual({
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

    await expect(quickPairCompanion({ pairBrowser })).resolves.toEqual({
      ok: false,
      error: CLICK_AGAIN_TO_PAIR,
      clickAgain: true,
      device,
    });
    expect(pairBrowser).not.toHaveBeenCalled();

    clickActive(true);
    await expect(quickPairCompanion({ pairBrowser })).resolves.toMatchObject({ ok: true });
    expect(createExtensionDevice).toHaveBeenCalledOnce();
    expect(pairBrowser).toHaveBeenCalledWith({ token: 'ljx_secret', deviceName: 'This Chrome' });
  });

  it('sends the same key again after Chrome did not answer, since it may have saved it', async () => {
    const pairBrowser = vi
      .fn()
      .mockRejectedValueOnce(new Error(COMPANION_NO_REPLY))
      .mockRejectedValueOnce(new Error('Companion is already connected to another workspace.'));

    await expect(quickPairCompanion({ pairBrowser })).resolves.toMatchObject({
      ok: false,
      clickAgain: true,
    });
    await quickPairCompanion({ pairBrowser });
    expect(createExtensionDevice).toHaveBeenCalledOnce();
    expect(pairBrowser.mock.calls.map(([arg]) => arg.token)).toEqual(['ljx_secret', 'ljx_secret']);
    expect(revokeExtensionDevice).not.toHaveBeenCalled();
  });

  it('keeps the key, unrevoked, when the page stopped listening before Chrome answered', async () => {
    const pairBrowser = vi
      .fn()
      .mockRejectedValueOnce(new Error(COMPANION_BRIDGE_CLOSED))
      .mockRejectedValueOnce(new Error('Unknown command'));

    await expect(quickPairCompanion({ pairBrowser })).resolves.toMatchObject({
      ok: false,
      clickAgain: true,
      device,
    });
    expect(revokeExtensionDevice).not.toHaveBeenCalled();
    // Chrome may have saved it: even a later refusal does not revoke it.
    await quickPairCompanion({ pairBrowser });
    expect(pairBrowser.mock.calls.map(([arg]) => arg.token)).toEqual(['ljx_secret', 'ljx_secret']);
    expect(revokeExtensionDevice).not.toHaveBeenCalled();
  });

  it('mints a new key once the held key was revoked', async () => {
    clickActive(false);
    await expect(quickPairCompanion({ pairBrowser: vi.fn() })).resolves.toMatchObject({
      clickAgain: true,
    });

    forgetHeldKey('device-1');
    clickActive(true);
    createExtensionDevice.mockResolvedValueOnce({ device, token: 'ljx_fresh' });
    const pairBrowser = vi.fn().mockResolvedValue({});
    await quickPairCompanion({ pairBrowser });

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
    await quickPairCompanion({ pairBrowser });
    pairBrowser.mockResolvedValue({});
    await quickPairCompanion({ pairBrowser, aiApply: true });
    expect(revokeExtensionDevice).toHaveBeenCalledWith('device-1');
    expect(createExtensionDevice).toHaveBeenCalledTimes(2);

    pairBrowser.mockRejectedValueOnce(new Error('Click the button again to confirm.'));
    await quickPairCompanion({ pairBrowser });
    announceAccountStateCleared();
    await quickPairCompanion({ pairBrowser });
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

    await expect(allowAiApplyOnThisChrome({ pairBrowser, setAiApplyRunner })).resolves.toEqual({
      ok: false,
      paired: false,
      error: 'Chrome did not answer in time. Click again to finish connecting it.',
    });
    expect(setAiApplyRunner).not.toHaveBeenCalled();
    await expect(allowAiApplyOnThisChrome({ pairBrowser, setAiApplyRunner })).resolves.toEqual({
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
