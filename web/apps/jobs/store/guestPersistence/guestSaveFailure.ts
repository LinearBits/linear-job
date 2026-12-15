import { safeLocalStorage } from '@/lib/persistence/safeStorage';

/** `quota`: storage is full. `unavailable`: the browser blocks storage here. */
export type GuestSaveFailureReason = 'quota' | 'unavailable';

export interface GuestSaveFailure {
  key: string;
  reason: GuestSaveFailureReason;
}

const failures = new Map<string, GuestSaveFailure>();
const listeners = new Set<() => void>();
let current: GuestSaveFailure | null = null;

function publish(): void {
  const latest = [...failures.values()].at(-1) ?? null;
  if (latest?.key === current?.key && latest?.reason === current?.reason) return;
  current = latest;
  for (const listener of listeners) listener();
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
 * kept as the current failure (see {@link guestSaveFailure}) until the same key
 * saves again, so the app can tell a guest their latest change is not on this device.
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
  failures.delete(key);
  if (reason) failures.set(key, { key, reason });
  publish();
  return reason === null;
}

/** The newest guest save the browser refused and that has not saved since; null when all saved. */
export function guestSaveFailure(): GuestSaveFailure | null {
  return current;
}

export function subscribeGuestSaveFailure(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
