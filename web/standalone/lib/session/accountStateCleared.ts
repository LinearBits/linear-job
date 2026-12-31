/**
 * Fired on `window` once a sign-out cleanup has run, whichever route it took,
 * for module caches that hold the departed account's state in memory (the
 * practice pager, the plan scope) and that no storage sweep can reach.
 */
const ACCOUNT_STATE_CLEARED_EVENT = 'linear:account-state-cleared';

export function announceAccountStateCleared(): void {
  if (typeof window === 'undefined' || typeof Event !== 'function') return;
  window.dispatchEvent(new Event(ACCOUNT_STATE_CLEARED_EVENT));
}

/** Run `reset` after every sign-out cleanup in this tab. */
export function onAccountStateCleared(reset: () => void): void {
  if (typeof window === 'undefined') return;
  window.addEventListener(ACCOUNT_STATE_CLEARED_EVENT, reset);
}
