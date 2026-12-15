import { useSyncExternalStore } from 'react';
import { randomId } from '@linearbits/shared/randomId';
import { nextCreditRefill } from './creditsRefill';

/**
 * Bumped after every credit-spending action so the credits badge in the Jobs
 * navigation re-reads its balance. Module state rather than a prop: the badge
 * lives in the layout, the spenders deep inside the hub.
 */
let version = 0;
const listeners = new Set<() => void>();
const storageKey = 'linearbits:jobs:credits-changed';
const maxTimerDelay = 2_147_483_647;
let stopWatching: (() => void) | undefined;

function refresh(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

export function notifyCreditsChanged(): void {
  refresh();
  try {
    window.localStorage.setItem(storageKey, randomId());
  } catch {
    // Other tabs also refresh when they regain focus.
  }
}

function watchBrowser(): () => void {
  let timer: number;
  const scheduleRefill = () => {
    const refill = nextCreditRefill().getTime();
    timer = window.setTimeout(
      () => {
        if (Date.now() >= refill) refresh();
        scheduleRefill();
      },
      Math.min(refill - Date.now(), maxTimerDelay),
    );
  };
  const resume = () => {
    window.clearTimeout(timer);
    scheduleRefill();
    refresh();
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') resume();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey) refresh();
  };
  window.addEventListener('focus', resume);
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibility);
  scheduleRefill();
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener('focus', resume);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!stopWatching && typeof window !== 'undefined') stopWatching = watchBrowser();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopWatching?.();
      stopWatching = undefined;
    }
  };
}

export function useCreditsVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
}
