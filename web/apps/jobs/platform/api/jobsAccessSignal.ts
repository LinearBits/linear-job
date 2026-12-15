import { useSyncExternalStore } from 'react';

/**
 * The refusal the Jobs API gives an account outside the current audience
 * (`jobs_customers` off and not an admin). It is an access state, not a failed
 * request: the module stops rendering pages and says so once, instead of every
 * panel raising its own error.
 */
const ADMIN_PREVIEW_ERROR = 'Jobs is in admin preview';

let denied = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

/** Records the refusal when a response is the admin-preview 403. */
export function noteJobsAccessResponse(status: number, error: string | undefined): void {
  if (status !== 403 || error !== ADMIN_PREVIEW_ERROR || denied) return;
  denied = true;
  emit();
}

/** Forget a refusal, e.g. when a different account signs in. */
export function clearJobsAccessDenied(): void {
  if (!denied) return;
  denied = false;
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useJobsAccessDenied(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => denied,
    () => false,
  );
}
