import type { CompanionBridgeState } from './companionBridgeState';

export type CompanionConnectionIssue =
  | { kind: 'pending'; title: string; detail: string; action: 'Start again' }
  | { kind: 'other-account' | 'reconnect'; title: string; detail: string; action: 'Reconnect' };

/**
 * True when this Chrome's Companion works for this account now. A new key that
 * waits for the member's OK does not stop the one it already has.
 */
export function companionReady(
  state: Pick<CompanionBridgeState, 'connected' | 'accountMismatch' | 'needsReconnect'>,
): boolean {
  return state.connected && !state.accountMismatch && !state.needsReconnect;
}

/**
 * What stands between this Chrome's Companion and this account, most urgent
 * first: a pairing waiting for the member's OK in the Companion's window, a
 * Companion paired with another account, or a key the server stopped accepting.
 */
export function companionConnectionIssue(
  state: Pick<
    CompanionBridgeState,
    'installed' | 'connected' | 'pairingPending' | 'accountMismatch' | 'needsReconnect'
  >,
): CompanionConnectionIssue | null {
  if (!state.installed) return null;
  if (state.pairingPending) {
    return {
      kind: 'pending',
      title: 'Confirm in the Job Companion window',
      detail:
        'Job Companion opened a small window asking you to connect it to this account. If you closed it, start again.',
      action: 'Start again',
    };
  }
  if (state.accountMismatch) {
    return {
      kind: 'other-account',
      title: 'Chrome is paired with another Linear Jobs account',
      detail:
        'Job Companion in this Chrome saves to a different account, so this page sends it nothing. Reconnect it to this account.',
      action: 'Reconnect',
    };
  }
  if (state.needsReconnect) {
    return {
      kind: 'reconnect',
      title: 'Job Companion needs to reconnect',
      detail: 'Its key was revoked or expired, so this Chrome stopped syncing. Reconnect it.',
      action: 'Reconnect',
    };
  }
  return null;
}

/** Starts the runner; an older Companion answers "ok" with the reason it could not start inside. */
export async function startCompanionRunner(bridge: {
  runAiApplyNow: () => Promise<unknown>;
}): Promise<void> {
  const reply = (await bridge.runAiApplyNow()) as { aiApply?: { error?: unknown } | null } | null;
  const error = reply?.aiApply?.error;
  if (typeof error === 'string' && error.trim()) throw new Error(error.trim());
}
