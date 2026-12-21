import { useSyncExternalStore } from 'react';

/** The billing meter that caps how many jobs a plan adds or applies to a day. */
export const DAILY_JOBS_METER = 'tracked_jobs';

export interface DailyJobLimit {
  message: string;
  /** A paid plan allows more. */
  upgradable: boolean;
  resetsAt: string | null;
}

let current: DailyJobLimit | null = null;
const listeners = new Set<() => void>();

function set(next: DailyJobLimit | null): void {
  if (current === next) return;
  current = next;
  for (const listener of [...listeners]) listener();
}

/** Records the refusal when a response is the daily job limit's 402. */
export function noteDailyJobLimitResponse(status: number, body: unknown): void {
  if (status !== 402 || !body || typeof body !== 'object') return;
  const { key, error, min_plan, resets_at } = body as Record<string, unknown>;
  if (key !== DAILY_JOBS_METER || typeof error !== 'string') return;
  set({
    message: error,
    upgradable: typeof min_plan === 'string' && min_plan !== '',
    resetsAt: typeof resets_at === 'string' ? resets_at : null,
  });
}

export function dailyJobLimit(): DailyJobLimit | null {
  return current;
}

export function clearDailyJobLimit(): void {
  set(null);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDailyJobLimit(): DailyJobLimit | null {
  return useSyncExternalStore(subscribe, dailyJobLimit, () => null);
}
