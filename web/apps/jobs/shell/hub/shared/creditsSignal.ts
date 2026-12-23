import { useCallback, useSyncExternalStore } from 'react';
import { randomId } from '@linearbits/shared/randomId';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { nextCreditRefill } from './creditsRefill';

/**
 * Bumped after every credit-spending action so the credits badge in the Jobs
 * navigation re-reads its balance. Broadcast via a DOM event so spenders deep
 * inside the hub need no runtime reference; state is held per AppRuntime.
 */
const CREDITS_EVENT = 'linear-jobs:credits-changed';
const storageKey = 'linearbits:jobs:credits-changed';
const maxTimerDelay = 2_147_483_647;

interface CreditsSignalState {
  version: number;
  listeners: Set<() => void>;
  stopWatching: (() => void) | undefined;
}

const CREDITS_SIGNAL_TOKEN = createRuntimeToken<CreditsSignalState>('jobs/credits-signal');

function getState(runtime: AppRuntime): CreditsSignalState {
  return runtime.get(CREDITS_SIGNAL_TOKEN, (rt) => {
    const state: CreditsSignalState = {
      version: 0,
      listeners: new Set(),
      stopWatching: undefined,
    };
    rt.onAccountReset(() => {
      state.version += 1;
      for (const listener of [...state.listeners]) listener();
    });
    return state;
  });
}

function refresh(state: CreditsSignalState): void {
  state.version += 1;
  for (const listener of [...state.listeners]) listener();
}

export function notifyCreditsChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(CREDITS_EVENT));
    try {
      window.localStorage.setItem(storageKey, randomId());
    } catch {
      // Other tabs also refresh when they regain focus.
    }
  }
}

function watchBrowser(state: CreditsSignalState): () => void {
  let timer: number;
  const scheduleRefill = () => {
    const refill = nextCreditRefill().getTime();
    timer = window.setTimeout(
      () => {
        if (Date.now() >= refill) refresh(state);
        scheduleRefill();
      },
      Math.min(refill - Date.now(), maxTimerDelay),
    );
  };
  const resume = () => {
    window.clearTimeout(timer);
    scheduleRefill();
    refresh(state);
  };
  const onEvent = () => refresh(state);
  const onVisibility = () => {
    if (document.visibilityState === 'visible') resume();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey) refresh(state);
  };
  window.addEventListener(CREDITS_EVENT, onEvent);
  window.addEventListener('focus', resume);
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibility);
  scheduleRefill();
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener(CREDITS_EVENT, onEvent);
    window.removeEventListener('focus', resume);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

export function useCreditsVersion(): number {
  const runtime = useAppRuntime();
  const state = getState(runtime);
  const subscribe = useCallback(
    (listener: () => void) => {
      state.listeners.add(listener);
      if (!state.stopWatching && typeof window !== 'undefined') {
        state.stopWatching = watchBrowser(state);
      }
      return () => {
        state.listeners.delete(listener);
        if (state.listeners.size === 0) {
          state.stopWatching?.();
          state.stopWatching = undefined;
        }
      };
    },
    [state],
  );
  return useSyncExternalStore(
    subscribe,
    () => state.version,
    () => 0,
  );
}
