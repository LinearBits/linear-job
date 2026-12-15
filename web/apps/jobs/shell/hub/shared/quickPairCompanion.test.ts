import { beforeEach, describe, expect, it, vi } from 'vitest';

const createExtensionDevice = vi.fn();
const revokeExtensionDevice = vi.fn();

vi.mock('./extensionApi', () => ({
  createExtensionDevice: (...args: unknown[]) => createExtensionDevice(...args),
  revokeExtensionDevice: (...args: unknown[]) => revokeExtensionDevice(...args),
}));

import { allowAiApplyOnThisChrome, quickPairCompanion } from './quickPairCompanion';
import { COMPANION_NO_REPLY } from './useCompanionBridge';

const device = {
  id: 'device-1',
  name: 'This Chrome',
  lastUsedAt: null,
  expiresAt: '2027-06-01T00:00:00Z',
  createdAt: '2026-12-01T00:00:00Z',
};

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

  it('revokes the new key and passes the refusal on when Chrome asks for a real click', async () => {
    const pairBrowser = vi.fn().mockRejectedValue(new Error('Click the button again to confirm'));

    await expect(quickPairCompanion({ pairBrowser, aiApply: true })).resolves.toEqual({
      ok: false,
      error: 'Click the button again to confirm',
    });
    expect(revokeExtensionDevice).toHaveBeenCalledWith('device-1');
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

  it('does not turn the runner on when pairing fails', async () => {
    const pairBrowser = vi.fn().mockRejectedValue(new Error(COMPANION_NO_REPLY));
    const setAiApplyRunner = vi.fn();

    await expect(allowAiApplyOnThisChrome({ pairBrowser, setAiApplyRunner })).resolves.toEqual({
      ok: false,
      paired: false,
      error: 'Chrome did not answer in time. Try again in a moment.',
    });
    expect(setAiApplyRunner).not.toHaveBeenCalled();
  });
});
