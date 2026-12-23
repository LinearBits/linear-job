import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';

/**
 * The refusal the Jobs API gives an account outside the current audience
 * (`jobs_customers` off and not an admin). It is an access state, not a failed
 * request: the module stops rendering pages and says so once, instead of every
 * panel raising its own error.
 */
const ADMIN_PREVIEW_ERROR = 'Jobs is in admin preview';
const ACCESS_EVENT = 'linear-jobs:access-denied';

interface JobsAccessState {
  denied: boolean;
  listeners: Set<() => void>;
}

const JOBS_ACCESS_TOKEN = createRuntimeToken<JobsAccessState>('jobs/access-denied');

function getState(runtime: AppRuntime): JobsAccessState {
  return runtime.get(JOBS_ACCESS_TOKEN, (rt) => {
    const state: JobsAccessState = { denied: false, listeners: new Set() };
    rt.onAccountReset(() => {
      if (!state.denied) return;
      state.denied = false;
      for (const listener of [...state.listeners]) listener();
    });
    return state;
  });
}

function emit(denied: boolean): void {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent<boolean>(ACCESS_EVENT, { detail: denied }));
}

/** Broadcasts the refusal when a response is the admin-preview 403. */
export function noteJobsAccessResponse(status: number, error: string | undefined): void {
  if (status !== 403 || error !== ADMIN_PREVIEW_ERROR) return;
  emit(true);
}

/** Forget a refusal, e.g. when a different account signs in. */
export function clearJobsAccessDenied(runtime: AppRuntime = currentAppRuntime()): void {
  if (runtime) {
    const state = getState(runtime);
    if (state.denied) {
      state.denied = false;
      for (const listener of [...state.listeners]) listener();
    }
  }
  emit(false);
}

export function useJobsAccessDenied(): boolean {
  const runtime = useAppRuntime();
  const state = getState(runtime);

  useEffect(() => {
    const handler = (event: Event) => {
      const denied = Boolean((event as CustomEvent<boolean>).detail);
      if (state.denied === denied) return;
      state.denied = denied;
      for (const listener of [...state.listeners]) listener();
    };
    window.addEventListener(ACCESS_EVENT, handler);
    return () => window.removeEventListener(ACCESS_EVENT, handler);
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
    () => state.denied,
    () => false,
  );
}
