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
 * `aiApply` grants the key AI Apply's runner scope; pass it only from AI Apply.
 * Call it from a click: the extension pairs only on a user gesture.
 */
export async function quickPairCompanion(input: {
  pairBrowser: (arg: { token: string; deviceName?: string }) => Promise<unknown>;
  deviceName?: string;
  aiApply?: boolean;
}): Promise<QuickPairOutcome> {
  const rawName = (input.deviceName ?? '').trim();
  const label = rawName && rawName !== 'My browser' ? rawName : 'This Chrome';
  let created: { device: ExtensionDevice; token: string } | null = null;
  try {
    created = input.aiApply
      ? await createExtensionDevice(label, { aiApply: true })
      : await createExtensionDevice(label);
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

export type AllowAiApplyOutcome = { ok: true } | { ok: false; error: string; paired: boolean };

/**
 * "Allow AI Apply on this Chrome": re-pairs with a key that carries AI Apply's
 * scope, then turns the runner on. Call it from a click. With `paired` (an
 * earlier click already re-paired) it only turns the runner on again.
 */
export async function allowAiApplyOnThisChrome(input: {
  pairBrowser: (arg: { token: string; deviceName?: string }) => Promise<unknown>;
  setAiApplyRunner: (enabled: boolean) => Promise<unknown>;
  paired?: boolean;
}): Promise<AllowAiApplyOutcome> {
  if (!input.paired) {
    const out = await quickPairCompanion({ pairBrowser: input.pairBrowser, aiApply: true });
    if (!out.ok) {
      const error = out.preservedToken
        ? 'Chrome did not answer in time. Try again in a moment.'
        : out.error;
      return { ok: false, error, paired: false };
    }
  }
  try {
    await input.setAiApplyRunner(true);
    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Could not turn AI Apply on in this Chrome.';
    return { ok: false, error, paired: true };
  }
}
