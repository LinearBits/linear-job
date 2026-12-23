import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { safeLocalStorage } from '@/lib/persistence/safeStorage';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';

/** `quota`: storage is full. `unavailable`: the browser blocks storage here. */
export type GuestSaveFailureReason = 'quota' | 'unavailable';

export interface GuestSaveFailure {
  key: string;
  reason: GuestSaveFailureReason;
}

interface GuestSaveEventDetail {
  key: string;
  reason: GuestSaveFailureReason | null;
}

const GUEST_SAVE_EVENT = 'linear-jobs:guest-save-outcome';

interface GuestSaveFailureState {
  failures: Map<string, GuestSaveFailure>;
  current: GuestSaveFailure | null;
  listeners: Set<() => void>;
}

const GUEST_SAVE_FAILURE_TOKEN = createRuntimeToken<GuestSaveFailureState>(
  'jobs/guest-save-failure',
);

function getState(runtime: AppRuntime): GuestSaveFailureState {
  return runtime.get(GUEST_SAVE_FAILURE_TOKEN, (rt) => {
    const state: GuestSaveFailureState = {
      failures: new Map(),
      current: null,
      listeners: new Set(),
    };
    rt.onAccountReset(() => {
      state.failures.clear();
      state.current = null;
      for (const listener of state.listeners) listener();
    });
    return state;
  });
}

function applyOutcome(state: GuestSaveFailureState, detail: GuestSaveEventDetail): void {
  state.failures.delete(detail.key);
  if (detail.reason) state.failures.set(detail.key, { key: detail.key, reason: detail.reason });
  const latest = [...state.failures.values()].at(-1) ?? null;
  if (latest?.key === state.current?.key && latest?.reason === state.current?.reason) return;
  state.current = latest;
  for (const listener of state.listeners) listener();
}

function isQuotaError(error: unknown): boolean {
  if (!(error instanceof DOMException)) return false;
  return (
    error.name === 'QuotaExceededError' ||
    error.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    error.code === 22 ||
    error.code === 1014
  );
}

/**
 * Writes a guest record as JSON and says whether it landed. A refused write is
 * broadcast (see {@link useGuestSaveFailure}) until the same key saves again,
 * so the app can tell a guest their latest change is not on this device.
 */
export function tryWriteGuestJson(key: string, value: unknown): boolean {
  const storage = safeLocalStorage();
  let reason: GuestSaveFailureReason | null = null;
  if (!storage) {
    reason = 'unavailable';
  } else {
    try {
      storage.setItem(key, JSON.stringify(value));
    } catch (error) {
      reason = isQuotaError(error) ? 'quota' : 'unavailable';
    }
  }
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent<GuestSaveEventDetail>(GUEST_SAVE_EVENT, { detail: { key, reason } }),
    );
  }
  return reason === null;
}

/** The newest guest save the browser refused and that has not saved since; null when all saved. */
export function useGuestSaveFailure(): GuestSaveFailure | null {
  const runtime = useAppRuntime();
  const state = getState(runtime);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<GuestSaveEventDetail>).detail;
      if (detail) applyOutcome(state, detail);
    };
    window.addEventListener(GUEST_SAVE_EVENT, handler);
    return () => window.removeEventListener(GUEST_SAVE_EVENT, handler);
  }, [state]);

  const subscribe = useCallback(
    (listener: () => void) => {
      state.listeners.add(listener);
      return () => {
        state.listeners.delete(listener);
      };
    },
    [state],
  );

  return useSyncExternalStore(
    subscribe,
    () => state.current,
    () => null,
  );
}
