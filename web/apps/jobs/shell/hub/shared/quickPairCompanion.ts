import { onAccountStateCleared } from '@/lib/session/accountStateCleared';
import { isUnanswered } from './useCompanionBridge';
import { createExtensionDevice, revokeExtensionDevice, type ExtensionDevice } from './extensionApi';

/** The click ran out (Chrome allows about 5 s) while the key was being made. */
export const CLICK_AGAIN_TO_PAIR = 'Your key is ready. Click again to connect this Chrome.';
const CHROME_NO_REPLY = 'Chrome did not answer in time. Click again to finish connecting it.';

export type QuickPairOutcome =
  | {
      ok: true;
      device: ExtensionDevice;
      /** The Companion's answer to the pairing, with its AI Apply fields. */
      reply: unknown;
    }
  | {
      ok: false;
      error: string;
      /**
       * The key was kept for the next click, which sends it at once: the click
       * ran out, Chrome refused it, or Chrome did not answer and may still save it.
       */
      clickAgain?: boolean;
      /** With `clickAgain`: the kept key's device, listed until it is used. */
      device?: ExtensionDevice;
    };

/** A key made for a click that could not use it, kept for the member's next click. */
interface HeldKey {
  device: ExtensionDevice;
  token: string;
  aiApply: boolean;
  /** Chrome got this key without answering, so it may have saved it. */
  maybeSaved: boolean;
}

let heldKey: HeldKey | null = null;
onAccountStateCleared(() => {
  heldKey = null;
});

/** Drops a kept key whose device was revoked, so no click sends a dead token. */
export function forgetHeldKey(deviceId: string): void {
  if (heldKey?.device.id === deviceId) heldKey = null;
}

function takeHeldKey(aiApply: boolean): HeldKey | null {
  const held = heldKey;
  heldKey = null;
  if (!held || held.aiApply === aiApply) return held;
  if (!held.maybeSaved) void revokeExtensionDevice(held.device.id).catch(() => undefined);
  return null;
}

/** Whether the member's click still counts for the Companion (Chrome keeps it about 5 s). */
function clickStillCounts(): boolean {
  const nav = globalThis.navigator as
    (Navigator & { userActivation?: { isActive?: boolean } }) | undefined;
  return nav?.userActivation?.isActive !== false;
}

const refusedForClick = (error: string) => /click the button again/i.test(error);

/**
 * Creates a scoped extension token for this Chrome browser and sends it to the
 * installed Job Companion extension via the same-origin bridge. Cleans up the
 * orphan server device automatically if the extension rejects pairing.
 * `aiApply` grants the key AI Apply's runner scope; pass it only from AI Apply.
 * Call it from a click: the extension pairs only within about 5 s of one. When
 * making the key used that time up, the key waits for the next click.
 */
export async function quickPairCompanion(input: {
  pairBrowser: (arg: { token: string; deviceName?: string }) => Promise<unknown>;
  deviceName?: string;
  aiApply?: boolean;
}): Promise<QuickPairOutcome> {
  const rawName = (input.deviceName ?? '').trim();
  const label = rawName && rawName !== 'My browser' ? rawName : 'This Chrome';
  const aiApply = Boolean(input.aiApply);
  let key = takeHeldKey(aiApply);
  if (!key) {
    try {
      const created = aiApply
        ? await createExtensionDevice(label, { aiApply: true })
        : await createExtensionDevice(label);
      key = { ...created, aiApply, maybeSaved: false };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not pair this Chrome automatically',
      };
    }
    if (!clickStillCounts()) {
      heldKey = key;
      return { ok: false, error: CLICK_AGAIN_TO_PAIR, clickAgain: true, device: key.device };
    }
  }
  try {
    const reply = await input.pairBrowser({ token: key.token, deviceName: label });
    return { ok: true, device: key.device, reply };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Could not pair this Chrome automatically';
    if (isUnanswered(err)) {
      heldKey = { ...key, maybeSaved: true };
      return { ok: false, error: CHROME_NO_REPLY, clickAgain: true, device: key.device };
    }
    if (refusedForClick(error)) {
      heldKey = key;
      return { ok: false, error, clickAgain: true, device: key.device };
    }
    if (!key.maybeSaved) void revokeExtensionDevice(key.device.id).catch(() => undefined);
    return { ok: false, error };
  }
}

export type AllowAiApplyOutcome = { ok: true } | { ok: false; error: string; paired: boolean };

function runnerAlreadyOn(reply: unknown): boolean {
  return (
    typeof reply === 'object' &&
    reply !== null &&
    (reply as { aiApplyEnabled?: unknown }).aiApplyEnabled === true
  );
}

/**
 * "Allow AI Apply on this Chrome": re-pairs with a key that carries AI Apply's
 * scope, then turns the runner on unless pairing already did. Call it from a
 * click. With `paired` (an earlier click already re-paired) it only turns the
 * runner on again.
 */
export async function allowAiApplyOnThisChrome(input: {
  pairBrowser: (arg: { token: string; deviceName?: string }) => Promise<unknown>;
  setAiApplyRunner: (enabled: boolean) => Promise<unknown>;
  paired?: boolean;
}): Promise<AllowAiApplyOutcome> {
  if (!input.paired) {
    const out = await quickPairCompanion({ pairBrowser: input.pairBrowser, aiApply: true });
    if (!out.ok) return { ok: false, error: out.error, paired: false };
    if (runnerAlreadyOn(out.reply)) return { ok: true };
  }
  try {
    await input.setAiApplyRunner(true);
    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Could not turn AI Apply on in this Chrome.';
    return { ok: false, error, paired: true };
  }
}
