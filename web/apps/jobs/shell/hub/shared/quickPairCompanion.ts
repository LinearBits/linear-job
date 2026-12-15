import { COMPANION_NO_REPLY } from './useCompanionBridge';
import { createExtensionDevice, revokeExtensionDevice, type ExtensionDevice } from './extensionApi';

export type QuickPairOutcome =
  | {
      ok: true;
      device: ExtensionDevice;
    }
  | {
      ok: false;
      error: string;
      /**
       * Preserved when the extension did not reply in time (`COMPANION_NO_REPLY`),
       * because it may still finish verifying and storing the token.
       */
      preservedToken?: {
        id: string;
        token: string;
      };
    };

/**
 * Creates a scoped extension token for this Chrome browser and sends it to the
 * installed Job Companion extension via the same-origin bridge. Cleans up the
 * orphan server device automatically if the extension rejects pairing.
 */
export async function quickPairCompanion(input: {
  pairBrowser: (arg: { token: string; deviceName?: string }) => Promise<unknown>;
  deviceName?: string;
}): Promise<QuickPairOutcome> {
  const rawName = (input.deviceName ?? '').trim();
  const label = rawName && rawName !== 'My browser' ? rawName : 'This Chrome';
  let created: { device: ExtensionDevice; token: string } | null = null;
  try {
    created = await createExtensionDevice(label);
    await input.pairBrowser({ token: created.token, deviceName: label });
    return { ok: true, device: created.device };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Could not pair this Chrome automatically';
    if (created && error === COMPANION_NO_REPLY) {
      return {
        ok: false,
        error,
        preservedToken: { id: created.device.id, token: created.token },
      };
    }
    if (created) {
      void revokeExtensionDevice(created.device.id).catch(() => {
        // Ignore cleanup failure; device list reload can surface it cleanly.
      });
    }
    return { ok: false, error };
  }
}
