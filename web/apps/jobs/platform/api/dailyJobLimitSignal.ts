import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';

/** The billing meter that caps how many jobs a plan adds or applies to a day. */
export const DAILY_JOBS_METER = 'tracked_jobs';

export interface DailyJobLimit {
  message: string;
  /** A paid plan allows more. */
  upgradable: boolean;
  resetsAt: string | null;
}

const DAILY_LIMIT_EVENT = 'linear-jobs:daily-job-limit';

interface DailyJobLimitState {
  current: DailyJobLimit | null;
  listeners: Set<() => void>;
}

const DAILY_JOB_LIMIT_TOKEN = createRuntimeToken<DailyJobLimitState>('jobs/daily-job-limit');

function getState(runtime: AppRuntime): DailyJobLimitState {
  return runtime.get(DAILY_JOB_LIMIT_TOKEN, (rt) => {
    const state: DailyJobLimitState = { current: null, listeners: new Set() };
    rt.onAccountReset(() => {
      state.current = null;
      for (const listener of [...state.listeners]) listener();
    });
    return state;
  });
}

function setOnRuntime(runtime: AppRuntime, next: DailyJobLimit | null): void {
  const state = getState(runtime);
  if (state.current === next) return;
  state.current = next;
  for (const listener of [...state.listeners]) listener();
}

function emit(next: DailyJobLimit | null): void {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent<DailyJobLimit | null>(DAILY_LIMIT_EVENT, { detail: next }));
}

/** Broadcasts the refusal when a response is the daily job limit's 402. */
export function noteDailyJobLimitResponse(status: number, body: unknown): void {
  if (status !== 402 || !body || typeof body !== 'object') return;
  const { key, detail, error, min_plan, resets_at } = body as Record<string, unknown>;
  const message =
    typeof detail === 'string' && detail.trim() !== ''
      ? detail
      : typeof error === 'string' && error.trim() !== ''
        ? error
        : null;
  if (key !== DAILY_JOBS_METER || message === null) return;
  emit({
    message,
    upgradable: typeof min_plan === 'string' && min_plan !== '',
    resetsAt: typeof resets_at === 'string' ? resets_at : null,
  });
}

export function dailyJobLimit(runtime: AppRuntime = currentAppRuntime()): DailyJobLimit | null {
  return getState(runtime).current;
}

export function clearDailyJobLimit(runtime: AppRuntime = currentAppRuntime()): void {
  if (runtime) setOnRuntime(runtime, null);
  emit(null);
}

export function useDailyJobLimit(): DailyJobLimit | null {
  const runtime = useAppRuntime();
  const state = getState(runtime);

  useEffect(() => {
    const handler = (event: Event) => {
      const next = (event as CustomEvent<DailyJobLimit | null>).detail ?? null;
      setOnRuntime(runtime, next);
    };
    window.addEventListener(DAILY_LIMIT_EVENT, handler);
    return () => window.removeEventListener(DAILY_LIMIT_EVENT, handler);
  }, [runtime]);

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
