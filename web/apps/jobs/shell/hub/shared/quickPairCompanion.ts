import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { onAccountStateCleared } from '@/lib/session/accountStateCleared';
import {
  companionPairingPending,
  companionPairsWithCodes,
  isUnanswered,
  type CompanionPairInput,
} from './useCompanionBridge';
import {
  createExtensionDevice,
  createPairingCode,
  revokeExtensionDevice,
  type ExtensionDevice,
} from './extensionApi';

/** The click ran out (Chrome allows about 5 s) while the key was being made. */
export const CLICK_AGAIN_TO_PAIR = 'Your key is ready. Click again to connect this Chrome.';
const CHROME_NO_REPLY = 'Chrome did not answer in time. Click again to finish connecting it.';
/** The Companion waits for the member to confirm the pairing in its own window. */
export const CONFIRM_IN_COMPANION =
  'Confirm in the Job Companion window to finish connecting this Chrome.';
/** A held code is resent only while the Companion still has time to redeem it. */
const CODE_RESEND_MARGIN_MS = 10_000;

type PairBrowser = (arg: CompanionPairInput) => Promise<unknown>;

export type QuickPairOutcome =
  | {
      ok: true;
      /** The key's device (token pairing only; with a code the Companion mints its own). */
      device?: ExtensionDevice;
      /** The Companion's answer to the pairing, with its AI Apply fields. */
      reply: unknown;
      /** The member still has to confirm in the Companion's window ({@link CONFIRM_IN_COMPANION}). */
      pending?: true;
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

/** A pairing code minted for a click that ran out, kept for the next click. */
interface HeldCode {
  code: string;
  expiresAt: number;
  aiApply: boolean;
}

interface QuickPairState {
  heldKey: HeldKey | null;
  heldCode: HeldCode | null;
}

const QUICK_PAIR_TOKEN = createRuntimeToken<QuickPairState>('jobs/quick-pair-companion');

function getPairState(runtime: AppRuntime): QuickPairState {
  return runtime.get(QUICK_PAIR_TOKEN, (rt) => {
    const state: QuickPairState = { heldKey: null, heldCode: null };
    const clear = () => {
      state.heldKey = null;
      state.heldCode = null;
    };
    onAccountStateCleared(clear);
    rt.onAccountReset(clear);
    return state;
  });
}

/** Drops a kept key whose device was revoked, so no click sends a dead token. */
export function forgetHeldKey(deviceId: string, runtime: AppRuntime = currentAppRuntime()): void {
  const state = getPairState(runtime);
  if (state.heldKey?.device.id === deviceId) state.heldKey = null;
}

function takeHeldKey(aiApply: boolean, runtime: AppRuntime = currentAppRuntime()): HeldKey | null {
  const state = getPairState(runtime);
  const held = state.heldKey;
  state.heldKey = null;
  if (!held || held.aiApply === aiApply) return held;
  if (!held.maybeSaved) void revokeExtensionDevice(held.device.id).catch(() => undefined);
  return null;
}

/** Whether the member's click still counts for the Companion (Chrome keeps it about 5 s). */
function clickStillCounts(): boolean {
  const nav = globalThis.navigator as
    | (Navigator & { userActivation?: { isActive?: boolean } })
    | undefined;
  return nav?.userActivation?.isActive !== false;
}

const refusedForClick = (error: string) => /click the button again/i.test(error);

function takeHeldCode(
  aiApply: boolean,
  runtime: AppRuntime = currentAppRuntime(),
): HeldCode | null {
  const state = getPairState(runtime);
  const held = state.heldCode;
  state.heldCode = null;
  if (!held || held.aiApply !== aiApply) return null;
  return held.expiresAt - Date.now() > CODE_RESEND_MARGIN_MS ? held : null;
}

function awaitsConfirmation(reply: unknown): boolean {
  if (typeof reply !== 'object' || reply === null) return false;
  const answer = reply as { pendingConfirmation?: unknown; paired?: unknown };
  return answer.pendingConfirmation === true && answer.paired !== true;
}

/**
 * Pairs a Companion that redeems a one-time code itself: the key never crosses
 * the page. A code minted for a click that ran out waits for the next click; one
 * Chrome may have redeemed without answering is never sent again.
 */
async function pairWithCode(
  pairBrowser: PairBrowser,
  label: string,
  aiApply: boolean,
  runtime: AppRuntime = currentAppRuntime(),
): Promise<QuickPairOutcome> {
  let held = takeHeldCode(aiApply, runtime);
  if (!held) {
    try {
      const minted = await createPairingCode(label, aiApply ? { aiApply: true } : {});
      const expiresAt = Date.parse(minted.expiresAt);
      held = {
        code: minted.code,
        expiresAt: Number.isNaN(expiresAt) ? Date.now() + 60_000 : expiresAt,
        aiApply,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not pair this Chrome automatically',
      };
    }
    if (!clickStillCounts()) {
      if (runtime) getPairState(runtime).heldCode = held;
      return { ok: false, error: CLICK_AGAIN_TO_PAIR, clickAgain: true };
    }
  }
  try {
    const reply = await pairBrowser({ pairingCode: held.code, deviceName: label });
    return awaitsConfirmation(reply) ? { ok: true, reply, pending: true } : { ok: true, reply };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Could not pair this Chrome automatically';
    if (isUnanswered(err)) return { ok: false, error: CHROME_NO_REPLY, clickAgain: true };
    if (refusedForClick(error)) {
      if (runtime) getPairState(runtime).heldCode = held;
      return { ok: false, error, clickAgain: true };
    }
    return { ok: false, error };
  }
}

/**
 * Pairs the installed Job Companion with this account. A Companion that takes
 * pairing codes gets a one-time code and may ask the member to confirm in its
 * own window (`pending`). An older one gets a scoped extension token via the
 * same-origin bridge; the orphan server device is revoked if it rejects it.
 * `aiApply` grants the key AI Apply's runner scope; pass it only from AI Apply.
 * Call it from a click: the extension pairs only within about 5 s of one. When
 * making the key used that time up, the key waits for the next click.
 */
export async function quickPairCompanion(input: {
  pairBrowser: PairBrowser;
  deviceName?: string;
  aiApply?: boolean;
  /** "Start again": replace a pairing whose window is still asking. */
  restart?: boolean;
  runtime?: AppRuntime;
}): Promise<QuickPairOutcome> {
  const rawName = (input.deviceName ?? '').trim();
  const label = rawName && rawName !== 'My browser' ? rawName : 'This Chrome';
  const aiApply = Boolean(input.aiApply);
  // The Companion's window is already asking the member: a second code would only replace it.
  if (!input.restart && companionPairingPending(input.runtime))
    return { ok: true, pending: true, reply: null };
  if (companionPairsWithCodes(input.runtime))
    return pairWithCode(input.pairBrowser, label, aiApply, input.runtime);
  let key = takeHeldKey(aiApply, input.runtime);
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
      getPairState(input.runtime ?? currentAppRuntime()).heldKey = key;
      return { ok: false, error: CLICK_AGAIN_TO_PAIR, clickAgain: true, device: key.device };
    }
  }
  try {
    const reply = await input.pairBrowser({ token: key.token, deviceName: label });
    // A fresh Companion asks the member to confirm a key from a page too.
    return awaitsConfirmation(reply)
      ? { ok: true, device: key.device, reply, pending: true }
      : { ok: true, device: key.device, reply };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Could not pair this Chrome automatically';
    if (isUnanswered(err)) {
      getPairState(input.runtime ?? currentAppRuntime()).heldKey = { ...key, maybeSaved: true };
      return { ok: false, error: CHROME_NO_REPLY, clickAgain: true, device: key.device };
    }
    if (refusedForClick(error)) {
      getPairState(input.runtime ?? currentAppRuntime()).heldKey = key;
      return { ok: false, error, clickAgain: true, device: key.device };
    }
    if (!key.maybeSaved) void revokeExtensionDevice(key.device.id).catch(() => undefined);
    return { ok: false, error };
  }
}

export type AllowAiApplyOutcome =
  | { ok: true; pending?: true }
  | { ok: false; error: string; paired: boolean };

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
  pairBrowser: PairBrowser;
  setAiApplyRunner: (enabled: boolean) => Promise<unknown>;
  paired?: boolean;
  runtime?: AppRuntime;
}): Promise<AllowAiApplyOutcome> {
  if (!input.paired) {
    const out = await quickPairCompanion({
      pairBrowser: input.pairBrowser,
      aiApply: true,
      ...(input.runtime ? { runtime: input.runtime } : {}),
    });
    if (!out.ok) return { ok: false, error: out.error, paired: false };
    // Once confirmed, the Companion turns the runner on itself (a clicked pair asked for it).
    if (out.pending) return { ok: true, pending: true };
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
