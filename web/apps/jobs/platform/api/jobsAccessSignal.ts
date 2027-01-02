import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';

/**
 * Refusals the Jobs API gives when an account cannot access Jobs yet:
 * - `admin-preview`: `jobs_customers` is off and the account is not staff.
 * - `unverified`: `accountActivation.required` is on and email is unconfirmed.
 * Either is an access state, not a failed request: the module stops rendering
 * pages and says so once, instead of every panel raising its own error.
 */
export type JobsAccessDenialReason = 'none' | 'admin-preview' | 'unverified';

const ADMIN_PREVIEW_ERROR = 'Jobs is in admin preview';
const ACCOUNT_NOT_ACTIVATED_ERROR = 'account not activated';
const ACCESS_EVENT = 'linear-jobs:access-denied';

interface JobsAccessState {
  reason: JobsAccessDenialReason;
  listeners: Set<() => void>;
}

const JOBS_ACCESS_TOKEN = createRuntimeToken<JobsAccessState>('jobs/access-denied');

function getState(runtime: AppRuntime): JobsAccessState {
  return runtime.get(JOBS_ACCESS_TOKEN, (rt) => {
    const state: JobsAccessState = { reason: 'none', listeners: new Set() };
    rt.onAccountReset(() => {
      if (state.reason === 'none') return;
      state.reason = 'none';
      for (const listener of [...state.listeners]) listener();
    });
    return state;
  });
}

function emit(reason: JobsAccessDenialReason): void {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent<JobsAccessDenialReason>(ACCESS_EVENT, { detail: reason }));
}

function parseReason(detail: unknown): JobsAccessDenialReason {
  if (detail === 'admin-preview' || detail === 'unverified') return detail;
  if (detail === true) return 'admin-preview';
  return 'none';
}

/** Broadcasts the refusal when a response is the admin-preview or activation 403. */
export function noteJobsAccessResponse(status: number, error: string | undefined): void {
  if (status !== 403) return;
  if (error === ADMIN_PREVIEW_ERROR) {
    emit('admin-preview');
    return;
  }
  if (error === ACCOUNT_NOT_ACTIVATED_ERROR) {
    emit('unverified');
  }
}

/** Forget a refusal, e.g. when a different account signs in or email is verified. */
export function clearJobsAccessDenied(runtime: AppRuntime = currentAppRuntime()): void {
  if (runtime) {
    const state = getState(runtime);
    if (state.reason !== 'none') {
      state.reason = 'none';
      for (const listener of [...state.listeners]) listener();
    }
  }
  emit('none');
}

export function useJobsAccessDenialReason(): JobsAccessDenialReason {
  const runtime = useAppRuntime();
  const state = getState(runtime);

  useEffect(() => {
    const handler = (event: Event) => {
      const reason = parseReason((event as CustomEvent<unknown>).detail);
      if (state.reason === reason) return;
      state.reason = reason;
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
    () => state.reason,
    () => 'none',
  );
}

export function useJobsAccessDenied(): boolean {
  return useJobsAccessDenialReason() !== 'none';
}
